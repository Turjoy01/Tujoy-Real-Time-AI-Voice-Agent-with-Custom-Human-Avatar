# Tujoy — Real-Time AI Voice Agent with Custom Human Avatar

A real-time conversational AI voice agent featuring a realistic 3D human avatar with live lip synchronization. It understands spoken **English**, **Bangla (বাংলা)**, and **Bangla-English code-switching**, and always responds exclusively in **natural US English** speech with synchronized mouth movements.

## Features

- **Realistic 3D Human Avatar**: Renders a custom realistic Avaturn `.glb` human avatar in real time (Three.js, 60 FPS) with studio lighting, natural eye blinking, subtle breathing, head motion, and state expressions (`listening`, `thinking`, `speaking`). You can also upload any custom `.glb` avatar with ARKit/Oculus blendshapes directly in the UI.
- **Bilingual STT + Auto Language Detection**:
  - **AI Mode (Default)**: Continuous microphone listening with Web Audio Voice Activity Detection (VAD) and automatic language detection (`EN`, `BN`, `MIXED`) via **Groq Whisper** → **OpenAI Whisper** → **Gemini Audio** fallback chain.
  - **Browser Native Mode (Chrome/Edge)**: One-click toggle to use Chrome/Edge's built-in `SpeechRecognition` and `speechSynthesis` APIs.
- **Dual-LLM Automatic Fallback (OpenAI → Gemini)**:
  - Uses **OpenAI** (`gpt-4o-mini` by default) as the primary conversational LLM when `OPENAI_API_KEY` is configured.
  - Automatically falls back to **Google Gemini** (`gemini-3.5-flash-lite` by default) if `OPENAI_API_KEY` is missing or if OpenAI fails (quota/network/auth error).
  - Strictly enforces natural, conversational **English-only** output regardless of input language, with multi-turn session memory.
- **Natural US English TTS (`edge-tts`)**:
  - Uses Microsoft Edge's natural neural US English voices (`en-US-AriaNeural`, `en-US-AvaMultilingualNeural`, `en-US-AndrewMultilingualNeural`, `en-US-GuyNeural`) — free, no TTS API key required.
  - Streams sentence-by-sentence with exact `WordBoundary` millisecond timestamps.
- **Real-Time Lip Synchronization & Barge-In**:
  - Maps `WordBoundary` cues to phonetic visemes blended with live Web Audio `AnalyserNode` RMS amplitude.
  - Mouth movements stop immediately when audio ends or when the user interrupts mid-sentence.

---

## Project Structure

```text
ai voice agent/
├── backend/
│   ├── main.py            # FastAPI server (/ws/voice WebSocket + /health)
│   ├── config.py          # Environment config & provider priority
│   ├── stt.py             # Bilingual STT (Groq Whisper -> OpenAI Whisper -> Gemini Audio)
│   ├── llm.py             # Streaming LLM (OpenAI primary -> Gemini automatic fallback)
│   ├── tts.py             # edge-tts US English neural synthesis + WordBoundary timings
│   ├── viseme.py          # Phoneme/grapheme-to-viseme timeline builder
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── public/models/
│   │   └── avatar.glb     # Realistic 3D human avatar (Avaturn, ARKit/Oculus morph targets)
│   ├── src/
│   │   ├── components/
│   │   │   ├── AvatarCanvas.tsx     # Three.js 3D renderer, lip-sync & natural motion
│   │   │   └── StatusIndicator.tsx  # Listening / Thinking / Speaking visual badge
│   │   ├── hooks/
│   │   │   ├── useVoiceAgent.ts     # WebSocket state machine, streaming & interruption
│   │   │   └── useVoiceCapture.ts   # Adaptive VAD mic capture + Chrome/Edge Speech API
│   │   ├── utils/
│   │   │   ├── audioQueue.ts        # Gapless Web Audio queue + AnalyserNode lip-sync
│   │   │   └── wavEncoder.ts        # 16kHz mono PCM -> WAV encoder
│   │   ├── types.ts
│   │   └── App.tsx
│   ├── package.json
│   └── .env.example
├── docs/
│   └── ARCHITECTURE.md    # Technical design, workflow, trade-offs & future work
└── README.md
```

---

## Setup & Running Locally

### Prerequisites
- **Python 3.10+** (tested on Python 3.12)
- **Node.js 20+** and **npm**
- **At least one LLM API key**: `OPENAI_API_KEY` and/or `GEMINI_API_KEY` (optional: `GROQ_API_KEY` for ultra-low-latency Whisper STT)

### 1. Configure Backend Environment

Copy `backend/.env.example` to `backend/.env` and add your API key(s):

```powershell
Copy-Item backend\.env.example backend\.env
```

Edit `backend/.env`:
```env
# Primary LLM (leave blank to automatically use Gemini)
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini

# Automatic Fallback LLM (used if OPENAI_API_KEY is empty or fails)
GEMINI_API_KEY=AIza...
GEMINI_MODEL=gemini-3.5-flash-lite

# Optional: Ultra-fast Whisper STT (~300ms)
GROQ_API_KEY=

# Microsoft Edge US English Neural Voice (no key needed)
TTS_VOICE=en-US-AriaNeural
```

### 2. Start Backend (FastAPI)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Verify backend health at: `http://127.0.0.1:8000/health`

### 3. Start Frontend (React + Vite)

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** in Chrome or Microsoft Edge, allow microphone access, and click **Start Talking**.

---

## Testing the Assessment Scenarios

1. **English**: Say *"Hello, how are you?"* → Responds in US English with synced lips.
2. **Bangla**: Say *"আপনি কেমন আছেন?"* → Detected as `BN`, responds in US English.
3. **Bangla Weather Query**: Say *"আজকের আবহাওয়া কেমন?"* → Detected as `BN`, asks which location in US English.
4. **Code-Switching**: Say *"Can you make a reservation আমি আগামীকাল চাই?"* → Detected as `MIXED`, responds naturally in US English.
5. **Multi-Turn Memory**: Ask a follow-up question referencing your previous turn.
6. **Interruption (Barge-In)**: Start speaking while Tujoy is talking — playback stops immediately, lips return to neutral, and the agent listens to your new input.

---

## Documentation

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete system workflow, technology rationale, lip-sync mechanics, limitations, and planned improvements.
