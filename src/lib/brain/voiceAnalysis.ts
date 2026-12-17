import { Type } from "@google/genai";
import { prisma } from "../db/client";
import { getGenAIClients, CANDIDATE_MODELS } from "./sentiment";
import { getCharacterProfile } from "./characterProfiles";
import { ChatHistoryMessage } from "./personas";

/**
 * Phase 5 — Emotional Intelligence & Advanced Voice Understanding
 *
 * Uses Gemini's native multimodal audio understanding directly on actual audio bytes
 * (no third-party paid STT required) to produce:
 * 1. Confidence-aware speech transcription (tuned for Nigerian English, Pidgin, slang, pauses)
 * 2. Probabilistic vocal delivery & expression analysis from the real audio waveform
 * 3. Strict anti-hallucination handling for unclear/unintelligible audio
 * 4. 7-day raw audio retention policy (transcripts preserved permanently, raw base64 pruned)
 */

export const VOICE_AUDIO_RETENTION_DAYS = 7;

export type SpeechClarity = "CLEAR" | "PARTIALLY_UNCLEAR" | "UNINTELLIGIBLE";

export interface VocalDeliveryAnalysis {
  speakingPace: "slow" | "moderate" | "fast" | "variable" | "unknown";
  vocalIntensity: "quiet" | "moderate" | "loud" | "variable" | "unknown";
  pitchVariation: "flat" | "moderate" | "expressive" | "shaky_or_trembling" | "unknown";
  pausesAndHesitation: "none" | "mild" | "noticeable" | "unknown";
  possibleExpressions: string[]; // e.g. ["calm"], ["excited", "laughter"], ["possibly_unsettled"]
  wordToneConflict: boolean;
  probabilisticSummary: string;
}

export interface VoiceAnalysisResult {
  transcript: string;
  clarity: SpeechClarity;
  confidence: number; // 0.0 to 1.0
  unclearSegments: string | null;
  vocalDelivery: VocalDeliveryAnalysis;
  analyzedActualAudio: boolean;
}

const DEFAULT_DELIVERY: VocalDeliveryAnalysis = {
  speakingPace: "unknown",
  vocalIntensity: "unknown",
  pitchVariation: "unknown",
  pausesAndHesitation: "unknown",
  possibleExpressions: [],
  wordToneConflict: false,
  probabilisticSummary: "Vocal cues unavailable.",
};

/**
 * Enforces the 7-day raw audio retention policy:
 * Clears raw base64 audio payloads from attachmentPreview on voice messages older than 7 days
 * while preserving the text transcript and conversation history permanently.
 */
export async function pruneExpiredVoiceAudio(userId: string): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - VOICE_AUDIO_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const result = await prisma.message.updateMany({
      where: {
        userId,
        attachmentType: "audio",
        attachmentPreview: { not: null },
        timestamp: { lt: cutoff },
      },
      data: {
        attachmentPreview: null,
      },
    });
    return result.count;
  } catch {
    return 0;
  }
}

/**
 * Analyses the ACTUAL audio bytes using Gemini native multimodal audio input.
 * Returns structured transcription + clarity/confidence + probabilistic vocal expression cues.
 */
export async function analyzeVoiceAudioWithGemini(params: {
  dataBase64: string;
  mimeType: string;
  recentHistory?: ChatHistoryMessage[];
}): Promise<VoiceAnalysisResult> {
  const cleanMime = (params.mimeType || "audio/wav").split(";")[0].trim() || "audio/wav";
  const clients = getGenAIClients();

  if (clients.length === 0 || !params.dataBase64) {
    return {
      transcript: "",
      clarity: "UNINTELLIGIBLE",
      confidence: 0,
      unclearSegments: "Audio analysis service unavailable.",
      vocalDelivery: DEFAULT_DELIVERY,
      analyzedActualAudio: false,
    };
  }

  const contextHint =
    params.recentHistory && params.recentHistory.length > 0
      ? params.recentHistory
          .slice(-4)
          .map((m) => `${m.role}: ${m.content.slice(0, 140)}`)
          .join("\n")
      : "(Start of conversation)";

  const analysisPrompt = `You are a high-accuracy multimodal Speech Recognition & Vocal Delivery Analyser for BestieAI.
Listen carefully to the ACTUAL attached audio recording.

### RECENT CONVERSATION CONTEXT (for disambiguating names/slang ONLY — NEVER fabricate speech from this):
${contextHint}

### TRANSCRIPTION RULES (STRICT):
1. Transcribe ONLY what is genuinely spoken in the audio. Support natural conversational speech, Nigerian English, Nigerian Pidgin, slang (e.g. "omo", "abeg", "wahala", "sha", "nah", "keh", "dey", "joor"), incomplete sentences, pauses, and self-corrections.
2. NEVER invent, guess, or hallucinate words if the audio is silent, static, background noise, or too muffled to understand.
3. Classify clarity honestly:
   - "CLEAR": speech is intelligible and confidence >= 0.75.
   - "PARTIALLY_UNCLEAR": some words are clear, but a portion is muffled/cut off (0.35 <= confidence < 0.75). Note what was unclear in unclearSegments.
   - "UNINTELLIGIBLE": silence, noise, or speech cannot be reliably understood (confidence < 0.35). Set transcript to "".

### PROBABILISTIC VOCAL DELIVERY ANALYSIS RULES (STRICT):
1. Analyse acoustic delivery cues actually audible in the recording: speaking pace, vocal intensity, pitch variation, pauses/hesitation, laughter, sighing, trembling/shaky voice, excitement, frustration, sadness, nervousness, or calm delivery.
2. Keep interpretations strictly PROBABILISTIC (e.g., "voice sounds slightly hesitant", "sounds upbeat/energetic").
3. NEVER treat quietness alone as proof of sadness, or loudness alone as proof of anger.
4. Set wordToneConflict = true ONLY if the vocal delivery noticeably conflicts with the literal words (e.g. saying "I'm fine" in a shaky, strained, or hesitant voice).
5. Never diagnose mental health conditions.

Return valid JSON matching the schema.`;

  for (const model of CANDIDATE_MODELS) {
    for (const ai of clients) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { text: analysisPrompt },
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: params.dataBase64,
                  },
                },
              ],
            },
          ],
          config: {
            temperature: 0.1,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                transcript: { type: Type.STRING },
                clarity: {
                  type: Type.STRING,
                  enum: ["CLEAR", "PARTIALLY_UNCLEAR", "UNINTELLIGIBLE"],
                },
                confidence: { type: Type.NUMBER },
                unclearSegments: { type: Type.STRING },
                vocalDelivery: {
                  type: Type.OBJECT,
                  properties: {
                    speakingPace: {
                      type: Type.STRING,
                      enum: ["slow", "moderate", "fast", "variable", "unknown"],
                    },
                    vocalIntensity: {
                      type: Type.STRING,
                      enum: ["quiet", "moderate", "loud", "variable", "unknown"],
                    },
                    pitchVariation: {
                      type: Type.STRING,
                      enum: ["flat", "moderate", "expressive", "shaky_or_trembling", "unknown"],
                    },
                    pausesAndHesitation: {
                      type: Type.STRING,
                      enum: ["none", "mild", "noticeable", "unknown"],
                    },
                    possibleExpressions: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    wordToneConflict: { type: Type.BOOLEAN },
                    probabilisticSummary: { type: Type.STRING },
                  },
                  required: [
                    "speakingPace",
                    "vocalIntensity",
                    "pitchVariation",
                    "pausesAndHesitation",
                    "possibleExpressions",
                    "wordToneConflict",
                    "probabilisticSummary",
                  ],
                },
              },
              required: ["transcript", "clarity", "confidence", "vocalDelivery"],
            },
          },
        });

        if (response.text) {
          const parsed = JSON.parse(response.text) as Partial<VoiceAnalysisResult>;
          const cleanTranscript = (parsed.transcript || "").trim();
          const confidence = Math.max(0, Math.min(1, Number(parsed.confidence ?? 0)));
          let clarity: SpeechClarity =
            parsed.clarity === "CLEAR" || parsed.clarity === "PARTIALLY_UNCLEAR"
              ? parsed.clarity
              : "UNINTELLIGIBLE";

          // Enforce strict anti-hallucination floor
          if (!cleanTranscript || confidence < 0.35) {
            clarity = "UNINTELLIGIBLE";
          }

          return {
            transcript: clarity === "UNINTELLIGIBLE" ? "" : cleanTranscript,
            clarity,
            confidence,
            unclearSegments: parsed.unclearSegments?.trim() || null,
            vocalDelivery: {
              ...DEFAULT_DELIVERY,
              ...(parsed.vocalDelivery || {}),
              possibleExpressions: Array.isArray(parsed.vocalDelivery?.possibleExpressions)
                ? parsed.vocalDelivery!.possibleExpressions.slice(0, 5)
                : [],
            },
            analyzedActualAudio: true,
          };
        }
      } catch (err: any) {
        const status = err?.status || err?.code;
        if (status === 429 || status === 503 || status === 404) {
          continue;
        }
      }
    }
  }

  return {
    transcript: "",
    clarity: "UNINTELLIGIBLE",
    confidence: 0,
    unclearSegments: "Could not process audio clearly right now.",
    vocalDelivery: DEFAULT_DELIVERY,
    analyzedActualAudio: false,
  };
}

/**
 * Formats probabilistic voice analysis context for Gemini's response generation prompt.
 */
export function buildVoicePromptContext(analysis: VoiceAnalysisResult): string {
  const vd = analysis.vocalDelivery;
  const exprStr =
    vd.possibleExpressions.length > 0 ? vd.possibleExpressions.join(", ") : "neutral/unclear";

  const clarityDirective =
    analysis.clarity === "PARTIALLY_UNCLEAR"
      ? `CLARITY NOTE: Part of the audio was muffled (${analysis.unclearSegments || "some words cut off"}). Respond naturally to the clear portion, and politely ask them to clarify the unclear part without guessing what they meant.`
      : `CLARITY NOTE: Audio was clear (confidence ${Math.round(analysis.confidence * 100)}%).`;

  const conflictDirective = vd.wordToneConflict
    ? `POSSIBLE WORD-TONE MISMATCH: The vocal delivery may not fully match the literal words ("${vd.probabilisticSummary}"). Gently acknowledge the possible mismatch with humility and uncertainty (e.g. "you say you're fine, though you sounded a bit unsettled — want to talk about it, or am I misreading?"), and let the user correct you.`
    : `VOCAL OBSERVATION (PROBABILISTIC ONLY): ${vd.probabilisticSummary}`;

  return `[VOICE MESSAGE RECEIVED — ACTUAL AUDIO ANALYSED]
Spoken words (transcript): "${analysis.transcript}"
${clarityDirective}
Vocal delivery cues (probabilistic — NOT proof): pace=${vd.speakingPace}, intensity=${vd.vocalIntensity}, pitch=${vd.pitchVariation}, pauses=${vd.pausesAndHesitation}, possible cues=[${exprStr}].
${conflictDirective}
RULES FOR VOICE REPLIES:
- Respond naturally to what they actually said in your own character's voice (do NOT repeat the transcript word-for-word like a robot).
- Treat vocal cues as probabilistic hints, NEVER certainty. Never assume quiet=sad or loud=angry, never diagnose mental health, and always leave room for the user to correct your read.`;
}

/**
 * Generates a natural, character-consistent clarification message when audio is unintelligible.
 */
export function generateUnclearAudioReply(personaName?: string | null): string {
  const profile = getCharacterProfile(personaName);
  if (profile.key === "AI-2") {
    return "couldn't make out what you said in that voice note, the audio came through too unclear. send it again?";
  }
  return "ahh sorry, I couldn't really catch what you said in that voice note — the audio was too unclear. could you say that again for me?";
}
