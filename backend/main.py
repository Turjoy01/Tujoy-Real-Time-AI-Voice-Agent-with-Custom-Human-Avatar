"""FastAPI real-time voice agent server (WebSocket + health endpoint)."""

import asyncio
import base64
import logging
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from config import settings
from llm import stream_llm_sentences
from stt import detect_language_tag, transcribe_audio
from tts import synthesize_speech

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("voice-agent")

MAX_HISTORY_MESSAGES = 16  # 8 full user+assistant turns

app = FastAPI(title="Real-Time AI Voice Agent API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins) or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "llm_primary": settings.active_llm,
        "llm_fallback": f"gemini:{settings.gemini_model}"
        if settings.openai_api_key and settings.gemini_api_key
        else "none",
        "stt_provider": settings.active_stt,
        "tts_voice": settings.tts_voice,
        "providers": {
            "openai": bool(settings.openai_api_key),
            "gemini": bool(settings.gemini_api_key),
            "groq": bool(settings.groq_api_key),
        },
    }


@app.websocket("/ws/voice")
async def voice_websocket(ws: WebSocket) -> None:
    await ws.accept()
    history: list[dict[str, str]] = []
    active_task: asyncio.Task | None = None

    async def safe_send(payload: dict) -> None:
        try:
            await ws.send_json(payload)
        except Exception:
            pass

    async def cancel_active() -> None:
        nonlocal active_task
        if active_task and not active_task.done():
            active_task.cancel()
            try:
                await active_task
            except (asyncio.CancelledError, Exception):
                pass
        active_task = None

    async def run_turn(
        user_text: str,
        language: str,
        voice: str | None,
        use_browser_tts: bool,
    ) -> None:
        history.append({"role": "user", "content": user_text})
        del history[:-MAX_HISTORY_MESSAGES]

        full_reply_parts: list[str] = []
        used_provider = ""
        chunk_index = 0

        try:
            async for sentence, provider in stream_llm_sentences(history):
                used_provider = provider
                full_reply_parts.append(sentence)

                if use_browser_tts:
                    await safe_send(
                        {
                            "type": "assistant_sentence",
                            "index": chunk_index,
                            "text": sentence,
                            "provider": provider,
                            "browserTts": True,
                        }
                    )
                else:
                    try:
                        tts_res = await synthesize_speech(sentence, voice=voice)
                        await safe_send(
                            {
                                "type": "audio_chunk",
                                "index": chunk_index,
                                "text": sentence,
                                "audio": tts_res.audio_b64,
                                "mimeType": tts_res.mime_type,
                                "visemes": tts_res.visemes,
                                "durationMs": tts_res.duration_ms,
                                "provider": provider,
                            }
                        )
                    except Exception as tts_exc:
                        logger.warning("edge-tts failed, falling back to browser TTS: %s", tts_exc)
                        await safe_send(
                            {
                                "type": "assistant_sentence",
                                "index": chunk_index,
                                "text": sentence,
                                "provider": provider,
                                "browserTts": True,
                            }
                        )
                chunk_index += 1

            full_reply = " ".join(full_reply_parts).strip()
            if full_reply:
                history.append({"role": "assistant", "content": full_reply})
                del history[:-MAX_HISTORY_MESSAGES]

            await safe_send(
                {
                    "type": "turn_complete",
                    "text": full_reply,
                    "provider": used_provider,
                }
            )
        except asyncio.CancelledError:
            logger.info("Active turn cancelled (barge-in/interrupt).")
            raise
        except Exception as exc:
            logger.exception("Turn failed")
            await safe_send({"type": "error", "message": str(exc)})

    async def handle_audio_turn(
        audio_b64: str,
        mime_type: str,
        voice: str | None,
        use_browser_tts: bool,
    ) -> None:
        try:
            await safe_send({"type": "state", "state": "thinking"})
            audio_bytes = base64.b64decode(audio_b64)
            stt_res = await transcribe_audio(audio_bytes, mime_type=mime_type)

            if not stt_res.text:
                await safe_send({"type": "state", "state": "listening"})
                return

            await safe_send(
                {
                    "type": "transcript",
                    "text": stt_res.text,
                    "language": stt_res.language,
                    "provider": stt_res.provider,
                }
            )
            await run_turn(stt_res.text, stt_res.language, voice, use_browser_tts)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Audio turn failed")
            await safe_send({"type": "error", "message": str(exc)})

    try:
        await safe_send(
            {
                "type": "ready",
                "llm": settings.active_llm,
                "stt": settings.active_stt,
                "voice": settings.tts_voice,
            }
        )

        while True:
            msg = await ws.receive_json()
            msg_type = msg.get("type")

            if msg_type == "interrupt":
                await cancel_active()
                await safe_send({"type": "interrupted"})

            elif msg_type == "reset":
                await cancel_active()
                history.clear()
                await safe_send({"type": "reset_ok"})

            elif msg_type == "audio":
                await cancel_active()
                active_task = asyncio.create_task(
                    handle_audio_turn(
                        audio_b64=msg.get("audio", ""),
                        mime_type=msg.get("mimeType", "audio/wav"),
                        voice=msg.get("voice"),
                        use_browser_tts=bool(msg.get("browserTts", False)),
                    )
                )

            elif msg_type == "text":
                text = (msg.get("text") or "").strip()
                if not text:
                    continue
                await cancel_active()
                lang = msg.get("language") or detect_language_tag(text)
                await safe_send({"type": "state", "state": "thinking"})
                await safe_send(
                    {
                        "type": "transcript",
                        "text": text,
                        "language": lang,
                        "provider": msg.get("source", "browser-speech"),
                    }
                )
                active_task = asyncio.create_task(
                    run_turn(
                        user_text=text,
                        language=lang,
                        voice=msg.get("voice"),
                        use_browser_tts=bool(msg.get("browserTts", False)),
                    )
                )

    except WebSocketDisconnect:
        await cancel_active()
        logger.info("Client disconnected.")
    except Exception:
        await cancel_active()
        logger.exception("WebSocket error")
