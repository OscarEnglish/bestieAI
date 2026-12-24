export type VoiceEngine = "elevenlabs" | "edge";
export type CallEngine = "gemini-live" | "elevenlabs" | "edge";
export const CALL_ENGINE_STORAGE_KEY = "bestie_call_engine_v1";

export function getSavedCallEngine(): CallEngine {
  try {
    const val = localStorage.getItem(CALL_ENGINE_STORAGE_KEY);
    if (val === "gemini-live" || val === "elevenlabs" || val === "edge") return val;
  } catch {}
  return "gemini-live";
}

export interface TtsVoiceOption {
  id: string;
  elevenVoiceId: string;
  label: string;
  lang: string;
  shortLabel: string;
  gender: "female" | "male";
}

export const TTS_VOICES: TtsVoiceOption[] = [
  {
    id: "en-NG-EzinneNeural",
    elevenVoiceId: "EXAVITQu4vr4xnSDxMaL", // Sarah (warm expressive female)
    label: "Nigerian / Warm Female",
    shortLabel: "NG • Female",
    lang: "en-NG",
    gender: "female",
  },
  {
    id: "en-NG-AbeoNeural",
    elevenVoiceId: "TX3LPaxmHKxFdv7VOQHJ", // Liam (warm natural male)
    label: "Nigerian / Warm Male",
    shortLabel: "NG • Male",
    lang: "en-NG",
    gender: "male",
  },
  {
    id: "en-US-AriaNeural",
    elevenVoiceId: "21m00Tcm4TlvDq8ikWAM", // Rachel (US female)
    label: "US Female",
    shortLabel: "US • Female",
    lang: "en-US",
    gender: "female",
  },
  {
    id: "en-US-GuyNeural",
    elevenVoiceId: "ErXwobaYiN019PkySvjV", // Antoni (US male)
    label: "US Male",
    shortLabel: "US • Male",
    lang: "en-US",
    gender: "male",
  },
  {
    id: "en-GB-SoniaNeural",
    elevenVoiceId: "Xb7hH8MSUJpSbSDYk0k2", // Alice (UK female)
    label: "UK Female",
    shortLabel: "UK • Female",
    lang: "en-GB",
    gender: "female",
  },
  {
    id: "en-GB-RyanNeural",
    elevenVoiceId: "JBFqnCBsd6RMkjVDRZzb", // George (UK male)
    label: "UK Male",
    shortLabel: "UK • Male",
    lang: "en-GB",
    gender: "male",
  },
];

export const DEFAULT_TTS_VOICE = "en-GB-RyanNeural";
export const ENGINE_STORAGE_KEY = "bestie_tts_engine_v1";

export function getSavedVoiceEngine(): VoiceEngine {
  try {
    const val = localStorage.getItem(ENGINE_STORAGE_KEY);
    if (val === "edge" || val === "elevenlabs") return val;
  } catch {}
  return "elevenlabs";
}

export interface PersonaVoiceProfile {
  gender: "female" | "male";
  genderLabel: "Female" | "Male";
  voiceId: string;
}

/**
 * Maps each persona to its gender & default voice:
 * - AI-1 -> Lady (Female)
 * - AI-2 -> Guy (Male)
 */
export function getPersonaVoiceProfile(personaName?: string | null): PersonaVoiceProfile {
  const normalized = (personaName || "").trim().toUpperCase();
  if (normalized.includes("AI-2") || normalized === "2") {
    return {
      gender: "male",
      genderLabel: "Male",
      voiceId: "en-GB-RyanNeural",
    };
  }
  return {
    gender: "female",
    genderLabel: "Female",
    voiceId: "en-GB-SoniaNeural",
  };
}

export function getTtsVoiceOption(voiceId?: string | null): TtsVoiceOption {
  return (
    TTS_VOICES.find((v) => v.id === voiceId) ||
    TTS_VOICES.find((v) => v.id === DEFAULT_TTS_VOICE) ||
    TTS_VOICES[0]
  );
}

/**
 * Decides organically whether Bestie AI should reply with a playable Voice Note or Text:
 * - Explicit request ("do a vn", "send me a vn"): always voice note
 * - Long/technical/code/link replies: always text
 * - User sent a voice note: natural ~55% voice note / ~45% text variation
 */
export function shouldReplyWithVoiceNote(
  userText: string,
  aiReply: string,
  userSentAudio: boolean
): boolean {
  const cleanReply = (aiReply || "").trim();
  const u = (userText || "").toLowerCase();
  const askedForVn =
    /\b(do|send|drop|make|record|give|try|run|shoot)\s+(me\s+)?(a|an|another|one|that|the)?\s*(voice\s*note|vn|audio\s*note)\b/.test(
      u
    ) ||
    /\b(voice\s*note|vn)\s*(nah|pls|please|abeg|now|first)\b/.test(u) ||
    /\b(reply|talk|speak|say\s+it)\s+(with|in)\s+(a\s+)?(voice\s*note|vn|voice|audio)\b/.test(u);

  const maxLen = askedForVn ? 550 : 360;
  if (!cleanReply || cleanReply.length > maxLen) return false;
  if (/```|https?:\/\/|^\s*[-*•\d]+\.\s/m.test(cleanReply)) return false;

  const speakable = cleanReply
    .replace(/\[\[[^\]]+\]\]/g, "")
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, "")
    .replace(/[*_`~#>]/g, "")
    .trim();
  if (speakable.replace(/[^a-zA-Z0-9]/g, "").length < 8) return false;

  if (askedForVn) return true;

  if (userSentAudio) {
    return Math.random() < 0.55;
  }
  return false;
}

export function shouldProactiveDropVoiceNote(aiReply: string): boolean {
  const cleanReply = (aiReply || "").trim();
  if (!cleanReply || cleanReply.length > 240) return false;
  if (/```|https?:\/\/|^\s*[-*•\d]+\.\s/m.test(cleanReply)) return false;

  const speakable = cleanReply
    .replace(/\[\[[^\]]+\]\]/g, "")
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, "")
    .replace(/[*_`~#>]/g, "")
    .trim();
  if (speakable.replace(/[^a-zA-Z0-9]/g, "").length < 12) return false;

  return Math.random() < 0.4;
}
