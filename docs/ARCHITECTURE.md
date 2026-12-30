# Technical Architecture & Design Document

## 1. End-to-End Real-Time Workflow

```mermaid
flowchart LR
    Mic["Microphone + Adaptive VAD / Web Speech"] -->|"16kHz WAV or Final Text"| WS["FastAPI WebSocket (/ws/voice)"]
    WS --> STT["Bilingual STT (Groq Whisper -> OpenAI Whisper -> Gemini Audio)"]
    STT -->|"Transcript + Language Tag (EN/BN/MIXED)"| LLM["Streaming LLM (OpenAI Primary -> Gemini Fallback)"]
    LLM -->|"Sentence-by-Sentence Stream"| TTS["edge-tts (en-US Neural) + WordBoundary Timings"]
    TTS -->|"MP3 Chunk + Viseme Timeline"| Queue["Web Audio Queue Player + AnalyserNode"]
    Queue -->|"60 FPS Viseme + RMS Amplitude"| Avatar["Three.js Realistic 3D Human Avatar (ARKit/Oculus Blendshapes)"]
    Mic -.->|"Barge-In Speech Detected"| Cancel["Stop Audio + Reset Mouth + Cancel Backend Task"]
```

### Step-by-Step Pipeline
1. **Speech Capture & VAD (`frontend/src/hooks/useVoiceCapture.ts`)**:
   - Continuously monitors microphone audio via Web Audio API with echo cancellation and noise suppression.
   - Detects speech onset and end-of-utterance using a 300–3000 Hz human-voice bandpass filter with peak-relative hysteresis (650 ms silence end) and a pre-roll buffer so initial syllables are never clipped.
   - Encodes speech directly in the browser as 16 kHz mono RIFF WAV and sends it over the persistent WebSocket.
   - Alternatively, users can switch to **Browser Native Mode** (Chrome/Edge `SpeechRecognition` + `speechSynthesis`) with one click.
2. **Bilingual Speech Recognition (`backend/stt.py`)**:
   - Automatically selects the fastest configured provider: `Groq whisper-large-v3-turbo` → `OpenAI whisper-1` → `Gemini 3.5 Flash-Lite Audio`.
   - Preserves Bengali script (`[\u0980-\u09FF]`) and Latin script (`[A-Za-z]`) to classify each utterance as `en`, `bn`, or `mixed` (code-switching).
3. **LLM Conversation with Dual-Provider Fallback (`backend/llm.py`)**:
   - Maintains a rolling session history (last 16 messages / 8 turns) per WebSocket connection.
   - Streams tokens from **OpenAI** (`gpt-4o-mini`) when `OPENAI_API_KEY` is present. If `OPENAI_API_KEY` is absent or throws an API/quota error before streaming starts, it seamlessly falls back to **Gemini** (`gemini-3.5-flash-lite`).
   - Enforces English-only spoken responses via a strict system instruction (no Bangla script, no Banglish, no markdown, concise 1–3 sentence conversational turns).
   - Splits tokens on sentence boundaries (`.`, `?`, `!`) so synthesis begins immediately after the first sentence instead of waiting for the entire response.
4. **US English TTS & Viseme Generation (`backend/tts.py`, `backend/viseme.py`)**:
   - Uses `edge-tts` (`en-US-AriaNeural` default) with `boundary="WordBoundary"` to obtain natural American English MP3 audio and exact word timestamps (converted from 100 ns ticks to milliseconds).
   - Maps each word's graphemes/digraphs (`th`, `sh`, `ch`, `ph`, `oo`, `ee`, bilabials `p/b/m`, labiodentals `f/v`, vowels) into Oculus/ARKit viseme cues (`aa`, `E`, `I`, `O`, `U`, `PP`, `FF`, `TH`, `SS`, `DD`, `nn`, `RR`, `kk`, `CH`).
5. **Real-Time Lip Synchronization & Avatar Animation (`frontend/src/utils/audioQueue.ts`, `frontend/src/components/AvatarCanvas.tsx`)**:
   - Decodes each MP3 sentence into Web Audio `AudioBuffer` and plays chunks gaplessly through an `AnalyserNode`.
   - At 60 FPS, `AvatarCanvas` queries `player.getLipSyncFrame()`, combining the active timed viseme with real-time RMS audio energy so pauses naturally close the mouth and stressed syllables open wider.
   - Drives both Oculus `viseme_*` and ARKit (`jawOpen`, `mouthFunnel`, `mouthPucker`, `mouthClose`, `mouthSmileLeft/Right`) morph targets, plus randomized blinking, subtle breathing, head sway, and state expressions (`listening`, `thinking`, `speaking`).
   - When playback finishes or is interrupted, `frame.active` becomes `false` immediately and all mouth morphs lerp cleanly to `0`.

---

## 2. Technology Choices & Trade-Offs

| Layer | Choice | Rationale & Trade-Off |
| :--- | :--- | :--- |
| **Avatar** | Realistic Avaturn 3D GLB + Three.js | Runs locally at 60 FPS in any browser with zero GPU server cost and true programmatic viseme control. Slightly less skin micro-texture realism than cloud video-synthesis APIs (HeyGen/Simli) or CUDA-heavy LivePortrait, but 100% real-time, open, and free. |
| **STT** | Groq/OpenAI Whisper + Gemini Audio + Browser toggle | Whisper and Gemini natively handle Bangla + English + code-switching with auto-detection, whereas Browser `SpeechRecognition` requires a fixed language (`bn-BD` or `en-US`) and struggles with mid-sentence code-switching. |
| **LLM** | OpenAI (`gpt-4o-mini`) → Gemini (`gemini-3.5-flash-lite`) | Low time-to-first-token, strong Bangla comprehension, and automatic provider resilience when one key is missing or rate-limited. |
| **TTS** | `edge-tts` (`en-US-AriaNeural`) + Browser fallback | Natural Microsoft Edge US English neural voices with zero API key and exact `WordBoundary` timestamps. Trade-off: relies on Microsoft's online Edge TTS endpoint (automatically falls back to browser `speechSynthesis` if unreachable). |
| **Transport** | FastAPI WebSocket + Sentence Streaming | Full-duplex messaging enables instant `{ type: "interrupt" }` cancellation and ~1–1.5s first-audio latency without complex WebRTC signaling infrastructure. |

---

## 3. Known Limitations & Potential Improvements

### Current Limitations
- **Energy-Based VAD**: Client-side RMS VAD works reliably in normal indoor environments with browser echo cancellation, though loud background speech can occasionally trigger false positives compared to neural Silero VAD.
- **Grapheme-Based Visemes**: Mapping English words via digraph/letter rules is fast and dependency-free, though slightly less phonetically exact on irregular English spellings than a full CMUdict/G2P neural phoneme aligner.
- **Unofficial Edge TTS Client**: `edge-tts` depends on Microsoft's public Edge speech endpoint; production deployments at scale should pair it with Azure Speech SDK, OpenAI TTS, or ElevenLabs.

### Future Improvements
1. **WebRTC Full-Duplex Audio (LiveKit / Pipecat)** for sub-500 ms end-to-end turn latency and hardware-grade echo cancellation.
2. **Neural Phoneme Alignment (CMUdict / HeadTTS)** for true IPA-to-viseme co-articulation smoothing.
3. **Tool Calling / Function Execution** (live weather lookup, calendar/reservation booking) so queries like *"আজকের আবহাওয়া কেমন?"* or *"Can you make a reservation?"* execute real actions.
4. **Optional GPU Photorealistic Video Mode** (MuseTalk / LivePortrait) for deployments with a dedicated NVIDIA GPU.
