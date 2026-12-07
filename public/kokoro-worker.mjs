import { KokoroTTS } from "/vendor/kokoro.web.js";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

let ttsPromise = null;
let loadedTts = null;
const cancelledIds = new Set();

function postMsg(msg, transfer) {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, transfer);
  } else {
    self.postMessage(msg);
  }
}

function splitIntoSmoothSegments(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= 75) return [clean];

  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let first = sentences[0] || clean;
  let restList = sentences.slice(1);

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
  if (rest.length <= 360) return [first, rest];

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

async function ensureKokoroLoaded() {
  if (loadedTts) return loadedTts;
  if (!ttsPromise) {
    ttsPromise = (async () => {
      let lastReportedPct = -1;

      const instance = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: "q8",
        device: "wasm",
        progress_callback: (info) => {
          if (info?.status === "progress" && typeof info.progress === "number") {
            const file = String(info.file || "");
            if (file.endsWith(".onnx") || !file) {
              const pct = Math.max(0, Math.min(99, Math.round(info.progress)));
              if (pct !== lastReportedPct) {
                lastReportedPct = pct;
                postMsg({ type: "progress", progress: pct });
              }
            }
          }
        },
      });

      loadedTts = instance;
      postMsg({ type: "progress", progress: 100 });
      postMsg({ type: "ready" });
      return instance;
    })().catch((err) => {
      ttsPromise = null;
      throw err;
    });
  }
  return ttsPromise;
}

self.addEventListener("message", async (event) => {
  const data = event.data || {};

  if (data.type === "init") {
    try {
      await ensureKokoroLoaded();
    } catch (err) {
      postMsg({
        type: "error",
        id: data.id,
        error: err?.message || "Failed to initialize local HD voice",
      });
    }
    return;
  }

  if (data.type === "cancel") {
    if (data.id) cancelledIds.add(data.id);
    return;
  }

  if (data.type === "speak") {
    const { id, text, voice = "af_bella" } = data;
    if (!id || !text) return;

    try {
      const tts = await ensureKokoroLoaded();
      if (cancelledIds.has(id)) {
        cancelledIds.delete(id);
        return;
      }

      const segments = splitIntoSmoothSegments(text);
      for (const segment of segments) {
        if (cancelledIds.has(id)) {
          cancelledIds.delete(id);
          return;
        }
        const rawAudio = await tts.generate(segment, { voice, speed: 1.05 });
        const rawPcm = rawAudio?.audio;
        const sampleRate = rawAudio?.sampling_rate || 24000;
        if (rawPcm && rawPcm.length > 0) {
          const pcmCopy = new Float32Array(rawPcm);
          postMsg({ type: "chunk", id, pcm: pcmCopy, sampleRate }, [pcmCopy.buffer]);
        }
      }

      if (!cancelledIds.has(id)) {
        postMsg({ type: "done", id });
      }
      cancelledIds.delete(id);
    } catch (err) {
      cancelledIds.delete(id);
      postMsg({
        type: "error",
        id,
        error: err?.message || "Local HD speech synthesis error",
      });
    }
  }
});
