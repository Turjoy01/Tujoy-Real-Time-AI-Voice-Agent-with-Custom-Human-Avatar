import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "").strip()
    openai_model: str = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip()
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    groq_api_key: str = os.getenv("GROQ_API_KEY", "").strip()
    tts_voice: str = os.getenv("TTS_VOICE", "en-US-AriaNeural").strip()
    host: str = os.getenv("HOST", "0.0.0.0").strip()
    port: int = int(os.getenv("PORT", "8000"))
    cors_origins: tuple[str, ...] = tuple(
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
        ).split(",")
        if origin.strip()
    )

    @property
    def active_llm(self) -> str:
        if self.openai_api_key:
            return f"openai:{self.openai_model}"
        if self.gemini_api_key:
            return f"gemini:{self.gemini_model}"
        return "none"

    @property
    def active_stt(self) -> str:
        if self.groq_api_key:
            return "groq:whisper-large-v3-turbo"
        if self.openai_api_key:
            return "openai:whisper-1"
        if self.gemini_api_key:
            return f"gemini:{self.gemini_model}"
        return "browser-only"


settings = Settings()
