"""Natural US English TTS using Microsoft Edge Neural voices (edge-tts)."""

import base64
from dataclasses import dataclass
import edge_tts

from config import settings
from viseme import VisemeCue, build_viseme_timeline


@dataclass
class TTSResult:
    audio_b64: str
    mime_type: str
    visemes: list[VisemeCue]
    duration_ms: float


async def synthesize_speech(
    text: str, voice: str | None = None
) -> TTSResult:
    """Synthesize text to MP3 + timed viseme cues using edge-tts."""
    cleaned = text.strip()
    if not cleaned:
        return TTSResult(audio_b64="", mime_type="audio/mpeg", visemes=[], duration_ms=0.0)

    selected_voice = voice or settings.tts_voice
    communicate = edge_tts.Communicate(
        cleaned,
        voice=selected_voice,
        boundary="WordBoundary",
    )

    audio_chunks: list[bytes] = []
    word_boundaries: list[dict] = []

    async for chunk in communicate.stream():
        chunk_type = chunk.get("type")
        if chunk_type == "audio":
            audio_chunks.append(chunk["data"])
        elif chunk_type == "WordBoundary":
            # edge-tts timestamps are in 100-nanosecond ticks -> divide by 10,000 for ms
            word_boundaries.append(
                {
                    "offset_ms": chunk["offset"] / 10_000.0,
                    "duration_ms": chunk["duration"] / 10_000.0,
                    "text": chunk["text"],
                }
            )

    audio_bytes = b"".join(audio_chunks)
    visemes = build_viseme_timeline(word_boundaries)
    duration_ms = (
        max((wb["offset_ms"] + wb["duration_ms"] for wb in word_boundaries), default=0.0)
    )

    return TTSResult(
        audio_b64=base64.b64encode(audio_bytes).decode("ascii"),
        mime_type="audio/mpeg",
        visemes=visemes,
        duration_ms=round(duration_ms, 1),
    )
