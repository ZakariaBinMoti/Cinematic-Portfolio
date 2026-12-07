import { NextRequest, NextResponse } from "next/server";

const STT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

const STT_PROMPT =
  "Listen carefully to the audio. If there is clear human speech in English, transcribe ONLY the spoken words verbatim with normal punctuation. " +
  "If you hear only silence, breathing, clicks, mechanical noise, musical tones, or unintelligible sound without actual spoken words, do NOT guess or invent words — output exactly: NO_SPEECH\n" +
  "If spoken, spell these names/terms accurately when heard: Zakaria Bin Moti, Zaki, Shopify, Liquid, Next.js, TypeScript, MongoDB, Josh Coppins, Swell Sport, Beccas Bags, Flikens, hellozakaria.";

export async function POST(req: NextRequest) {
  try {
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return NextResponse.json(
        { error: "Speech-to-text unavailable: missing API key" },
        { status: 503 }
      );
    }

    const formData = await req.formData();
    const audioEntry = formData.get("audio");

    if (!audioEntry || !(audioEntry instanceof Blob)) {
      return NextResponse.json({ error: "Audio file is required" }, { status: 400 });
    }

    if (audioEntry.size < 300) {
      return NextResponse.json({ transcript: "" });
    }

    // Cap single turn upload at 4MB
    if (audioEntry.size > 4 * 1024 * 1024) {
      return NextResponse.json({ error: "Audio clip too large" }, { status: 413 });
    }

    const arrayBuffer = await audioEntry.arrayBuffer();
    const base64Audio = Buffer.from(arrayBuffer).toString("base64");
    const rawMime = (audioEntry.type || "audio/wav").split(";")[0].trim();
    const mimeType = rawMime.startsWith("audio/") ? rawMime : "audio/wav";

    for (const model of STT_MODELS) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(9000),
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { inlineData: { mimeType, data: base64Audio } },
                    { text: STT_PROMPT },
                  ],
                },
              ],
              generationConfig: {
                temperature: 0,
                maxOutputTokens: 220,
              },
            }),
          }
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          console.warn(`[AI STT] ${model} returned ${res.status}:`, errText.slice(0, 180));
          continue;
        }

        const data = await res.json();
        const rawText = (data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();

        if (!rawText || rawText === "NO_SPEECH" || /^\[?(silence|inaudible|no_speech)\]?$/i.test(rawText)) {
          return NextResponse.json({ transcript: "", model });
        }

        const cleaned = rawText.replace(/^["']|["']$/g, "").trim();
        return NextResponse.json({ transcript: cleaned, model });
      } catch (err: any) {
        console.warn(`[AI STT] ${model} failed:`, err?.message || err);
      }
    }

    return NextResponse.json(
      { error: "Speech transcription service temporarily unavailable" },
      { status: 502 }
    );
  } catch (err: any) {
    console.error("[AI STT] Error:", err);
    return NextResponse.json(
      { error: "Failed to process audio", details: err?.message },
      { status: 500 }
    );
  }
}
