"""Bilingual (English + Bangla + code-switching) Speech-to-Text with smart fallback."""

import asyncio
import json
import re
from dataclasses import dataclass
import httpx
from google import genai
from google.genai import types

from config import settings

_BENGALI_RE = re.compile(r"[\u0980-\u09FF]")
_LATIN_RE = re.compile(r"[A-Za-z]")
_TIMESTAMP_ONLY_RE = re.compile(r"^[\d:\s.,-]+$")


@dataclass
class STTResult:
    text: str
    language: str  # "en" | "bn" | "mixed"
    provider: str


def detect_language_tag(text: str, hint: str | None = None) -> str:
    has_bn = bool(_BENGALI_RE.search(text))
    has_en = bool(_LATIN_RE.search(text))
    if has_bn and has_en:
        return "mixed"
    if has_bn:
        return "bn"
    if hint and hint.lower().startswith("bn"):
        return "bn"
    return "en"


async def _transcribe_whisper_compatible(
    audio_bytes: bytes,
    mime_type: str,
    url: str,
    api_key: str,
    model: str,
    provider_name: str,
) -> STTResult:
    ext = "wav" if "wav" in mime_type else "webm"
    headers = {"Authorization": f"Bearer {api_key}"}
    files = {"file": (f"speech.{ext}", audio_bytes, mime_type)}
    data = {
        "model": model,
        "response_format": "verbose_json",
        "prompt": "English and Bangla (বাংলা) conversation, including Bangla-English mixed speech.",
    }
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(url, headers=headers, files=files, data=data)
        resp.raise_for_status()
        payload = resp.json()

    text = (payload.get("text") or "").strip()
    lang_hint = payload.get("language")
    return STTResult(
        text=text,
        language=detect_language_tag(text, lang_hint),
        provider=provider_name,
    )


def _transcribe_gemini_sync(audio_bytes: bytes, mime_type: str) -> STTResult:
    client = genai.Client(api_key=settings.gemini_api_key)
    prompt = (
        "Transcribe the spoken human speech verbatim. The speaker may speak English, Bangla (বাংলা), "
        "or a mix of Bangla and English (code-switching). Preserve Bangla in Bengali script and "
        "English in Latin script. NEVER output timestamps (like 00:00) or sound descriptions. "
        'Return ONLY valid JSON: {"text": "...", "language": "en"|"bn"|"mixed"}. '
        'If there is only silence or background noise with no clear speech, return {"text": "", "language": "en"}.'
    )
    response = client.models.generate_content(
        model=settings.gemini_model,
        contents=[
            types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
            prompt,
        ],
        config=types.GenerateContentConfig(
            temperature=0.0,
            response_mime_type="application/json",
        ),
    )
    raw = (response.text or "").strip()
    try:
        parsed = json.loads(raw)
        text = str(parsed.get("text", "")).strip()
        lang = str(parsed.get("language", "")).strip().lower()
        if lang not in {"en", "bn", "mixed"}:
            lang = detect_language_tag(text)
    except json.JSONDecodeError:
        text = raw
        lang = detect_language_tag(text)

    if _TIMESTAMP_ONLY_RE.match(text):
        text = ""

    return STTResult(text=text, language=lang, provider="gemini")


async def transcribe_audio(audio_bytes: bytes, mime_type: str = "audio/wav") -> STTResult:
    """Transcribe audio using available providers: Groq Whisper -> OpenAI Whisper -> Gemini Audio."""
    errors: list[str] = []

    if settings.groq_api_key:
        try:
            return await _transcribe_whisper_compatible(
                audio_bytes=audio_bytes,
                mime_type=mime_type,
                url="https://api.groq.com/openai/v1/audio/transcriptions",
                api_key=settings.groq_api_key,
                model="whisper-large-v3-turbo",
                provider_name="groq-whisper",
            )
        except Exception as exc:
            errors.append(f"groq: {exc}")

    if settings.openai_api_key:
        try:
            return await _transcribe_whisper_compatible(
                audio_bytes=audio_bytes,
                mime_type=mime_type,
                url="https://api.openai.com/v1/audio/transcriptions",
                api_key=settings.openai_api_key,
                model="whisper-1",
                provider_name="openai-whisper",
            )
        except Exception as exc:
            errors.append(f"openai: {exc}")

    if settings.gemini_api_key:
        try:
            return await asyncio.to_thread(_transcribe_gemini_sync, audio_bytes, mime_type)
        except Exception as exc:
            errors.append(f"gemini: {exc}")

    if errors:
        raise RuntimeError("All STT providers failed: " + " | ".join(errors))
    raise RuntimeError(
        "No STT API key configured (set OPENAI_API_KEY, GEMINI_API_KEY, or GROQ_API_KEY) "
        "or switch to Browser Speech mode."
    )
