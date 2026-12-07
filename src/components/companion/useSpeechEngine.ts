"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { TtsEngineMode } from "./types";

function cleanTextForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/[^\s]+/g, "")
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
    .replace(/[*#_~`•\-+]/g, " ")
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
    .replace(/[\u2600-\u27BF]/g, "")
    .replace(/\n+/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitForNeuralTts(text: string): string[] {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) return [];
  if (cleaned.length <= 580) return [cleaned];

  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if (!current) current = s;
    else if (current.length + s.length + 1 <= 580) current = `${current} ${s}`;
    else {
      chunks.push(current);
      current = s;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [cleaned.slice(0, 580)];
}

function splitSentencesForSpeech(text: string): string[] {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) return [];

  const rawSentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buffer = "";

  for (const sentence of rawSentences) {
    if (!buffer) {
      buffer = sentence;
    } else if (buffer.length < 36 || buffer.length + sentence.length + 1 <= 190) {
      buffer = `${buffer} ${sentence}`;
    } else {
      chunks.push(buffer);
      buffer = sentence;
    }
  }
  if (buffer) chunks.push(buffer);

  const finalChunks: string[] = [];
  for (const chunk of chunks) {
    if (chunk.length <= 280) {
      finalChunks.push(chunk);
    } else {
      const subParts = chunk.split(/(?<=[,;:])\s+/);
      let sub = "";
      for (const part of subParts) {
        if (!sub) sub = part;
        else if (sub.length + part.length + 1 <= 240) sub = `${sub} ${part}`;
        else {
          finalChunks.push(sub);
          sub = part;
        }
      }
      if (sub) finalChunks.push(sub);
    }
  }

  return finalChunks;
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function encodeMonoWavFloat32(samples: Float32Array, sampleRate = 24000): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function encodeMonoWavInt16(pcmBytes: Uint8Array, sampleRate = 24000): Blob {
  const usableLen = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const buffer = new ArrayBuffer(44 + usableLen);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + usableLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, usableLen, true);

  new Uint8Array(buffer, 44).set(pcmBytes.subarray(0, usableLen));
  return new Blob([buffer], { type: "audio/wav" });
}

function encodeMonoWav16k(samples: Float32Array, sampleRate = 16000): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

async function prepareAudioForStt(
  rawBlob: Blob,
  ctx: AudioContext | null
): Promise<{ uploadBlob: Blob | null; isSilent: boolean }> {
  if (rawBlob.size < 400) {
    return { uploadBlob: null, isSilent: true };
  }

  try {
    const AudioCtx =
      ctx ||
      new (window.AudioContext || (window as any).webkitAudioContext)();
    const arrayBuffer = await rawBlob.arrayBuffer();
    const decoded = await AudioCtx.decodeAudioData(arrayBuffer.slice(0));

    if (decoded.duration < 0.2) {
      return { uploadBlob: null, isSilent: true };
    }

    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);

    const rendered = await offline.startRendering();
    const channelData = rendered.getChannelData(0);

    // Check RMS amplitude to avoid sending pure silence
    let sumSq = 0;
    for (let i = 0; i < channelData.length; i++) {
      sumSq += channelData[i] * channelData[i];
    }
    const rms = Math.sqrt(sumSq / channelData.length);
    if (rms < 0.0035) {
      return { uploadBlob: null, isSilent: true };
    }

    return { uploadBlob: encodeMonoWav16k(channelData, targetRate), isSilent: false };
  } catch {
    // Fallback to sending raw recorded blob if browser decodeAudioData fails
    return { uploadBlob: rawBlob, isSilent: false };
  }
}

interface UseSpeechEngineOptions {
  onLiveTurnComplete?: (transcript: string) => void;
  onDictationUpdate?: (transcript: string) => void;
  onDictationSubmit?: (transcript: string) => void;
}

export function useSpeechEngine({
  onLiveTurnComplete,
  onDictationUpdate,
  onDictationSubmit,
}: UseSpeechEngineOptions = {}) {
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  // Default to crisp Neural AI voice (3-model cascade + browser fallback)
  const [ttsMode, setTtsMode] = useState<TtsEngineMode>("neural");
  const [sttEngine, setSttEngine] = useState<"browser" | "cloud">("browser");
  const [speechSupported, setSpeechSupported] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isPreparingSpeech, setIsPreparingSpeech] = useState(false);
  const [kokoroProgress, setKokoroProgress] = useState<number | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [audioVolume, setAudioVolume] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [cachedVoices, setCachedVoices] = useState<SpeechSynthesisVoice[]>([]);

  // Core refs
  const voiceEnabledRef = useRef(voiceEnabled);
  const ttsModeRef = useRef(ttsMode);
  const isListeningRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isLiveModeRef = useRef(false);
  const speechRecBlockedRef = useRef(false);
  const neuralQuotaExhaustedRef = useRef(false);
  const serverKokoroUnavailableRef = useRef(false);

  // Callback refs
  const onLiveTurnCompleteRef = useRef(onLiveTurnComplete);
  const onDictationUpdateRef = useRef(onDictationUpdate);
  const onDictationSubmitRef = useRef(onDictationSubmit);
  useEffect(() => {
    onLiveTurnCompleteRef.current = onLiveTurnComplete;
  }, [onLiveTurnComplete]);
  useEffect(() => {
    onDictationUpdateRef.current = onDictationUpdate;
  }, [onDictationUpdate]);
  useEffect(() => {
    onDictationSubmitRef.current = onDictationSubmit;
  }, [onDictationSubmit]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);
  useEffect(() => {
    ttsModeRef.current = ttsMode;
    if (ttsMode === "neural") {
      neuralQuotaExhaustedRef.current = false;
    }
  }, [ttsMode]);

  // Speech recognition, MediaRecorder & audio refs
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const silenceWatchdogRef = useRef<NodeJS.Timeout | null>(null);
  const restartTimerRef = useRef<NodeJS.Timeout | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const connectedStreamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const lastUiVolumeUpdateRef = useRef(0);
  const audioVolumeRef = useRef(0);

  // Recorder VAD / session tracking refs
  const recStartTimeRef = useRef(0);
  const recHasSpokenRef = useRef(false);
  const recLastVoiceTimeRef = useRef(0);
  const recCancelActionRef = useRef<"none" | "discard" | "submit_now">("none");
  const recBaseInputRef = useRef("");
  const sttAbortRef = useRef<AbortController | null>(null);

  // Browser SpeechRecognition transcript tracking refs
  const accumulatedSpeechRef = useRef("");
  const lastRecognizedTextRef = useRef("");
  const lastSpeechTimeRef = useRef(0);
  const hasFinalSegmentRef = useRef(false);
  const isSubmittingSpeechRef = useRef(false);
  const manualStopRef = useRef(false);

  // TTS session & cache refs
  const speechSessionIdRef = useRef(0);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeStreamSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const ttsAbortControllerRef = useRef<AbortController | null>(null);
  const kokoroWorkerRef = useRef<Worker | null>(null);
  const activeKokoroTaskRef = useRef<{
    id: string;
    onChunk: (pcm: Float32Array, sampleRate: number) => void;
    onDone: () => void;
    onError: (err: Error) => void;
  } | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const inFlightTtsRef = useRef<Map<string, Promise<string>>>(new Map());

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hasSpeechRec =
      "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
    const hasRecorder = typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
    setSpeechSupported(Boolean(hasSpeechRec || hasRecorder));

    if (!hasSpeechRec && hasRecorder) {
      speechRecBlockedRef.current = true;
      setSttEngine("cloud");
    }

    if ("speechSynthesis" in window) {
      const loadVoices = () => {
        const list = window.speechSynthesis.getVoices();
        if (list?.length > 0) setCachedVoices(list);
      };
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
      return () => {
        if ("speechSynthesis" in window) {
          window.speechSynthesis.onvoiceschanged = null;
        }
      };
    }
  }, []);

  const getPreferredBrowserVoice = useCallback((): SpeechSynthesisVoice | null => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
    const list = cachedVoices.length > 0 ? cachedVoices : window.speechSynthesis.getVoices();
    if (!list?.length) return null;

    const englishVoices = list.filter((v) => v.lang.startsWith("en"));
    const pool = englishVoices.length > 0 ? englishVoices : list;
    const maleKeywords = [
      "male", "david", "mark", "george", "daniel", "guy", "james",
      "richard", "stefan", "oliver", "rishi", "paul", "tom", "alex", "fred",
    ];
    const femalePool = pool.filter(
      (v) => !maleKeywords.some((k) => v.name.toLowerCase().includes(k))
    );

    return (
      femalePool.find(
        (v) =>
          /natural|online/i.test(v.name) &&
          /(aria|ava|emma|jenny|sonia|libby|natasha|clara|michelle|ana)/i.test(v.name)
      ) ||
      femalePool.find((v) => v.name.includes("Google") && v.name.includes("UK English Female")) ||
      femalePool.find((v) => v.name === "Google US English") ||
      femalePool.find((v) => /natural|online/i.test(v.name)) ||
      femalePool.find((v) =>
        ["samantha", "victoria", "karen", "moira", "tessa", "serena"].some((n) =>
          v.name.toLowerCase().includes(n)
        )
      ) ||
      femalePool.find((v) => v.name.toLowerCase().includes("zira")) ||
      femalePool[0] ||
      pool[0] ||
      null
    );
  }, [cachedVoices]);

  const unlockAudio = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextClass();
      }
      if (audioContextRef.current.state === "suspended") {
        audioContextRef.current.resume().catch(() => {});
      }
    } catch {}
  }, []);

  const stopSpeaking = useCallback(() => {
    speechSessionIdRef.current += 1;

    if (ttsAbortControllerRef.current) {
      ttsAbortControllerRef.current.abort();
      ttsAbortControllerRef.current = null;
    }

    if (activeKokoroTaskRef.current) {
      const task = activeKokoroTaskRef.current;
      activeKokoroTaskRef.current = null;
      try {
        kokoroWorkerRef.current?.postMessage({ type: "cancel", id: task.id });
      } catch {}
      task.onDone();
    }

    if (activeStreamSourcesRef.current.length > 0) {
      for (const src of activeStreamSourcesRef.current) {
        try {
          src.onended = null;
          src.stop();
          src.disconnect();
        } catch {}
      }
      activeStreamSourcesRef.current = [];
    }

    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.onended = null;
        currentAudioRef.current.onerror = null;
        currentAudioRef.current.src = "";
      } catch {}
      currentAudioRef.current = null;
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }

    setIsPreparingSpeech(false);
    setIsSpeaking(false);
    isSpeakingRef.current = false;
    setSpeakingMessageId(null);
  }, []);

  const fetchNeuralAudioUrl = useCallback(
    async (chunk: string, signal?: AbortSignal): Promise<string> => {
      const cacheKey = `Aoede:${chunk}`;
      const cached = ttsCacheRef.current.get(cacheKey);
      if (cached) return cached;

      const existingFlight = inFlightTtsRef.current.get(cacheKey);
      if (existingFlight) return existingFlight;

      const flightPromise = (async () => {
        const res = await fetch("/api/ai/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({ text: chunk, voice: "Aoede" }),
        });

        if (res.status === 429 || res.status === 503) {
          neuralQuotaExhaustedRef.current = true;
          setTtsMode("browser");
          throw new Error(`TTS quota/unavailable (${res.status})`);
        }

        if (!res.ok) {
          throw new Error(`TTS HTTP ${res.status}`);
        }

        const blob = await res.blob();
        if (!blob || blob.size < 100) {
          throw new Error("Empty audio blob");
        }

        const blobUrl = URL.createObjectURL(blob);

        if (ttsCacheRef.current.size >= 40) {
          const oldestKey = ttsCacheRef.current.keys().next().value;
          if (oldestKey) {
            const oldestUrl = ttsCacheRef.current.get(oldestKey);
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            ttsCacheRef.current.delete(oldestKey);
          }
        }
        ttsCacheRef.current.set(cacheKey, blobUrl);
        return blobUrl;
      })();

      inFlightTtsRef.current.set(cacheKey, flightPromise);
      try {
        return await flightPromise;
      } finally {
        inFlightTtsRef.current.delete(cacheKey);
      }
    },
    []
  );

  const playAudioUrl = useCallback(
    (blobUrl: string, sessionId: number, onPlaybackStart?: () => void): Promise<void> => {
      return new Promise((resolve, reject) => {
        if (sessionId !== speechSessionIdRef.current) {
          resolve();
          return;
        }

        const audio = new Audio(blobUrl);
        currentAudioRef.current = audio;

        let settled = false;
        let safetyTimer: NodeJS.Timeout | null = null;

        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          if (safetyTimer) clearTimeout(safetyTimer);
          audio.onended = null;
          audio.onerror = null;
          audio.onplaying = null;
          if (currentAudioRef.current === audio) {
            currentAudioRef.current = null;
          }
          if (err) reject(err);
          else resolve();
        };

        audio.onplaying = () => {
          onPlaybackStart?.();
        };

        audio.onloadedmetadata = () => {
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            if (safetyTimer) clearTimeout(safetyTimer);
            safetyTimer = setTimeout(() => finish(), audio.duration * 1000 + 2500);
          }
        };

        safetyTimer = setTimeout(() => finish(), 20000);
        audio.onended = () => finish();
        audio.onerror = () => finish(new Error("Audio element playback error"));

        audio.play().catch((playErr) => {
          finish(playErr instanceof Error ? playErr : new Error("Audio play blocked"));
        });
      });
    },
    []
  );

  const playStreamedNeuralTts = useCallback(
    async (
      chunkText: string,
      sessionId: number,
      signal: AbortSignal,
      onPlaybackStart: () => void,
      preferLocal = false
    ): Promise<void> => {
      const cacheKey = `${preferLocal ? "kokoro-srv" : "Aoede"}:${chunkText}`;
      const cachedUrl = ttsCacheRef.current.get(cacheKey);
      if (cachedUrl) {
        await playAudioUrl(cachedUrl, sessionId, onPlaybackStart);
        return;
      }

      // Check persistent browser Cache API so greetings/repeated replies survive page reloads
      if (typeof window !== "undefined" && "caches" in window) {
        try {
          const cache = await window.caches.open("zaki-tts-cache-v1");
          const cacheReq = `https://zaki.local/tts?k=${encodeURIComponent(cacheKey)}`;
          const hit = await cache.match(cacheReq);
          if (hit) {
            const blob = await hit.blob();
            if (blob.size > 100) {
              const persistentUrl = URL.createObjectURL(blob);
              ttsCacheRef.current.set(cacheKey, persistentUrl);
              await playAudioUrl(persistentUrl, sessionId, onPlaybackStart);
              return;
            }
          }
        } catch {}
      }

      const res = await fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          text: chunkText,
          voice: "Aoede",
          stream: true,
          preferLocal,
        }),
      });

      if (res.status === 429 || res.status === 503) {
        if (preferLocal) {
          serverKokoroUnavailableRef.current = true;
        } else {
          neuralQuotaExhaustedRef.current = true;
          setTtsMode("kokoro");
        }
        throw new Error(`TTS quota/unavailable (${res.status})`);
      }

      if (!res.ok || !res.body) {
        throw new Error(`TTS Stream HTTP ${res.status}`);
      }

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("audio/wav")) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        ttsCacheRef.current.set(cacheKey, url);
        await playAudioUrl(url, sessionId, onPlaybackStart);
        return;
      }

      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) {
        throw new Error("Web Audio not supported");
      }
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextClass();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      if (ctx.state !== "running") {
        throw new Error("AudioContext blocked by autoplay policy");
      }

      const reader = res.body.getReader();
      let pending = new Uint8Array(0);
      const allPcmParts: Uint8Array[] = [];
      let totalPcmBytes = 0;
      let nextStartTime = ctx.currentTime + 0.03;
      let startedPlayback = false;
      let lastSource: AudioBufferSourceNode | null = null;

      const appendBytes = (a: Uint8Array, b: Uint8Array) => {
        const combined = new Uint8Array(a.length + b.length);
        combined.set(a, 0);
        combined.set(b, a.length);
        return combined;
      };

      const schedulePcm = (pcmBytes: Uint8Array) => {
        if (sessionId !== speechSessionIdRef.current) return;
        const usableLen = pcmBytes.length - (pcmBytes.length % 2);
        if (usableLen < 2) return;

        const sampleCount = usableLen / 2;
        const floatSamples = new Float32Array(sampleCount);
        const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, usableLen);
        for (let i = 0; i < sampleCount; i++) {
          floatSamples[i] = view.getInt16(i * 2, true) / 32768;
        }

        const audioBuf = ctx.createBuffer(1, sampleCount, 24000);
        audioBuf.copyToChannel(floatSamples, 0);

        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(ctx.destination);

        const startAt = Math.max(ctx.currentTime + 0.015, nextStartTime);
        src.start(startAt);
        nextStartTime = startAt + audioBuf.duration;

        activeStreamSourcesRef.current.push(src);
        lastSource = src;

        if (!startedPlayback) {
          startedPlayback = true;
          onPlaybackStart();
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (sessionId !== speechSessionIdRef.current) return;
          if (value && value.length > 0) {
            allPcmParts.push(value);
            totalPcmBytes += value.length;
            pending = appendBytes(pending, value);

            const minBatchBytes = startedPlayback ? 4800 : 7680; // ~160ms initial buffer, ~100ms ongoing
            if (pending.length >= minBatchBytes) {
              const flushLen = pending.length - (pending.length % 2);
              const toPlay = pending.subarray(0, flushLen);
              pending = pending.subarray(flushLen);
              schedulePcm(toPlay);
            }
          }
        }

        if (sessionId !== speechSessionIdRef.current) return;

        if (pending.length >= 2) {
          schedulePcm(pending);
        }

        if (!lastSource) {
          throw new Error("Empty PCM stream");
        }

        // Cache assembled WAV for instant 0ms replay
        if (totalPcmBytes >= 200) {
          const merged = new Uint8Array(totalPcmBytes);
          let offset = 0;
          for (const part of allPcmParts) {
            merged.set(part, offset);
            offset += part.length;
          }
          const wavBlob = encodeMonoWavInt16(merged, 24000);
          const blobUrl = URL.createObjectURL(wavBlob);
          if (ttsCacheRef.current.size >= 40) {
            const oldestKey = ttsCacheRef.current.keys().next().value;
            if (oldestKey) {
              const oldestUrl = ttsCacheRef.current.get(oldestKey);
              if (oldestUrl) URL.revokeObjectURL(oldestUrl);
              ttsCacheRef.current.delete(oldestKey);
            }
          }
          ttsCacheRef.current.set(cacheKey, blobUrl);

          if (typeof window !== "undefined" && "caches" in window) {
            window.caches
              .open("zaki-tts-cache-v1")
              .then((cache) =>
                cache.put(
                  `https://zaki.local/tts?k=${encodeURIComponent(cacheKey)}`,
                  new Response(wavBlob, { headers: { "Content-Type": "audio/wav" } })
                )
              )
              .catch(() => {});
          }
        }

        // Wait until the final audio buffer finishes playing
        await new Promise<void>((resolve) => {
          const remainingMs = Math.max(200, (nextStartTime - ctx.currentTime) * 1000 + 250);
          const timer = setTimeout(resolve, remainingMs + 1500);
          const finish = () => {
            clearTimeout(timer);
            resolve();
          };
          if (lastSource) {
            lastSource.onended = finish;
          } else {
            finish();
          }
        });
      } finally {
        reader.releaseLock();
      }
    },
    [playAudioUrl]
  );

  const ensureKokoroWorker = useCallback((): Worker => {
    if (kokoroWorkerRef.current) return kokoroWorkerRef.current;

    const worker = new Worker("/kokoro-worker.mjs", { type: "module" });
    worker.addEventListener("message", (event: MessageEvent) => {
      const data = event.data || {};
      if (data.type === "progress") {
        setKokoroProgress(data.progress < 100 ? data.progress : null);
      } else if (data.type === "ready") {
        setKokoroProgress(null);
      } else if (data.type === "chunk") {
        const task = activeKokoroTaskRef.current;
        if (task && task.id === data.id && data.pcm) {
          task.onChunk(data.pcm, data.sampleRate || 24000);
        }
      } else if (data.type === "done") {
        const task = activeKokoroTaskRef.current;
        if (task && task.id === data.id) {
          activeKokoroTaskRef.current = null;
          task.onDone();
        }
      } else if (data.type === "error") {
        const task = activeKokoroTaskRef.current;
        if (!data.id || (task && task.id === data.id)) {
          setKokoroProgress(null);
          activeKokoroTaskRef.current = null;
          task?.onError(new Error(data.error || "Kokoro worker error"));
        }
      }
    });

    worker.addEventListener("error", (err) => {
      setKokoroProgress(null);
      const task = activeKokoroTaskRef.current;
      activeKokoroTaskRef.current = null;
      task?.onError(new Error(err?.message || "Kokoro worker crashed"));
    });

    kokoroWorkerRef.current = worker;
    return worker;
  }, []);

  const speakWithKokoro = useCallback(
    async (
      rawText: string,
      sessionId: number,
      onPlaybackStart: () => void
    ): Promise<void> => {
      const cleanText = cleanTextForSpeech(rawText);
      if (!cleanText) return;

      const cacheKey = `kokoro:af_bella:${cleanText}`;
      const cachedUrl = ttsCacheRef.current.get(cacheKey);
      if (cachedUrl) {
        await playAudioUrl(cachedUrl, sessionId, onPlaybackStart);
        return;
      }

      if (typeof window !== "undefined" && "caches" in window) {
        try {
          const cache = await window.caches.open("zaki-tts-cache-v1");
          const hit = await cache.match(`https://zaki.local/tts?k=${encodeURIComponent(cacheKey)}`);
          if (hit) {
            const blob = await hit.blob();
            if (blob.size > 100) {
              const persistentUrl = URL.createObjectURL(blob);
              ttsCacheRef.current.set(cacheKey, persistentUrl);
              await playAudioUrl(persistentUrl, sessionId, onPlaybackStart);
              return;
            }
          }
        } catch {}
      }

      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) {
        throw new Error("Web Audio not supported");
      }
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextClass();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      if (ctx.state !== "running") {
        throw new Error("AudioContext blocked by autoplay policy");
      }

      const worker = ensureKokoroWorker();
      const taskId = `k-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const allChunks: Float32Array[] = [];
      let totalSamples = 0;
      let sampleRateUsed = 24000;
      let nextStartTime = ctx.currentTime + 0.03;
      let startedPlayback = false;
      let lastSource: AudioBufferSourceNode | null = null;

      await new Promise<void>((resolve, reject) => {
        if (sessionId !== speechSessionIdRef.current) {
          resolve();
          return;
        }

        activeKokoroTaskRef.current = {
          id: taskId,
          onChunk: (pcm, sr) => {
            if (sessionId !== speechSessionIdRef.current) return;
            sampleRateUsed = sr;
            allChunks.push(pcm);
            totalSamples += pcm.length;

            const audioBuf = ctx.createBuffer(1, pcm.length, sr);
            audioBuf.copyToChannel(new Float32Array(pcm), 0);

            const src = ctx.createBufferSource();
            src.buffer = audioBuf;
            src.connect(ctx.destination);

            const startAt = Math.max(ctx.currentTime + 0.015, nextStartTime);
            src.start(startAt);
            nextStartTime = startAt + audioBuf.duration;

            activeStreamSourcesRef.current.push(src);
            lastSource = src;

            if (!startedPlayback) {
              startedPlayback = true;
              onPlaybackStart();
            }
          },
          onDone: () => resolve(),
          onError: (err) => reject(err),
        };

        worker.postMessage({
          type: "speak",
          id: taskId,
          text: cleanText,
          voice: "af_bella",
        });
      });

      if (sessionId !== speechSessionIdRef.current) return;

      // Cache assembled WAV permanently in browser Cache API
      if (totalSamples > 0) {
        const merged = new Float32Array(totalSamples);
        let offset = 0;
        for (const chunk of allChunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        const wavBlob = encodeMonoWavFloat32(merged, sampleRateUsed);
        const blobUrl = URL.createObjectURL(wavBlob);
        if (ttsCacheRef.current.size >= 40) {
          const oldestKey = ttsCacheRef.current.keys().next().value;
          if (oldestKey) {
            const oldestUrl = ttsCacheRef.current.get(oldestKey);
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            ttsCacheRef.current.delete(oldestKey);
          }
        }
        ttsCacheRef.current.set(cacheKey, blobUrl);

        if (typeof window !== "undefined" && "caches" in window) {
          window.caches
            .open("zaki-tts-cache-v1")
            .then((cache) =>
              cache.put(
                `https://zaki.local/tts?k=${encodeURIComponent(cacheKey)}`,
                new Response(wavBlob, { headers: { "Content-Type": "audio/wav" } })
              )
            )
            .catch(() => {});
        }
      }

      if (lastSource) {
        const finalSrc: AudioBufferSourceNode = lastSource;
        await new Promise<void>((resolve) => {
          const remainingMs = Math.max(200, (nextStartTime - ctx.currentTime) * 1000 + 250);
          const timer = setTimeout(resolve, remainingMs + 1500);
          finalSrc.onended = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    },
    [ensureKokoroWorker, playAudioUrl]
  );

  const speakBrowserChunks = useCallback(
    async (
      chunks: string[],
      sessionId: number,
      onPlaybackStart?: () => void
    ): Promise<void> => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

      const selectedVoice = getPreferredBrowserVoice();
      let started = false;

      for (const chunk of chunks) {
        if (sessionId !== speechSessionIdRef.current) return;

        await new Promise<void>((resolve) => {
          try {
            const utterance = new SpeechSynthesisUtterance(chunk);
            if (selectedVoice) utterance.voice = selectedVoice;
            const isHighQualityVoice = selectedVoice
              ? /natural|online|google|samantha|aria|jenny|ava/i.test(selectedVoice.name)
              : false;
            utterance.rate = isHighQualityVoice ? 0.99 : 1.05;
            utterance.pitch = isHighQualityVoice ? 1.0 : 1.04;
            utterance.volume = 1.0;

            let done = false;
            const words = chunk.split(/\s+/).length;
            const timeoutMs = Math.max(4500, words * 750 + 2500);

            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              resolve();
            };

            const timer = setTimeout(finish, timeoutMs);
            utterance.onstart = () => {
              if (!started) {
                started = true;
                onPlaybackStart?.();
              }
            };
            utterance.onend = finish;
            utterance.onerror = finish;

            window.speechSynthesis.speak(utterance);
            if (window.speechSynthesis.paused) {
              window.speechSynthesis.resume();
            }
          } catch {
            resolve();
          }
        });
      }
    },
    [getPreferredBrowserVoice]
  );

  const speakText = useCallback(
    async (text: string, messageId?: string, onDone?: () => void) => {
      stopSpeaking();

      if (!voiceEnabledRef.current || typeof window === "undefined") {
        onDone?.();
        return;
      }

      const mode = ttsModeRef.current;
      const useCloudNeural = mode === "neural" && !neuralQuotaExhaustedRef.current;
      const useKokoro = mode === "kokoro" || (mode === "neural" && neuralQuotaExhaustedRef.current);

      const chunks = useCloudNeural
        ? splitForNeuralTts(text)
        : useKokoro
        ? [cleanTextForSpeech(text)].filter(Boolean)
        : splitSentencesForSpeech(text);
      if (chunks.length === 0) {
        onDone?.();
        return;
      }

      const sessionId = speechSessionIdRef.current;
      const controller = new AbortController();
      ttsAbortControllerRef.current = controller;

      setSpeakingMessageId(messageId || null);
      setIsPreparingSpeech(true);

      const handleAudioActuallyStarted = () => {
        if (sessionId !== speechSessionIdRef.current) return;
        setIsPreparingSpeech(false);
        setIsSpeaking(true);
        isSpeakingRef.current = true;
      };

      const runKokoroThenBrowserFallback = async (remainingText: string) => {
        const cleanRem = cleanTextForSpeech(remainingText);
        if (!cleanRem) return;

        // Prefer fast multi-core server Kokoro when running on localhost / Node VPS
        if (!serverKokoroUnavailableRef.current) {
          try {
            for (const segment of splitForNeuralTts(cleanRem)) {
              if (sessionId !== speechSessionIdRef.current) return;
              await playStreamedNeuralTts(
                segment,
                sessionId,
                controller.signal,
                handleAudioActuallyStarted,
                true
              );
            }
            return;
          } catch (srvErr: any) {
            if (sessionId !== speechSessionIdRef.current || controller.signal.aborted) {
              return;
            }
            console.warn("[Server Kokoro] Falling back to browser worker:", srvErr?.message);
          }
        }

        try {
          await speakWithKokoro(cleanRem, sessionId, handleAudioActuallyStarted);
        } catch (kokoroErr: any) {
          if (sessionId !== speechSessionIdRef.current || controller.signal.aborted) {
            return;
          }
          console.warn("[Kokoro TTS] Falling back to browser voice:", kokoroErr?.message);
          const fallbackSentences = splitSentencesForSpeech(cleanRem);
          await speakBrowserChunks(
            fallbackSentences,
            sessionId,
            handleAudioActuallyStarted
          );
        }
      };

      try {
        if (useCloudNeural) {
          for (let i = 0; i < chunks.length; i++) {
            if (sessionId !== speechSessionIdRef.current) return;

            try {
              await playStreamedNeuralTts(
                chunks[i],
                sessionId,
                controller.signal,
                handleAudioActuallyStarted
              );
            } catch (neuralErr: any) {
              if (sessionId !== speechSessionIdRef.current || controller.signal.aborted) {
                return;
              }
              console.warn("[Cloud TTS] Switching to Local HD Kokoro:", neuralErr?.message);
              await runKokoroThenBrowserFallback(chunks.slice(i).join(" "));
              break;
            }
          }
        } else if (useKokoro) {
          await runKokoroThenBrowserFallback(text);
        } else {
          await speakBrowserChunks(chunks, sessionId, handleAudioActuallyStarted);
        }
      } finally {
        if (sessionId === speechSessionIdRef.current) {
          setIsPreparingSpeech(false);
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          setSpeakingMessageId(null);
          ttsAbortControllerRef.current = null;
          onDone?.();
        }
      }
    },
    [stopSpeaking, playStreamedNeuralTts, speakWithKokoro, speakBrowserChunks]
  );

  // Only warm phrases if neural mode is explicitly active
  const warmPhrase = useCallback(
    (phrase: string) => {
      if (
        typeof window === "undefined" ||
        !voiceEnabledRef.current ||
        ttsModeRef.current !== "neural" ||
        neuralQuotaExhaustedRef.current
      ) {
        return;
      }
      const chunks = splitSentencesForSpeech(phrase);
      if (chunks[0]) {
        fetchNeuralAudioUrl(chunks[0]).catch(() => {});
      }
    },
    [fetchNeuralAudioUrl]
  );

  const startVolumeTracking = useCallback((stream: MediaStream) => {
    try {
      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;

      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextClass();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      if (connectedStreamRef.current !== stream) {
        if (sourceNodeRef.current) {
          try {
            sourceNodeRef.current.disconnect();
          } catch {}
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.55;
        source.connect(analyser);

        sourceNodeRef.current = source;
        analyserRef.current = analyser;
        connectedStreamRef.current = stream;
      }

      const analyser = analyserRef.current;
      if (!analyser) return;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const checkVolume = () => {
        if (!isListeningRef.current || !analyserRef.current) {
          audioVolumeRef.current = 0;
          setAudioVolume(0);
          return;
        }

        analyserRef.current.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        const average = sum / dataArray.length;
        const normalized = Math.min(100, Math.round((average / 115) * 100));
        audioVolumeRef.current = normalized;

        const now = performance.now();
        if (now - lastUiVolumeUpdateRef.current >= 65) {
          lastUiVolumeUpdateRef.current = now;
          setAudioVolume(normalized);
        }

        animFrameRef.current = requestAnimationFrame(checkVolume);
      };

      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = requestAnimationFrame(checkVolume);
    } catch (err) {
      console.warn("Audio volume tracking warning:", err);
    }
  }, []);

  const stopVolumeTracking = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    audioVolumeRef.current = 0;
    setAudioVolume(0);
  }, []);

  const requestMicStream = useCallback(async (): Promise<MediaStream | null> => {
    try {
      if (mediaStreamRef.current && mediaStreamRef.current.active) {
        return mediaStreamRef.current;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;
      setMicError(null);
      return stream;
    } catch (err: any) {
      const msg =
        err?.name === "NotAllowedError"
          ? "Microphone access denied. Please allow microphone permissions in your browser."
          : "Unable to access microphone. Check your audio input device.";
      setMicError(msg);
      return null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (silenceWatchdogRef.current) {
      clearInterval(silenceWatchdogRef.current);
      silenceWatchdogRef.current = null;
    }
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopListening = useCallback(() => {
    manualStopRef.current = true;
    recCancelActionRef.current = "discard";
    clearTimers();

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onstart = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    mediaRecorderRef.current = null;

    if (sttAbortRef.current) {
      sttAbortRef.current.abort();
      sttAbortRef.current = null;
    }

    stopVolumeTracking();
    setIsListening(false);
    isListeningRef.current = false;
    setIsTranscribing(false);
    lastSpeechTimeRef.current = 0;
    hasFinalSegmentRef.current = false;
  }, [clearTimers, stopVolumeTracking]);

  const clearTranscriptBuffers = useCallback(() => {
    accumulatedSpeechRef.current = "";
    lastRecognizedTextRef.current = "";
    lastSpeechTimeRef.current = 0;
    hasFinalSegmentRef.current = false;
    isSubmittingSpeechRef.current = false;
    setLiveTranscript("");
  }, []);

  const getCurrentTranscript = useCallback(() => {
    return accumulatedSpeechRef.current.trim();
  }, []);

  // Cloud MediaRecorder + Web Audio VAD fallback (works across Brave, Edge, Firefox, Safari, Chrome)
  const startCloudRecorder = useCallback(
    (stream: MediaStream, liveMode: boolean, baseInput: string) => {
      clearTimers();

      if (typeof MediaRecorder === "undefined") {
        setMicError("Audio recording is not supported in this browser.");
        stopListening();
        return;
      }

      setSttEngine("cloud");
      setMicError(null);
      recCancelActionRef.current = "none";
      recBaseInputRef.current = baseInput;
      audioChunksRef.current = [];
      recStartTimeRef.current = Date.now();
      recHasSpokenRef.current = false;
      recLastVoiceTimeRef.current = 0;

      const mimeType = pickRecorderMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const cancelAction = recCancelActionRef.current;
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        mediaRecorderRef.current = null;

        if (cancelAction === "discard") return;

        const rawBlob = new Blob(chunks, {
          type: recorder.mimeType || mimeType || "audio/webm",
        });

        stopVolumeTracking();
        setIsListening(false);
        isListeningRef.current = false;

        const { uploadBlob, isSilent } = await prepareAudioForStt(
          rawBlob,
          audioContextRef.current
        );

        if (isSilent || !uploadBlob) {
          if (liveMode && !manualStopRef.current && isLiveModeRef.current && cancelAction !== "submit_now") {
            restartTimerRef.current = setTimeout(() => {
              if (!manualStopRef.current && isLiveModeRef.current && !isSpeakingRef.current) {
                startCloudRecorder(stream, true, "");
              }
            }, 220);
          }
          return;
        }

        setIsTranscribing(true);
        const controller = new AbortController();
        sttAbortRef.current = controller;

        try {
          const formData = new FormData();
          formData.append("audio", uploadBlob, "speech.wav");

          const sttRes = await fetch("/api/ai/stt", {
            method: "POST",
            signal: controller.signal,
            body: formData,
          });

          if (!sttRes.ok) {
            throw new Error(`STT HTTP ${sttRes.status}`);
          }

          const data = await sttRes.json();
          const transcript = (data?.transcript || "").trim();

          if (!transcript) {
            if (liveMode && !manualStopRef.current && isLiveModeRef.current) {
              restartTimerRef.current = setTimeout(() => {
                if (!manualStopRef.current && isLiveModeRef.current && !isSpeakingRef.current) {
                  startCloudRecorder(stream, true, "");
                }
              }, 220);
            }
            return;
          }

          accumulatedSpeechRef.current = transcript;
          setLiveTranscript(transcript);

          if (liveMode) {
            onLiveTurnCompleteRef.current?.(transcript);
          } else {
            const combined = recBaseInputRef.current
              ? `${recBaseInputRef.current.trim()} ${transcript}`
              : transcript;
            if (cancelAction === "submit_now") {
              onDictationSubmitRef.current?.(combined);
            } else {
              onDictationUpdateRef.current?.(combined);
            }
          }
        } catch (err: any) {
          if (err?.name !== "AbortError") {
            console.warn("[Cloud STT] Failed:", err?.message);
            setMicError("Could not transcribe speech right now. Please try again or type below.");
          }
        } finally {
          setIsTranscribing(false);
          sttAbortRef.current = null;
        }
      };

      recorder.start(250);
      setIsListening(true);
      isListeningRef.current = true;
      startVolumeTracking(stream);

      if (liveMode) {
        silenceWatchdogRef.current = setInterval(() => {
          if (
            !isListeningRef.current ||
            !mediaRecorderRef.current ||
            mediaRecorderRef.current.state !== "recording"
          ) {
            return;
          }

          const now = Date.now();
          const vol = audioVolumeRef.current;

          if (vol >= 13) {
            recHasSpokenRef.current = true;
            recLastVoiceTimeRef.current = now;
          } else if (recHasSpokenRef.current && vol >= 9) {
            recLastVoiceTimeRef.current = now;
          }

          const elapsedTotal = now - recStartTimeRef.current;
          const silenceDuration = recLastVoiceTimeRef.current
            ? now - recLastVoiceTimeRef.current
            : 0;

          if (
            (recHasSpokenRef.current && elapsedTotal >= 550 && silenceDuration >= 950) ||
            elapsedTotal >= 20000
          ) {
            clearTimers();
            try {
              mediaRecorderRef.current.stop();
            } catch {}
          }
        }, 100);
      }
    },
    [clearTimers, startVolumeTracking, stopListening, stopVolumeTracking]
  );

  // Stop & transcribe immediately (for "Send Now" or stopping cloud dictation/orb tap)
  const finishListeningAndSubmit = useCallback(
    (submitAfter = true) => {
      manualStopRef.current = true;
      clearTimers();

      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        recCancelActionRef.current = submitAfter ? "submit_now" : "none";
        try {
          mediaRecorderRef.current.stop();
        } catch {}
        return;
      }

      const text = accumulatedSpeechRef.current.trim();
      stopListening();
      if (text && submitAfter) {
        if (isLiveModeRef.current) {
          onLiveTurnCompleteRef.current?.(text);
        } else {
          onDictationSubmitRef.current?.(text);
        }
      }
    },
    [clearTimers, stopListening]
  );

  const startListening = useCallback(
    async (liveMode: boolean, baseInput = "") => {
      if (typeof window === "undefined") return;
      if (isSpeakingRef.current) stopSpeaking();

      isLiveModeRef.current = liveMode;
      manualStopRef.current = false;
      setMicError(null);
      clearTimers();

      const stream = await requestMicStream();
      if (!stream) return;

      clearTranscriptBuffers();

      const SpeechRecognition =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;

      // If SpeechRecognition was blocked (e.g. Brave/network error) or unsupported, go straight to Cloud Recorder
      if (speechRecBlockedRef.current || !SpeechRecognition) {
        startCloudRecorder(stream, liveMode, baseInput);
        return;
      }

      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onresult = null;
          recognitionRef.current.stop();
        } catch {}
        recognitionRef.current = null;
      }

      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      recognition.maxAlternatives = 1;

      setSttEngine("browser");

      recognition.onstart = () => {
        setIsListening(true);
        isListeningRef.current = true;
        startVolumeTracking(stream);
      };

      if (liveMode) {
        silenceWatchdogRef.current = setInterval(() => {
          if (
            !isListeningRef.current ||
            isSpeakingRef.current ||
            isSubmittingSpeechRef.current ||
            lastSpeechTimeRef.current === 0
          ) {
            return;
          }

          const currentText = accumulatedSpeechRef.current.trim();
          if (currentText.length < 2) return;

          if (audioVolumeRef.current > 22) {
            lastSpeechTimeRef.current = Date.now();
            return;
          }

          const wordCount = currentText.split(/\s+/).length;
          const endsWithPunctuation = /[.!?]$/.test(currentText);
          const thresholdMs =
            hasFinalSegmentRef.current && (endsWithPunctuation || wordCount >= 3)
              ? 1150
              : 1650;

          if (Date.now() - lastSpeechTimeRef.current >= thresholdMs) {
            isSubmittingSpeechRef.current = true;
            stopListening();
            onLiveTurnCompleteRef.current?.(currentText);
          }
        }, 120);
      }

      recognition.onresult = (event: any) => {
        let finalPart = "";
        let interimPart = "";

        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript || "";
          if (result.isFinal) {
            finalPart += `${text} `;
          } else {
            interimPart += text;
          }
        }

        const activeSpeech = `${finalPart}${interimPart}`.replace(/\s+/g, " ").trim();
        hasFinalSegmentRef.current = Boolean(finalPart.trim()) && !interimPart.trim();

        if (activeSpeech) {
          if (activeSpeech !== lastRecognizedTextRef.current) {
            lastRecognizedTextRef.current = activeSpeech;
            lastSpeechTimeRef.current = Date.now();
          }

          accumulatedSpeechRef.current = activeSpeech;
          setLiveTranscript(activeSpeech);

          if (!liveMode) {
            const combined = baseInput ? `${baseInput.trim()} ${activeSpeech}` : activeSpeech;
            onDictationUpdateRef.current?.(combined);
          }
        }
      };

      recognition.onerror = (event: any) => {
        if (event.error === "no-speech" || event.error === "aborted") return;
        if (event.error === "not-allowed") {
          setMicError("Microphone permission denied. Enable mic access to talk with Zaki.");
          stopListening();
          return;
        }
        // Seamless fallback to Cloud MediaRecorder + Gemini STT when browser speech API fails
        if (event.error === "network" || event.error === "service-not-allowed") {
          speechRecBlockedRef.current = true;
          clearTimers();
          try {
            recognition.onend = null;
            recognition.onerror = null;
            recognition.onresult = null;
            recognition.stop();
          } catch {}
          recognitionRef.current = null;
          startCloudRecorder(stream, liveMode, baseInput);
          return;
        }
        console.warn("Speech recognition warning:", event.error);
      };

      recognition.onend = () => {
        if (manualStopRef.current || speechRecBlockedRef.current) return;

        const pendingSpeech = accumulatedSpeechRef.current.trim();
        if (
          liveMode &&
          pendingSpeech.length >= 2 &&
          !isSubmittingSpeechRef.current &&
          (hasFinalSegmentRef.current || Date.now() - lastSpeechTimeRef.current >= 500)
        ) {
          isSubmittingSpeechRef.current = true;
          stopListening();
          onLiveTurnCompleteRef.current?.(pendingSpeech);
          return;
        }

        if (liveMode && !isSpeakingRef.current && !isSubmittingSpeechRef.current) {
          restartTimerRef.current = setTimeout(() => {
            if (!manualStopRef.current && isLiveModeRef.current && !isSpeakingRef.current) {
              startListening(true, "");
            }
          }, 220);
        } else {
          stopListening();
        }
      };

      try {
        recognition.start();
        recognitionRef.current = recognition;
      } catch {
        speechRecBlockedRef.current = true;
        startCloudRecorder(stream, liveMode, baseInput);
      }
    },
    [
      clearTimers,
      clearTranscriptBuffers,
      requestMicStream,
      startCloudRecorder,
      startVolumeTracking,
      stopListening,
      stopSpeaking,
    ]
  );

  useEffect(() => {
    const cache = ttsCacheRef.current;
    return () => {
      stopSpeaking();
      stopListening();
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioContextRef.current) {
        try {
          audioContextRef.current.close();
        } catch {}
      }
      if (kokoroWorkerRef.current) {
        try {
          kokoroWorkerRef.current.terminate();
        } catch {}
        kokoroWorkerRef.current = null;
      }
      cache.forEach((url) => URL.revokeObjectURL(url));
      cache.clear();
    };
  }, [stopListening, stopSpeaking]);

  return useMemo(
    () => ({
      voiceEnabled,
      setVoiceEnabled,
      ttsMode,
      setTtsMode,
      sttEngine,
      speechSupported,
      isListening,
      isTranscribing,
      isPreparingSpeech,
      kokoroProgress,
      isSpeaking,
      speakingMessageId,
      liveTranscript,
      audioVolume,
      micError,
      setMicError,
      unlockAudio,
      speakText,
      stopSpeaking,
      warmPhrase,
      startListening,
      stopListening,
      finishListeningAndSubmit,
      requestMicStream,
      clearTranscriptBuffers,
      getCurrentTranscript,
    }),
    [
      voiceEnabled,
      ttsMode,
      sttEngine,
      speechSupported,
      isListening,
      isTranscribing,
      isPreparingSpeech,
      kokoroProgress,
      isSpeaking,
      speakingMessageId,
      liveTranscript,
      audioVolume,
      micError,
      unlockAudio,
      speakText,
      stopSpeaking,
      warmPhrase,
      startListening,
      stopListening,
      finishListeningAndSubmit,
      requestMicStream,
      clearTranscriptBuffers,
      getCurrentTranscript,
    ]
  );
}
