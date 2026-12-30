export type AgentState = "idle" | "listening" | "thinking" | "speaking" | "error";

export type SpeechMode = "ai" | "browser";

export interface VisemeCue {
  timeMs: number;
  durationMs: number;
  viseme: string;
  weight: number;
}

export interface LipSyncFrame {
  active: boolean;
  viseme: string;
  weight: number;
  amplitude: number;
}

export interface TranscriptMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  language?: string;
  provider?: string;
  timestamp: string;
}

export interface BackendHealth {
  status: string;
  llm_primary: string;
  llm_fallback: string;
  stt_provider: string;
  tts_voice: string;
  providers: {
    openai: boolean;
    gemini: boolean;
    groq: boolean;
  };
}

export const US_VOICES = [
  { id: "en-US-AriaNeural", label: "Sarah (US Female)" },
  { id: "en-US-AvaMultilingualNeural", label: "Emma (US Female)" },
  { id: "en-US-AndrewMultilingualNeural", label: "Daniel (US Male)" },
  { id: "en-US-GuyNeural", label: "Michael (US Male)" },
] as const;
