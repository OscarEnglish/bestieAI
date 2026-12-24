export interface TtsVoiceOption {
  id: string;
  label: string;
  lang: string;
  shortLabel: string;
  gender: "female" | "male";
}

export const TTS_VOICES: TtsVoiceOption[] = [
  { id: "en-NG-EzinneNeural", label: "Nigerian Female (Ezinne)", shortLabel: "NG • Female", lang: "en-NG", gender: "female" },
  { id: "en-NG-AbeoNeural", label: "Nigerian Male (Abeo)", shortLabel: "NG • Male", lang: "en-NG", gender: "male" },
  { id: "en-US-AriaNeural", label: "US Female (Aria)", shortLabel: "US • Female", lang: "en-US", gender: "female" },
  { id: "en-US-GuyNeural", label: "US Male (Guy)", shortLabel: "US • Male", lang: "en-US", gender: "male" },
  { id: "en-GB-SoniaNeural", label: "UK Female (Sonia)", shortLabel: "UK • Female", lang: "en-GB", gender: "female" },
  { id: "en-GB-RyanNeural", label: "UK Male (Ryan)", shortLabel: "UK • Male", lang: "en-GB", gender: "male" },
];

export const DEFAULT_TTS_VOICE = "en-GB-RyanNeural";

export interface PersonaVoiceProfile {
  gender: "female" | "male";
  genderLabel: "Female" | "Male";
  voiceId: string;
}

/**
 * Maps each persona to its gender & default neural voice:
 * - AI-1 -> Lady (Female, UK Sonia neural voice)
 * - AI-2 -> Guy (Male, UK Ryan neural voice)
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
 * - Explicit request ("send a vn", "drop a voice note"): always voice note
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

  // Require enough actual speakable words (never turn emoji-only or 1-word gibberish into a VN)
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

/**
 * Occasionally (~40%) turns a short proactive check-in or open-loop follow-up
 * into a surprise Voice Note so notifications feel alive and unpredictable.
 */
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
