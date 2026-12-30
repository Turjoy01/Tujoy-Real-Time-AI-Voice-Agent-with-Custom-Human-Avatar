import { Brain, Ear, MicOff, Volume2, AlertCircle } from "lucide-react";
import type { AgentState } from "../types";

interface StatusIndicatorProps {
  state: AgentState;
  micLevel: number;
  isUserSpeaking?: boolean;
}

const STATE_META: Record<
  AgentState,
  { label: string; color: string; dot: string; Icon: typeof Ear }
> = {
  idle: {
    label: "Ready — Click Mic to Talk",
    color: "bg-white/85 text-slate-700 border-slate-300 shadow-sm",
    dot: "bg-slate-400",
    Icon: MicOff,
  },
  listening: {
    label: "Listening (EN / বাংলা)",
    color: "bg-emerald-50/95 text-emerald-800 border-emerald-300 shadow-sm",
    dot: "bg-emerald-500 animate-pulse",
    Icon: Ear,
  },
  thinking: {
    label: "Thinking...",
    color: "bg-amber-50/95 text-amber-800 border-amber-300 shadow-sm",
    dot: "bg-amber-500 animate-ping",
    Icon: Brain,
  },
  speaking: {
    label: "Speaking (US English)",
    color: "bg-sky-50/95 text-sky-800 border-sky-300 shadow-sm",
    dot: "bg-sky-500 animate-pulse",
    Icon: Volume2,
  },
  error: {
    label: "Attention Needed",
    color: "bg-rose-50/95 text-rose-800 border-rose-300 shadow-sm",
    dot: "bg-rose-500",
    Icon: AlertCircle,
  },
};

export function StatusIndicator({ state, micLevel, isUserSpeaking }: StatusIndicatorProps) {
  const { label, color, dot, Icon } = STATE_META[state];
  const displayLabel =
    state === "listening" && isUserSpeaking ? "Hearing you..." : label;

  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-full border px-4 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${color}`}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} />
      <Icon className="h-3.5 w-3.5" />
      <span>{displayLabel}</span>
      {state === "listening" && (
        <div className="ml-1 flex items-end gap-0.5 h-3">
          {[0.25, 0.55, 0.85, 0.45].map((scale, i) => (
            <span
              key={i}
              className="w-0.5 rounded-full bg-emerald-400 transition-all duration-75"
              style={{ height: `${Math.max(20, Math.min(100, micLevel * 100 * scale + 20))}%` }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
