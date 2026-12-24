import { NextRequest, NextResponse } from "next/server";
import { EdgeTTS } from "node-edge-tts";
import { createClient } from "@/lib/supabase/server";
import { getTtsVoiceOption } from "@/lib/voice/voices";
import { getToneProsody } from "@/lib/voice/callTone";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sanitizeSpeechText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " code snippet. ")
    .replace(/\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/[*_`~#>]/g, "")
    // Turn line breaks and ellipsis into natural spoken pauses before stripping emojis
    .replace(/\n+/g, ". ")
    .replace(/\.{2,}|—|–/g, ", ")
    .replace(/\s*[\p{Emoji_Presentation}\p{Extended_Pictographic}]+\s*/gu, ", ")
    .replace(/\bidk\b/gi, "I don't know")
    .replace(/\bngl\b/gi, "not gonna lie")
    .replace(/\btbh\b/gi, "to be honest")
    .replace(/\bfr\b/gi, "for real")
    .replace(/\brn\b/gi, "right now")
    .replace(/\bbrb\b/gi, "be right back")
    .replace(/\bomw\b/gi, "on my way")
    .replace(/\bnvm\b/gi, "never mind")
    .replace(/\bimo\b/gi, "in my opinion")
    .replace(/\bvn\b/gi, "voice note")
    // Phonetic smoothing for common Nigerian/Pidgin words so neural voices don't spell/mangle them
    .replace(/\bomo+\b/gi, "Aw-maw")
    .replace(/\behn+\b/gi, "Eh")
    .replace(/\babeg\b/gi, "ah-beg")
    .replace(/\boya+\b/gi, "oh-yah")
    .replace(/\bwetin\b/gi, "weh-tin")
    .replace(/\bwahala\b/gi, "wah-hah-lah")
    .replace(/\bsabi\b/gi, "sah-bi")
    .replace(/\bjoor+\b/gi, "joh")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/^[,\s.]+|[,\s]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 700);
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const rawText = typeof body?.text === "string" ? body.text : "";
    const text = sanitizeSpeechText(rawText);
    if (!text) {
      return NextResponse.json({ error: "No speakable text provided" }, { status: 400 });
    }

    const voiceOption = getTtsVoiceOption(typeof body?.voice === "string" ? body.voice : undefined);
    const prosody = getToneProsody(typeof body?.tone === "string" ? body.tone : undefined);

    const tts = new EdgeTTS({
      voice: voiceOption.id,
      lang: voiceOption.lang,
      outputFormat: "audio-24khz-48kbitrate-mono-mp3",
      rate: prosody.rate,
      pitch: prosody.pitch,
      saveSubtitles: false,
      timeout: 8000,
    });

    const chunks: Buffer[] = [];
    for await (const chunk of tts.streamAudio(text)) {
      if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      }
    }

    if (chunks.length === 0) {
      return NextResponse.json({ error: "Edge TTS returned empty audio" }, { status: 502 });
    }

    const audioBuffer = Buffer.concat(chunks);
    return new NextResponse(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-TTS-Voice": voiceOption.id,
      },
    });
  } catch (err: any) {
    console.warn("[/api/tts] Edge TTS failed:", err?.message || err);
    return NextResponse.json(
      { error: "Edge TTS unavailable", detail: String(err?.message || "unknown").slice(0, 140) },
      { status: 502 }
    );
  }
}
