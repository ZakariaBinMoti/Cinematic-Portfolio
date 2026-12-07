// Native Node.js Kokoro-82M TTS runner (uses multi-core onnxruntime-node locally; skipped on Vercel serverless)

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

const globalForKokoro = globalThis as unknown as {
  __zakiKokoroInstance?: any;
  __zakiKokoroPromise?: Promise<any> | null;
};

export function isLocalKokoroSupported(): boolean {
  return typeof process !== "undefined" && !process.env.VERCEL;
}

export async function getLocalKokoro(): Promise<any> {
  if (!isLocalKokoroSupported()) {
    throw new Error("Local server Kokoro disabled in serverless environment");
  }
  if (globalForKokoro.__zakiKokoroInstance) {
    return globalForKokoro.__zakiKokoroInstance;
  }
  if (!globalForKokoro.__zakiKokoroPromise) {
    globalForKokoro.__zakiKokoroPromise = (async () => {
      // Dynamic runtime ESM import so Next.js Webpack doesn't bundle onnxruntime-node
      const dynamicImport = new Function("m", "return import(m)") as (m: string) => Promise<any>;
      const { KokoroTTS } = await dynamicImport("kokoro-js");
      const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: "q8",
        device: "cpu",
      });
      globalForKokoro.__zakiKokoroInstance = tts;
      return tts;
    })().catch((err) => {
      globalForKokoro.__zakiKokoroPromise = null;
      throw err;
    });
  }
  return globalForKokoro.__zakiKokoroPromise;
}

/**
 * Splits text into at most 2 smooth synthesis segments:
 * - Segment 1: First natural sentence (~30-140 chars) for fast first audio start
 * - Segment 2: Remaining sentences combined into a single generation pass (zero inter-sentence pauses)
 */
export function splitIntoSmoothSegments(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= 75) return [clean];

  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let first = sentences[0] || clean;
  let restList = sentences.slice(1);

  // If the opening sentence is long (> 60 chars), peel off its opening clause (>= 22 chars) for fast first audio
  if (first.length > 60) {
    const clauseMatch = first.match(/^(.{22,58}?[,;:])\s+(.+)$/);
    if (clauseMatch) {
      first = clauseMatch[1];
      restList = [clauseMatch[2], ...restList];
    }
  } else {
    while (restList.length > 0 && first.length < 28 && first.length + restList[0].length < 75) {
      first = `${first} ${restList[0]}`;
      restList = restList.slice(1);
    }
  }

  const rest = restList.join(" ").trim();
  if (!rest) return [first];

  // Keep segments under ~360 chars so Kokoro stays inside its 510-token cap with zero inter-sentence gaps
  if (rest.length <= 360) {
    return [first, rest];
  }

  const segments = [first];
  let buf = "";
  for (const s of restList) {
    if (!buf) buf = s;
    else if (buf.length + s.length + 1 <= 360) buf = `${buf} ${s}`;
    else {
      segments.push(buf);
      buf = s;
    }
  }
  if (buf) segments.push(buf);
  return segments;
}

export function float32ToPcm16Buffer(samples: Float32Array): Buffer {
  const buf = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), i * 2);
  }
  return buf;
}
