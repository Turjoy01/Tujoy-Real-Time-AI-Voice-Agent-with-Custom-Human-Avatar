import { useCallback, useEffect, useRef, useState } from "react";
import type { SpeechMode } from "../types";
import { arrayBufferToBase64, encodeWav16kMono } from "../utils/wavEncoder";

interface UseVoiceCaptureOptions {
  mode: SpeechMode;
  browserLang: "en-US" | "bn-BD";
  isAgentSpeaking: boolean;
  onSpeechStart: () => void;
  onAudioReady: (wavBase64: string) => void;
  onBrowserTranscript: (text: string) => void;
  onError: (message: string) => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [alt: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const MIN_START_THRESHOLD = 0.014;
const MIN_CONTINUE_THRESHOLD = 0.01;
const BARGE_IN_THRESHOLD = 0.038;
const SILENCE_END_MS = 650; // Snappy ChatGPT-style turn end
const MIN_SPEECH_MS = 220;
const MAX_UTTERANCE_MS = 16000;

export function useVoiceCapture({
  mode,
  browserLang,
  isAgentSpeaking,
  onSpeechStart,
  onAudioReady,
  onBrowserTranscript,
  onError,
}: UseVoiceCaptureOptions) {
  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [interimText, setInterimText] = useState("");

  const isAgentSpeakingRef = useRef(isAgentSpeaking);
  isAgentSpeakingRef.current = isAgentSpeaking;

  const callbacksRef = useRef({
    onSpeechStart,
    onAudioReady,
    onBrowserTranscript,
    onError,
  });
  callbacksRef.current = {
    onSpeechStart,
    onAudioReady,
    onBrowserTranscript,
    onError,
  };

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const commitNowRef = useRef<(() => void) | null>(null);

  const stopMic = useCallback(() => {
    activeRef.current = false;
    commitNowRef.current = null;
    setMicActive(false);
    setMicLevel(0);
    setIsUserSpeaking(false);
    setInterimText("");

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startAiVad = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          // Disable AGC so browser doesn't boost room noise during silence
          autoGainControl: false,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }
      audioCtxRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);

      // Voice-bandpass filter (300Hz-3000Hz) for clean human-speech VAD
      const bandpass = audioCtx.createBiquadFilter();
      bandpass.type = "bandpass";
      bandpass.frequency.value = 1100;
      bandpass.Q.value = 0.7;

      const vadAnalyser = audioCtx.createAnalyser();
      vadAnalyser.fftSize = 512;
      const vadData = new Float32Array(vadAnalyser.fftSize);

      source.connect(bandpass);
      bandpass.connect(vadAnalyser);

      const processor = audioCtx.createScriptProcessor(2048, 1, 1);
      processorRef.current = processor;

      let speaking = false;
      let speechStartTime = 0;
      let lastVoiceTime = 0;
      let consecutiveVoiceFrames = 0;
      let lastUiUpdate = 0;
      let calibrationFrames = 0;
      let noiseFloor = 0.004;
      let speechPeak = 0;
      let pcmChunks: Float32Array[] = [];
      let preRoll: Float32Array[] = [];

      const flushUtterance = (now: number) => {
        const duration = now - speechStartTime;
        const recorded = pcmChunks;
        speaking = false;
        speechPeak = 0;
        consecutiveVoiceFrames = 0;
        pcmChunks = [];
        setIsUserSpeaking(false);

        if (duration >= MIN_SPEECH_MS && recorded.length > 0) {
          const wav = encodeWav16kMono(recorded, audioCtx.sampleRate);
          callbacksRef.current.onAudioReady(arrayBufferToBase64(wav));
        }
      };

      commitNowRef.current = () => {
        if (speaking) {
          flushUtterance(performance.now());
        }
      };

      processor.onaudioprocess = (event) => {
        if (!activeRef.current) return;
        const rawInput = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(rawInput);

        // Measure RMS strictly in the human voice frequency band
        vadAnalyser.getFloatTimeDomainData(vadData);
        let sumSq = 0;
        for (let i = 0; i < vadData.length; i++) sumSq += vadData[i] * vadData[i];
        const vadRms = Math.sqrt(sumSq / vadData.length);

        const now = performance.now();
        if (now - lastUiUpdate > 60) {
          lastUiUpdate = now;
          setMicLevel(Math.min(1, vadRms * 18));
        }

        // Fast initial ambient calibration (~350ms)
        if (calibrationFrames < 8) {
          calibrationFrames++;
          noiseFloor = calibrationFrames === 1 ? vadRms : noiseFloor * 0.7 + vadRms * 0.3;
          preRoll.push(copy);
          if (preRoll.length > 8) preRoll.shift();
          return;
        }

        const startThreshold = isAgentSpeakingRef.current
          ? Math.max(BARGE_IN_THRESHOLD, noiseFloor * 3.5)
          : Math.max(MIN_START_THRESHOLD, Math.min(0.032, noiseFloor * 2.6));

        if (!speaking) {
          if (vadRms >= startThreshold) {
            consecutiveVoiceFrames++;
            preRoll.push(copy);
            if (preRoll.length > 10) preRoll.shift();

            // Require 2 consecutive voiced frames (~85ms) to ignore clicks/pops
            if (consecutiveVoiceFrames >= 2) {
              speaking = true;
              speechStartTime = now;
              lastVoiceTime = now;
              speechPeak = vadRms;
              pcmChunks = [...preRoll];
              setIsUserSpeaking(true);
              callbacksRef.current.onSpeechStart();
            }
          } else {
            consecutiveVoiceFrames = 0;
            // Track room noise floor smoothly during silence
            noiseFloor = noiseFloor * 0.94 + vadRms * 0.06;
            preRoll.push(copy);
            if (preRoll.length > 8) preRoll.shift();
          }
        } else {
          pcmChunks.push(copy);

          // Decay peak slowly so stopping speech is detected immediately relative to speaking volume
          speechPeak = Math.max(vadRms, speechPeak * 0.985);
          const continueThreshold = Math.max(
            MIN_CONTINUE_THRESHOLD,
            noiseFloor * 1.9,
            speechPeak * 0.28
          );

          if (vadRms >= continueThreshold) {
            lastVoiceTime = now;
          }

          const silenceElapsed = now - lastVoiceTime;
          const totalElapsed = now - speechStartTime;

          if (silenceElapsed >= SILENCE_END_MS || totalElapsed >= MAX_UTTERANCE_MS) {
            flushUtterance(now);
          }
        }
      };

      const muteGain = audioCtx.createGain();
      muteGain.gain.value = 0;
      source.connect(processor);
      processor.connect(muteGain);
      muteGain.connect(audioCtx.destination);

      activeRef.current = true;
      setMicActive(true);
    } catch (err) {
      stopMic();
      const msg =
        err instanceof Error ? err.message : "Microphone permission denied or unavailable.";
      callbacksRef.current.onError(`Microphone error: ${msg}`);
    }
  }, [stopMic]);

  const startBrowserSpeech = useCallback(() => {
    const Ctor =
      (
        window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionLike;
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).webkitSpeechRecognition;

    if (!Ctor) {
      callbacksRef.current.onError(
        "Browser Speech Recognition is not supported in this browser. Switch to AI VAD mode."
      );
      return;
    }

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = browserLang;

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript ?? "";
        if (res.isFinal) {
          const clean = text.trim();
          if (clean) {
            setInterimText("");
            setIsUserSpeaking(false);
            callbacksRef.current.onSpeechStart();
            callbacksRef.current.onBrowserTranscript(clean);
          }
        } else {
          interim += text;
        }
      }
      if (interim) {
        setIsUserSpeaking(true);
        callbacksRef.current.onSpeechStart();
        setInterimText(interim.trim());
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      callbacksRef.current.onError(`Browser speech error: ${event.error}`);
    };

    recognition.onend = () => {
      if (activeRef.current) {
        try {
          recognition.start();
        } catch {
          // ignore restart race
        }
      }
    };

    recognitionRef.current = recognition;
    activeRef.current = true;
    setMicActive(true);
    recognition.start();
  }, [browserLang]);

  const toggleMic = useCallback(() => {
    if (activeRef.current) {
      stopMic();
      return;
    }
    if (mode === "browser") {
      startBrowserSpeech();
    } else {
      void startAiVad();
    }
  }, [mode, startAiVad, startBrowserSpeech, stopMic]);

  const commitSpeechNow = useCallback(() => {
    commitNowRef.current?.();
  }, []);

  const prevConfigRef = useRef({ mode, browserLang });

  useEffect(() => {
    const prev = prevConfigRef.current;
    if (prev.mode === mode && prev.browserLang === browserLang) return;
    prevConfigRef.current = { mode, browserLang };
    if (!activeRef.current) return;
    stopMic();
    if (mode === "browser") {
      startBrowserSpeech();
    } else {
      void startAiVad();
    }
  }, [mode, browserLang, startAiVad, startBrowserSpeech, stopMic]);

  useEffect(() => stopMic, [stopMic]);

  return {
    micActive,
    micLevel,
    isUserSpeaking,
    interimText,
    toggleMic,
    commitSpeechNow,
    stopMic,
  };
}
