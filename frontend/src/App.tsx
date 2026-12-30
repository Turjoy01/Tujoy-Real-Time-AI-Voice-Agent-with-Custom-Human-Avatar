import { useEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Upload,
  Wifi,
  WifiOff,
  Sparkles,
} from "lucide-react";
import { AvatarCanvas } from "./components/AvatarCanvas";
import { StatusIndicator } from "./components/StatusIndicator";
import { useVoiceAgent } from "./hooks/useVoiceAgent";
import { useVoiceCapture } from "./hooks/useVoiceCapture";
import { US_VOICES, type SpeechMode } from "./types";

const DEFAULT_AVATAR_URL = import.meta.env.VITE_AVATAR_URL || "/models/avatar.glb";

const QUICK_PROMPTS = [
  "Hello, how are you?",
  "আপনি কেমন আছেন?",
  "আজকের আবহাওয়া কেমন?",
  "Can you make a reservation আমি আগামীকাল চাই?",
];

export default function App() {
  const [voice, setVoice] = useState<string>(US_VOICES[0].id);
  const [speechMode, setSpeechMode] = useState<SpeechMode>("ai");
  const [browserLang, setBrowserLang] = useState<"en-US" | "bn-BD">("bn-BD");
  const [avatarUrl, setAvatarUrl] = useState<string>(DEFAULT_AVATAR_URL);
  const [draftText, setDraftText] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    agentState,
    connected,
    messages,
    errorMessage,
    setErrorMessage,
    player,
    interrupt,
    sendAudio,
    sendText,
    resetConversation,
    setMicListeningState,
  } = useVoiceAgent(voice, speechMode);

  const { micActive, micLevel, isUserSpeaking, interimText, toggleMic, commitSpeechNow } =
    useVoiceCapture({
    mode: speechMode,
    browserLang,
    isAgentSpeaking: agentState === "speaking",
    onSpeechStart: () => {
      if (agentState === "speaking" || agentState === "thinking") {
        interrupt();
      }
    },
    onAudioReady: sendAudio,
    onBrowserTranscript: (text) => sendText(text, "browser-speech"),
    onError: (msg) => setErrorMessage(msg),
  });

  useEffect(() => {
    setMicListeningState(micActive);
  }, [micActive, setMicListeningState]);

  const handleMicClick = () => {
    toggleMic();
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    setAvatarUrl(blobUrl);
  };

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftText.trim()) return;
    sendText(draftText, "typed");
    setDraftText("");
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-zinc-200/80 to-slate-300/75 text-slate-900 flex flex-col">
      {/* Header */}
      <header className="border-b border-slate-300/80 bg-white/75 px-5 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-900">
                Tujoy — Real-Time AI Voice Agent
              </h1>
              <p className="text-xs text-slate-500">
                English &amp; বাংলা Input → Natural US English Voice + Real-Time Lip Sync
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ${
                connected
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300"
                  : "bg-rose-50 text-rose-700 ring-1 ring-rose-300"
              }`}
            >
              {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {connected ? "Online" : "Reconnecting..."}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12 lg:p-5">
        {/* Left: Realistic Avatar Stage */}
        <section className="flex flex-col gap-3 lg:col-span-7">
          <div className="relative h-[380px] sm:h-[450px] lg:h-[510px]">
            <AvatarCanvas avatarUrl={avatarUrl} agentState={agentState} player={player} />

            {/* Top-center live state badge */}
            <div className="absolute left-1/2 top-4 -translate-x-1/2">
              <StatusIndicator
                state={agentState}
                micLevel={micLevel}
                isUserSpeaking={isUserSpeaking}
              />
            </div>

            {/* Live interim caption (Browser Speech mode) */}
            {interimText && (
              <div className="absolute bottom-20 left-1/2 max-w-[90%] -translate-x-1/2 rounded-xl bg-white/90 px-4 py-2 text-center text-sm text-slate-800 shadow-md ring-1 ring-slate-300 backdrop-blur-md">
                {interimText}
              </div>
            )}

            {/* Floating Primary Voice Controls */}
            <div className="absolute bottom-3.5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white/90 px-3 py-1.5 shadow-lg ring-1 ring-slate-300/90 backdrop-blur-md">
              <button
                onClick={handleMicClick}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer shadow-xs ${
                  micActive
                    ? "bg-emerald-600 text-white hover:bg-emerald-500"
                    : "bg-slate-900 text-white hover:bg-slate-800"
                }`}
              >
                {micActive ? <Mic className="h-3.5 w-3.5 shrink-0" /> : <MicOff className="h-3.5 w-3.5 shrink-0" />}
                {micActive ? "Mic Live" : "Start Talking"}
              </button>

              {isUserSpeaking && speechMode === "ai" && (
                <button
                  onClick={commitSpeechNow}
                  title="Send speech immediately"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-200 cursor-pointer"
                >
                  <Send className="h-3 w-3 shrink-0" />
                  Send
                </button>
              )}

              {(agentState === "speaking" || agentState === "thinking") && (
                <button
                  onClick={interrupt}
                  title="Interrupt response"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-100 px-3 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-300 hover:bg-rose-200 cursor-pointer"
                >
                  <Square className="h-3 w-3 shrink-0 fill-current" />
                  Stop
                </button>
              )}

              <button
                onClick={resetConversation}
                title="Reset conversation"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-slate-200/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-300/80 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                Reset
              </button>

              <button
                onClick={() => fileInputRef.current?.click()}
                title="Change 3D avatar"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-slate-200/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-300/80 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span>Avatar</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".glb,.gltf"
                className="hidden"
                onChange={handleAvatarUpload}
              />
            </div>
          </div>

          {/* Voice Mode & Accent Configuration Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-300/80 bg-white/75 px-4 py-3 text-xs shadow-sm backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-500 font-medium">Mode:</span>
              <button
                onClick={() => setSpeechMode("ai")}
                className={`rounded-lg px-3 py-1 font-medium transition cursor-pointer ${
                  speechMode === "ai"
                    ? "bg-slate-900 text-white shadow-xs"
                    : "bg-slate-200/80 text-slate-600 hover:text-slate-900"
                }`}
              >
                Auto Detect
              </button>
              <button
                onClick={() => setSpeechMode("browser")}
                className={`rounded-lg px-3 py-1 font-medium transition cursor-pointer ${
                  speechMode === "browser"
                    ? "bg-slate-900 text-white shadow-xs"
                    : "bg-slate-200/80 text-slate-600 hover:text-slate-900"
                }`}
              >
                Live Captions
              </button>

              {speechMode === "browser" && (
                <select
                  value={browserLang}
                  onChange={(e) => setBrowserLang(e.target.value as "en-US" | "bn-BD")}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-800"
                >
                  <option value="bn-BD">Input: বাংলা</option>
                  <option value="en-US">Input: English</option>
                </select>
              )}
            </div>

            {speechMode === "ai" && (
              <div className="flex items-center gap-2">
                <span className="text-slate-500 font-medium">Voice:</span>
                <select
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-800"
                >
                  {US_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </section>

        {/* Right: Live Bilingual Transcript & Controls */}
        <section className="flex flex-col rounded-3xl border border-slate-300/80 bg-white/75 shadow-lg backdrop-blur-md lg:col-span-5 h-[460px] lg:h-[572px]">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-800">Live Conversation</h2>
            <span className="text-[11px] text-slate-500">
              {messages.length} {messages.length === 1 ? "message" : "messages"}
            </span>
          </div>

          {errorMessage && (
            <div className="mx-4 mt-3 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {errorMessage}
            </div>
          )}

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center px-4">
                <p className="text-sm font-medium text-slate-700">
                  Speak in English, বাংলা, or mixed Banglish
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Click &ldquo;Start Talking&rdquo; or try one of the assessment prompts below:
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => sendText(prompt, "quick-test")}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-2xs hover:border-slate-900 hover:bg-slate-50 transition cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-2xs ${
                      msg.role === "user"
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-800 ring-1 ring-slate-200"
                    }`}
                  >
                    <p>{msg.text}</p>
                  </div>
                  <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-slate-500">
                    <span>{msg.role === "user" ? "You" : "Tujoy"}</span>
                    {msg.language && (
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 uppercase text-slate-600">
                        {msg.language}
                      </span>
                    )}
                    <span>{msg.timestamp}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Text input fallback for silent testing */}
          <form
            onSubmit={handleSubmitText}
            className="flex items-center gap-2 border-t border-slate-200 p-3"
          >
            <input
              type="text"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Or type in English / বাংলা to test..."
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!draftText.trim() || !connected}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
