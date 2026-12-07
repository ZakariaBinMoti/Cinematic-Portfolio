import { NextRequest, NextResponse } from "next/server";
import {
  float32ToPcm16Buffer,
  getLocalKokoro,
  isLocalKokoroSupported,
  splitIntoSmoothSegments,
} from "@/lib/local-kokoro";

const ALLOWED_VOICES = new Set(["Aoede", "Kore", "Zephyr", "Puck", "Charon", "Fenrir"]);

// Prioritize low-TTFB streaming PCM TTS first, with automatic cascade
const TTS_MODELS = [
  "gemini-3.1-flash-tts-preview",
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
];

// In-memory cooldown map so 429-exhausted models are skipped in 0ms
const modelCooldownUntil = new Map<string, number>();

function isModelOnCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model) || 0;
  return Date.now() < until;
}

function markModelCooldown(model: string, retryText?: string) {
  let cooldownMs = 10 * 60 * 1000; // Default 10 minutes
  const match = retryText?.match(/"retryDelay"\s*:\s*"(\d+)s"/);
  if (match?.[1]) {
    cooldownMs = Math.min(60 * 60 * 1000, Math.max(60 * 1000, Number(match[1]) * 1000));
  }
  modelCooldownUntil.set(model, Date.now() + cooldownMs);
}

function sanitizeForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/[^\s]+/g, "")
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
    .replace(/[*#_~`•]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function wrapPcmAsWav(pcmBytes: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  const dataSize = pcmBytes.byteLength;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBytes]);
}

function stripWavHeaderIfPresent(buf: Buffer): Buffer {
  if (buf.length > 44 && buf.subarray(0, 4).toString("ascii") === "RIFF") {
    return buf.subarray(44);
  }
  return buf;
}

export async function POST(req: NextRequest) {
  try {
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey && !isLocalKokoroSupported()) {
      return NextResponse.json(
        { error: "Neural TTS unavailable: missing API key" },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawText = typeof body?.text === "string" ? body.text : "";
    const text = sanitizeForSpeech(rawText);

    if (!text) {
      return NextResponse.json({ error: "Text is required" }, { status: 400 });
    }

    const requestedVoice = typeof body?.voice === "string" ? body.voice : "Aoede";
    const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : "Aoede";
    const wantsStream = Boolean(body?.stream);
    const preferLocal = Boolean(body?.preferLocal);

    const activeModels =
      !preferLocal && geminiKey
        ? TTS_MODELS.filter((m) => !isModelOnCooldown(m))
        : [];
    let sawQuotaError = !preferLocal && (!geminiKey || activeModels.length === 0);

    // === STREAMING PCM MODE (Fast ~1.3s time-to-first-audio) ===
    if (wantsStream) {
      for (const model of activeModels) {
        const connectAbort = new AbortController();
        const connectTimer = setTimeout(() => connectAbort.abort(), 9000);
        try {
          const geminiRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${geminiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: connectAbort.signal,
              body: JSON.stringify({
                contents: [{ parts: [{ text }] }],
                generationConfig: {
                  responseModalities: ["AUDIO"],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName },
                    },
                  },
                },
              }),
            }
          );
          clearTimeout(connectTimer);

          if (!geminiRes.ok || !geminiRes.body) {
            const errBody = await geminiRes.text().catch(() => "");
            console.warn(`[AI TTS Stream] ${model} returned ${geminiRes.status}:`, errBody.slice(0, 180));
            if (geminiRes.status === 429) {
              sawQuotaError = true;
              markModelCooldown(model, errBody);
            }
            continue;
          }

          const upstreamBody = geminiRes.body;
          const pcmStream = new ReadableStream<Uint8Array>({
            async start(controller) {
              const reader = upstreamBody.getReader();
              const decoder = new TextDecoder();
              let sseBuffer = "";
              let isFirstAudioChunk = true;

              const processBlock = (block: string) => {
                const dataLines = block
                  .split("\n")
                  .filter((l) => l.startsWith("data:"))
                  .map((l) => l.slice(5).trim());
                if (dataLines.length === 0) return;

                const jsonStr = dataLines.join("\n");
                if (!jsonStr || jsonStr === "[DONE]") return;

                try {
                  const parsed = JSON.parse(jsonStr);
                  const parts = parsed?.candidates?.[0]?.content?.parts;
                  if (Array.isArray(parts)) {
                    for (const part of parts) {
                      const b64 = part?.inlineData?.data;
                      if (b64) {
                        const rawBuf = Buffer.from(b64, "base64");
                        const chunkBuf = isFirstAudioChunk
                          ? stripWavHeaderIfPresent(rawBuf)
                          : rawBuf;
                        isFirstAudioChunk = false;
                        if (chunkBuf.length > 0) {
                          controller.enqueue(new Uint8Array(chunkBuf));
                        }
                      }
                    }
                  }
                } catch {
                  // Ignore malformed SSE chunk
                }
              };

              try {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  sseBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
                  const blocks = sseBuffer.split("\n\n");
                  sseBuffer = blocks.pop() || "";
                  for (const block of blocks) {
                    processBlock(block);
                  }
                }
                if (sseBuffer.trim()) {
                  processBlock(sseBuffer);
                }
              } catch (err) {
                console.warn("[AI TTS Stream] Interrupted:", err);
              } finally {
                controller.close();
              }
            },
          });

          return new Response(pcmStream, {
            status: 200,
            headers: {
              "Content-Type": "application/octet-stream",
              "X-Audio-Format": "pcm_s16le",
              "X-Audio-Sample-Rate": "24000",
              "Cache-Control": "no-store",
            },
          });
        } catch (err: any) {
          clearTimeout(connectTimer);
          console.warn(`[AI TTS Stream] ${model} failed:`, err?.message || err);
        }
      }

      // Fall back to fast multi-core native Kokoro on local/Node server when Gemini TTS quota is reached
      if (isLocalKokoroSupported()) {
        try {
          const tts = await getLocalKokoro();
          const segments = splitIntoSmoothSegments(text);

          const localStream = new ReadableStream<Uint8Array>({
            async start(controller) {
              try {
                for (const segment of segments) {
                  const rawAudio = await tts.generate(segment, {
                    voice: "af_bella",
                    speed: 1.05,
                  });
                  if (rawAudio?.audio?.length) {
                    const pcmBuf = float32ToPcm16Buffer(rawAudio.audio);
                    controller.enqueue(new Uint8Array(pcmBuf));
                  }
                }
              } catch (err) {
                console.warn("[Local Kokoro Stream] Error:", err);
              } finally {
                controller.close();
              }
            },
          });

          return new Response(localStream, {
            status: 200,
            headers: {
              "Content-Type": "application/octet-stream",
              "X-Audio-Format": "pcm_s16le",
              "X-Audio-Sample-Rate": "24000",
              "X-TTS-Provider": "local-kokoro",
              "Cache-Control": "no-store",
            },
          });
        } catch (localErr: any) {
          console.warn("[Local Kokoro] Unavailable:", localErr?.message);
        }
      }

      return NextResponse.json(
        {
          error: preferLocal
            ? "Server local TTS unavailable in this environment"
            : sawQuotaError
            ? "Neural TTS quota temporarily reached across all models."
            : "Neural TTS stream unavailable",
        },
        { status: preferLocal ? 503 : sawQuotaError ? 429 : 502 }
      );
    }

    // === NON-STREAMING WAV MODE ===
    for (const model of activeModels) {
      try {
        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(9000),
            body: JSON.stringify({
              contents: [{ parts: [{ text }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
              },
            }),
          }
        );

        if (!geminiRes.ok) {
          const errBody = await geminiRes.text().catch(() => "");
          console.warn(`[AI TTS] ${model} returned ${geminiRes.status}:`, errBody.slice(0, 180));
          if (geminiRes.status === 429) {
            sawQuotaError = true;
            markModelCooldown(model, errBody);
          }
          continue;
        }

        const data = await geminiRes.json();
        const inlineData = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inlineData?.data) continue;

        let audioBuffer: Buffer = Buffer.from(inlineData.data, "base64");
        let mimeType = inlineData.mimeType || "audio/wav";

        if (mimeType.toLowerCase().startsWith("audio/l16")) {
          const rateMatch = mimeType.match(/rate=(\d+)/i);
          const chMatch = mimeType.match(/channels=(\d+)/i);
          const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
          const channels = chMatch ? Number(chMatch[1]) : 1;
          audioBuffer = wrapPcmAsWav(audioBuffer, sampleRate, channels);
          mimeType = "audio/wav";
        }

        return new NextResponse(new Uint8Array(audioBuffer), {
          status: 200,
          headers: {
            "Content-Type": mimeType,
            "Content-Length": String(audioBuffer.byteLength),
            "Cache-Control": "private, max-age=600",
          },
        });
      } catch (modelErr: any) {
        console.warn(`[AI TTS] ${model} failed:`, modelErr?.message || modelErr);
      }
    }

    if (isLocalKokoroSupported()) {
      try {
        const tts = await getLocalKokoro();
        const rawAudio = await tts.generate(text, { voice: "af_bella", speed: 1.05 });
        if (rawAudio?.audio?.length) {
          const wavBuf = wrapPcmAsWav(
            float32ToPcm16Buffer(rawAudio.audio),
            rawAudio.sampling_rate || 24000,
            1
          );
          return new NextResponse(new Uint8Array(wavBuf), {
            status: 200,
            headers: {
              "Content-Type": "audio/wav",
              "Content-Length": String(wavBuf.byteLength),
              "X-TTS-Provider": "local-kokoro",
              "Cache-Control": "private, max-age=600",
            },
          });
        }
      } catch (localErr: any) {
        console.warn("[Local Kokoro WAV] Unavailable:", localErr?.message);
      }
    }

    if (sawQuotaError) {
      return NextResponse.json(
        { error: "Neural TTS quota temporarily reached across all models." },
        { status: 429 }
      );
    }

    return NextResponse.json(
      { error: "Neural TTS temporarily unavailable" },
      { status: 502 }
    );
  } catch (err: any) {
    console.warn("[AI TTS] Request failed:", err?.message || err);
    return NextResponse.json(
      { error: "Neural TTS timeout or failure" },
      { status: 504 }
    );
  }
}
