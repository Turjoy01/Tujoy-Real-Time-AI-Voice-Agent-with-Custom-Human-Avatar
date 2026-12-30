import type { LipSyncFrame, VisemeCue } from "../types";

interface QueuedAudioItem {
  kind: "buffer";
  audioB64: string;
  visemes: VisemeCue[];
}

interface QueuedBrowserTtsItem {
  kind: "browser";
  text: string;
}

type QueueItem = QueuedAudioItem | QueuedBrowserTtsItem;

const SILENT_FRAME: LipSyncFrame = {
  active: false,
  viseme: "sil",
  weight: 0,
  amplitude: 0,
};

const BROWSER_VISEME_CYCLE = ["aa", "E", "O", "I", "PP", "DD", "U", "SS"];

/**
 * Gapless Web Audio queue player with synchronized viseme + amplitude lip-sync
 * and instant barge-in cancellation.
 */
export class AudioQueuePlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timeDomainData: Uint8Array<ArrayBuffer> | null = null;

  private queue: QueueItem[] = [];
  private isPlaying = false;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeVisemes: VisemeCue[] = [];
  private activeStartCtxTime = 0;
  private activeBrowserSpeaking = false;
  private browserStartPerfMs = 0;

  private onPlaybackStateChange?: (playing: boolean) => void;

  constructor(onPlaybackStateChange?: (playing: boolean) => void) {
    this.onPlaybackStateChange = onPlaybackStateChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.4;
      this.analyser.connect(this.ctx.destination);
      this.timeDomainData = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  enqueueAudio(audioB64: string, visemes: VisemeCue[]): void {
    if (!audioB64) return;
    this.queue.push({ kind: "buffer", audioB64, visemes });
    if (!this.isPlaying) {
      void this.drain();
    }
  }

  enqueueBrowserSpeech(text: string): void {
    if (!text.trim()) return;
    this.queue.push({ kind: "browser", text });
    if (!this.isPlaying) {
      void this.drain();
    }
  }

  stop(): void {
    this.queue = [];
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // already stopped
      }
      this.activeSource = null;
    }
    if (this.activeBrowserSpeaking && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.activeBrowserSpeaking = false;
    this.activeVisemes = [];
    if (this.isPlaying) {
      this.isPlaying = false;
      this.onPlaybackStateChange?.(false);
    }
  }

  get speaking(): boolean {
    return this.isPlaying;
  }

  /** Sample current lip-sync viseme + audio RMS amplitude at 60fps. */
  getLipSyncFrame(): LipSyncFrame {
    if (!this.isPlaying) return SILENT_FRAME;

    // Browser speechSynthesis fallback cadence
    if (this.activeBrowserSpeaking) {
      const elapsed = performance.now() - this.browserStartPerfMs;
      const idx = Math.floor(elapsed / 110) % BROWSER_VISEME_CYCLE.length;
      const pulse = 0.45 + 0.35 * Math.abs(Math.sin(elapsed * 0.018));
      return {
        active: true,
        viseme: BROWSER_VISEME_CYCLE[idx],
        weight: pulse,
        amplitude: pulse,
      };
    }

    if (!this.ctx || !this.activeSource || !this.analyser || !this.timeDomainData) {
      return SILENT_FRAME;
    }

    // Real-time RMS amplitude from audio stream
    this.analyser.getByteTimeDomainData(this.timeDomainData);
    let sumSq = 0;
    for (let i = 0; i < this.timeDomainData.length; i++) {
      const norm = (this.timeDomainData[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / this.timeDomainData.length);
    const amplitude = Math.min(1, rms * 3.8);

    const elapsedMs = (this.ctx.currentTime - this.activeStartCtxTime) * 1000;
    let currentViseme = "aa";
    let currentWeight = amplitude;

    for (const cue of this.activeVisemes) {
      if (elapsedMs >= cue.timeMs && elapsedMs <= cue.timeMs + cue.durationMs + 25) {
        currentViseme = cue.viseme;
        // Blend exact phonetic weight with real audio amplitude so pauses close the mouth
        currentWeight = Math.min(1, cue.weight * (0.45 + 0.75 * amplitude));
        break;
      }
    }

    if (amplitude < 0.03) {
      return { active: true, viseme: "sil", weight: 0, amplitude: 0 };
    }

    return {
      active: true,
      viseme: currentViseme,
      weight: currentWeight,
      amplitude,
    };
  }

  private async drain(): Promise<void> {
    this.isPlaying = true;
    this.onPlaybackStateChange?.(true);

    while (this.queue.length > 0 && this.isPlaying) {
      const next = this.queue.shift()!;
      if (next.kind === "buffer") {
        await this.playAudioChunk(next);
      } else {
        await this.playBrowserUtterance(next.text);
      }
    }

    this.activeSource = null;
    this.activeVisemes = [];
    this.activeBrowserSpeaking = false;
    if (this.isPlaying) {
      this.isPlaying = false;
      this.onPlaybackStateChange?.(false);
    }
  }

  private async playAudioChunk(item: QueuedAudioItem): Promise<void> {
    const ctx = this.ensureContext();
    const binary = atob(item.audioB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    let audioBuffer: AudioBuffer;
    try {
      audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
    } catch {
      return;
    }

    if (!this.isPlaying) return;

    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.analyser!);

      this.activeSource = source;
      this.activeVisemes = item.visemes;
      this.activeStartCtxTime = ctx.currentTime;

      source.onended = () => {
        if (this.activeSource === source) {
          this.activeSource = null;
          this.activeVisemes = [];
        }
        resolve();
      };
      source.start();
    });
  }

  private async playBrowserUtterance(text: string): Promise<void> {
    if (!("speechSynthesis" in window)) return;
    await new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => v.lang === "en-US" && /Aria|Jenny|Natural|Google US/i.test(v.name)) ||
        voices.find((v) => v.lang === "en-US");
      if (preferred) utterance.voice = preferred;

      this.activeBrowserSpeaking = true;
      this.browserStartPerfMs = performance.now();

      utterance.onend = () => {
        this.activeBrowserSpeaking = false;
        resolve();
      };
      utterance.onerror = () => {
        this.activeBrowserSpeaking = false;
        resolve();
      };
      window.speechSynthesis.speak(utterance);
    });
  }
}
