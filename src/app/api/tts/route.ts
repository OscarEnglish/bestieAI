import { NextRequest, NextResponse } from "next/server";
import { EdgeTTS } from "node-edge-tts";
import { createClient } from "@/lib/supabase/server";
import { getTtsVoiceOption, VoiceEngine } from "@/lib/voice/voices";
import { getToneProsody, normalizeCallTone } from "@/lib/voice/callTone";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sanitizeSpeechText(raw: string, forElevenLabs = false): string {
  let out = raw
    .replace(/```[\s\S]*?```/g, " code snippet. ")
    .replace(/\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/[*_`~#>]/g, "")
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
    .replace(/\bvn\b/gi, "voice note");

  // Smooth Nigerian slang pronunciation for both engines ('omor'/'omo' -> soft 'aw-maw' without hard R)
  if (forElevenLabs) {
    out = out.replace(/\bomor+\b|\bomo+\b/gi, "aw-maw");
  } else {
    out = out
      .replace(/\bomor+\b|\bomo+\b/gi, "Aw-maw")
      .replace(/\behn+\b/gi, "Eh")
      .replace(/\babeg\b/gi, "ah-beg")
      .replace(/\boya+\b/gi, "oh-yah")
      .replace(/\bwetin\b/gi, "weh-tin")
      .replace(/\bwahala\b/gi, "wah-hah-lah")
      .replace(/\bsabi\b/gi, "sah-bi")
      .replace(/\bjoor+\b/gi, "joh");
  }

  return out
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/^[,\s.]+|[,\s]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 700);
}

function getElevenLabsApiKeys(): string[] {
  const rawSources: string[] = [];
  if (process.env.ELEVENLABS_API_KEYS) rawSources.push(process.env.ELEVENLABS_API_KEYS);
  if (process.env.ELEVENLABS_API_KEY) rawSources.push(process.env.ELEVENLABS_API_KEY);
  for (let i = 1; i <= 5; i++) {
    const k = process.env[`ELEVENLABS_API_KEY_${i}`];
    if (k) rawSources.push(k);
  }
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of rawSources.join(",").split(/[,;\r\n\s]+/)) {
    const k = part.trim().replace(/^["']|["']$/g, "");
    if (!k || seen.has(k)) continue;
    seen.add(k);
    keys.push(k);
  }
  return keys;
}

async function synthesizeWithElevenLabs(params: {
  text: string;
  voiceId: string;
  tone: string;
}): Promise<Buffer | null> {
  const keys = getElevenLabsApiKeys();
  if (keys.length === 0) return null;

  const tone = normalizeCallTone(params.tone);
  const stability = tone === "happy" || tone === "laughing" ? 0.35 : tone === "serious" ? 0.72 : 0.48;
  const style = tone === "happy" || tone === "laughing" || tone === "angry" ? 0.45 : 0.2;

  for (let idx = 0; idx < keys.length; idx++) {
    const apiKey = keys[idx];
    try {
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(params.voiceId)}?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: params.text,
            model_id: process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5",
            voice_settings: {
              stability,
              similarity_boost: 0.78,
              style,
              use_speaker_boost: true,
            },
          }),
          signal: AbortSignal.timeout(9000),
        }
      );

      if (!res.ok) {
        console.warn(`[/api/tts] ElevenLabs key #${idx + 1} HTTP ${res.status}, rotating...`);
        continue;
      }

      const ab = await res.arrayBuffer();
      if (ab.byteLength > 200) {
        return Buffer.from(ab);
      }
    } catch (err: any) {
      console.warn(`[/api/tts] ElevenLabs key #${idx + 1} error, rotating:`, err?.message || err);
    }
  }

  return null;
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
    const voiceOption = getTtsVoiceOption(typeof body?.voice === "string" ? body.voice : undefined);
    const tone = typeof body?.tone === "string" ? body.tone : "neutral";
    const requestedEngine: VoiceEngine = body?.engine === "edge" ? "edge" : "elevenlabs";

    // Allow custom cloned ElevenLabs voice IDs via Vercel env vars
    const elevenVoiceId =
      voiceOption.gender === "female"
        ? process.env.ELEVENLABS_FEMALE_VOICE_ID?.trim() || voiceOption.elevenVoiceId
        : process.env.ELEVENLABS_MALE_VOICE_ID?.trim() || voiceOption.elevenVoiceId;

    if (requestedEngine === "elevenlabs" && getElevenLabsApiKeys().length > 0) {
      const elevenText = sanitizeSpeechText(rawText, true);
      if (elevenText) {
        try {
          const elevenAudio = await synthesizeWithElevenLabs({
            text: elevenText,
            voiceId: elevenVoiceId,
            tone,
          });
          if (elevenAudio) {
            return new NextResponse(new Uint8Array(elevenAudio), {
              status: 200,
              headers: {
                "Content-Type": "audio/mpeg",
                "Cache-Control": "no-store",
                "X-TTS-Engine": "elevenlabs",
                "X-TTS-Voice": elevenVoiceId,
              },
            });
          }
        } catch (err: any) {
          console.warn("[/api/tts] ElevenLabs error, falling back to Edge TTS:", err?.message || err);
        }
      }
    }

    // Edge TTS (selected explicitly OR automatic fallback when ElevenLabs key/quota is unavailable)
    const edgeText = sanitizeSpeechText(rawText, false);
    if (!edgeText) {
      return NextResponse.json({ error: "No speakable text provided" }, { status: 400 });
    }

    const prosody = getToneProsody(tone);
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
    for await (const chunk of tts.streamAudio(edgeText)) {
      if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      }
    }

    if (chunks.length === 0) {
      return NextResponse.json({ error: "TTS returned empty audio" }, { status: 502 });
    }

    const audioBuffer = Buffer.concat(chunks);
    return new NextResponse(new Uint8Array(audioBuffer), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-TTS-Engine": "edge",
        "X-TTS-Voice": voiceOption.id,
      },
    });
  } catch (err: any) {
    console.warn("[/api/tts] TTS failed:", err?.message || err);
    return NextResponse.json(
      { error: "TTS unavailable", detail: String(err?.message || "unknown").slice(0, 140) },
      { status: 502 }
    );
  }
}
