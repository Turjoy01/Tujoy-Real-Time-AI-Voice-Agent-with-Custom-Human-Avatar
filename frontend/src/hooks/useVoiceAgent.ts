import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentState,
  BackendHealth,
  SpeechMode,
  TranscriptMessage,
  VisemeCue,
} from "../types";
import { AudioQueuePlayer } from "../utils/audioQueue";

const WS_URL =
  import.meta.env.VITE_WS_URL ||
  `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws/voice`;

const API_URL = import.meta.env.VITE_API_URL || "";

function timeLabel(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function useVoiceAgent(voice: string, speechMode: SpeechMode) {
  const [agentState, setAgentState] = useState<AgentState>("idle");
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeProvider, setActiveProvider] = useState<string>("");
  const [health, setHealth] = useState<BackendHealth | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const micActiveRef = useRef(false);
  const streamingReplyIdRef = useRef<string | null>(null);

  const playerRef = useRef<AudioQueuePlayer | null>(null);
  if (!playerRef.current) {
    playerRef.current = new AudioQueuePlayer((playing) => {
      if (playing) {
        setAgentState("speaking");
      } else {
        setAgentState((prev) =>
          prev === "speaking" ? (micActiveRef.current ? "listening" : "idle") : prev
        );
      }
    });
  }

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/health`);
      if (res.ok) {
        const data = (await res.json()) as BackendHealth;
        setHealth(data);
      }
    } catch {
      // backend might still be starting
    }
  }, []);

  const connect = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setErrorMessage(null);
      void fetchHealth();
    };

    ws.onclose = () => {
      setConnected(false);
      reconnectTimerRef.current = window.setTimeout(connect, 2000);
    };

    ws.onerror = () => {
      setConnected(false);
    };

    ws.onmessage = (event) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(event.data as string) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = data.type as string;

      if (type === "ready") {
        setActiveProvider(String(data.llm || ""));
      } else if (type === "state") {
        const next = data.state as AgentState;
        if (next === "listening" && !micActiveRef.current) {
          setAgentState("idle");
        } else {
          setAgentState(next);
        }
      } else if (type === "transcript") {
        streamingReplyIdRef.current = null;
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "user",
            text: String(data.text || ""),
            language: String(data.language || "en"),
            provider: String(data.provider || ""),
            timestamp: timeLabel(),
          },
        ]);
      } else if (type === "audio_chunk" || type === "assistant_sentence") {
        const sentence = String(data.text || "");
        const provider = String(data.provider || "");
        if (provider) setActiveProvider(provider);

        setMessages((prev) => {
          if (streamingReplyIdRef.current) {
            return prev.map((m) =>
              m.id === streamingReplyIdRef.current
                ? { ...m, text: `${m.text} ${sentence}`.trim(), provider }
                : m
            );
          }
          const id = crypto.randomUUID();
          streamingReplyIdRef.current = id;
          return [
            ...prev,
            {
              id,
              role: "assistant",
              text: sentence,
              language: "en",
              provider,
              timestamp: timeLabel(),
            },
          ];
        });

        if (type === "audio_chunk" && data.audio) {
          playerRef.current?.enqueueAudio(
            String(data.audio),
            (data.visemes as VisemeCue[]) || []
          );
        } else if (sentence) {
          playerRef.current?.enqueueBrowserSpeech(sentence);
        }
      } else if (type === "turn_complete") {
        streamingReplyIdRef.current = null;
        if (!playerRef.current?.speaking) {
          setAgentState(micActiveRef.current ? "listening" : "idle");
        }
      } else if (type === "reset_ok") {
        streamingReplyIdRef.current = null;
        setMessages([]);
        setErrorMessage(null);
      } else if (type === "error") {
        streamingReplyIdRef.current = null;
        setErrorMessage(String(data.message || "Unexpected server error."));
        setAgentState("error");
      }
    };
  }, [fetchHealth]);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      playerRef.current?.stop();
    };
  }, [connect]);

  const interrupt = useCallback(() => {
    playerRef.current?.stop();
    streamingReplyIdRef.current = null;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "interrupt" }));
    }
    setAgentState(micActiveRef.current ? "listening" : "idle");
  }, []);

  const sendAudio = useCallback(
    (wavBase64: string) => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        setErrorMessage("Backend WebSocket disconnected. Start the FastAPI server on port 8000.");
        return;
      }
      setErrorMessage(null);
      setAgentState("thinking");
      wsRef.current.send(
        JSON.stringify({
          type: "audio",
          audio: wavBase64,
          mimeType: "audio/wav",
          voice,
          browserTts: speechMode === "browser",
        })
      );
    },
    [speechMode, voice]
  );

  const sendText = useCallback(
    (text: string, source = "typed") => {
      const clean = text.trim();
      if (!clean) return;
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        setErrorMessage("Backend WebSocket disconnected. Start the FastAPI server on port 8000.");
        return;
      }
      playerRef.current?.stop();
      setErrorMessage(null);
      setAgentState("thinking");
      wsRef.current.send(
        JSON.stringify({
          type: "text",
          text: clean,
          source,
          voice,
          browserTts: speechMode === "browser",
        })
      );
    },
    [speechMode, voice]
  );

  const resetConversation = useCallback(() => {
    playerRef.current?.stop();
    setMessages([]);
    setErrorMessage(null);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "reset" }));
    }
    setAgentState(micActiveRef.current ? "listening" : "idle");
  }, []);

  const setMicListeningState = useCallback((active: boolean) => {
    micActiveRef.current = active;
    setAgentState((prev) => {
      if (prev === "thinking" || prev === "speaking") return prev;
      return active ? "listening" : "idle";
    });
  }, []);

  return {
    agentState,
    connected,
    messages,
    errorMessage,
    setErrorMessage,
    activeProvider,
    health,
    player: playerRef.current,
    interrupt,
    sendAudio,
    sendText,
    resetConversation,
    setMicListeningState,
  };
}
