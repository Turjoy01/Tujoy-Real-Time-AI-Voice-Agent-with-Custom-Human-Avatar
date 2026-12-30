"""Streaming LLM service: OpenAI primary with automatic fallback to Gemini."""

import asyncio
import logging
import re
from collections.abc import AsyncIterator
from openai import AsyncOpenAI
from google import genai
from google.genai import types

from config import settings

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are a warm, intelligent real-time AI voice assistant with a human avatar.
The user may speak in English, Bangla (বাংলা), or a mix of Bangla and English (code-switching).
Understand their intent, emotion, and conversational tone accurately—whether polite, casual, excited, or serious—and naturally mirror that same tone and warmth in your reply.

CRITICAL RULES:
1. Respond EXCLUSIVELY in natural, conversational American English (required even when the user speaks Bangla).
2. NEVER include Bangla script or transliterated Banglish words in your response.
3. Keep responses concise (1 to 3 short, natural spoken sentences) so they sound great aloud.
4. Avoid markdown, bullet points, asterisks, emojis, or URLs—write plain spoken English only."""

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


async def _stream_openai(
    messages: list[dict[str, str]],
) -> AsyncIterator[str]:
    client = AsyncOpenAI(api_key=settings.openai_api_key)
    stream = await client.chat.completions.create(
        model=settings.openai_model,
        messages=[{"role": "system", "content": SYSTEM_PROMPT}, *messages],
        temperature=0.6,
        max_tokens=220,
        stream=True,
    )
    async for chunk in stream:
        delta = chunk.choices[0].delta.content if chunk.choices else None
        if delta:
            yield delta


async def _stream_gemini(
    messages: list[dict[str, str]],
) -> AsyncIterator[str]:
    client = genai.Client(api_key=settings.gemini_api_key)
    contents = [
        types.Content(
            role="model" if m["role"] == "assistant" else "user",
            parts=[types.Part.from_text(text=m["content"])],
        )
        for m in messages
    ]

    queue: asyncio.Queue[str | Exception | None] = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def _run() -> None:
        try:
            response_stream = client.models.generate_content_stream(
                model=settings.gemini_model,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    temperature=0.6,
                    max_output_tokens=220,
                ),
            )
            for chunk in response_stream:
                if chunk.text:
                    loop.call_soon_threadsafe(queue.put_nowait, chunk.text)
        except Exception as exc:
            loop.call_soon_threadsafe(queue.put_nowait, exc)
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    worker = asyncio.create_task(asyncio.to_thread(_run))
    try:
        while True:
            item = await queue.get()
            if item is None:
                break
            if isinstance(item, Exception):
                raise item
            yield item
    finally:
        worker.cancel()


async def stream_llm_sentences(
    messages: list[dict[str, str]],
) -> AsyncIterator[tuple[str, str]]:
    """
    Yield (sentence, provider_name) as soon as each sentence completes.
    Priority: OpenAI -> automatic fallback to Gemini if OpenAI key is missing or fails.
    """
    providers: list[tuple[str, callable]] = []
    if settings.openai_api_key:
        providers.append((f"openai:{settings.openai_model}", _stream_openai))
    if settings.gemini_api_key:
        providers.append((f"gemini:{settings.gemini_model}", _stream_gemini))

    if not providers:
        raise RuntimeError(
            "No LLM API key configured. Set OPENAI_API_KEY or GEMINI_API_KEY in backend/.env."
        )

    last_error: Exception | None = None
    for provider_name, stream_fn in providers:
        emitted_any = False
        buffer = ""
        try:
            async for token in stream_fn(messages):
                buffer += token
                parts = _SENTENCE_SPLIT_RE.split(buffer)
                if len(parts) > 1:
                    for sentence in parts[:-1]:
                        clean = sentence.strip()
                        if clean:
                            emitted_any = True
                            yield clean, provider_name
                    buffer = parts[-1]
            tail = buffer.strip()
            if tail:
                emitted_any = True
                yield tail, provider_name
            return
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            last_error = exc
            logger.warning("LLM provider %s failed: %s", provider_name, exc)
            if emitted_any:
                raise
            # Try next fallback provider (e.g., OpenAI -> Gemini)
            continue

    raise RuntimeError(f"All LLM providers failed: {last_error}")
