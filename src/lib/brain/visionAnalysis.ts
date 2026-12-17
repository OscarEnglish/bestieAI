import { Type } from "@google/genai";
import { getGenAIClients, CANDIDATE_MODELS } from "./sentiment";

/**
 * Phase 6 — Advanced Image & Visual Intelligence Engine
 *
 * Uses Gemini's native multimodal vision capabilities directly on the actual
 * image bytes (`inlineData`) — zero paid third-party OCR APIs required.
 *
 * Capabilities:
 * - Strict image MIME & size validation (up to 4 images per turn)
 * - General scene understanding (object relationships, activities, environments)
 * - Faithful screenshot & document OCR (layout, speakers, quotes, timestamps)
 * - Balanced WhatsApp / chat screenshot analysis (both sides, tone, contradictions)
 * - Academic diagrams, charts, flowcharts & circuit interpretation
 * - Multi-image comparison & consecutive screenshot sequence synthesis
 * - Clarity & honesty gating (CLEAR | PARTIALLY_UNCLEAR | UNREADABLE) — never fabricates text
 * - Privacy guardrails (never names people or infers sensitive personal traits)
 */

export const SUPPORTED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export const MAX_IMAGES_PER_TURN = 4;
export const MAX_IMAGE_BASE64_CHARS = 5_600_000; // ~4.1 MB decoded

export type ImageCategory =
  | "PHOTO"
  | "WHATSAPP_SCREENSHOT"
  | "SCREENSHOT_TEXT"
  | "DIAGRAM_OR_CHART"
  | "MULTIPLE_IMAGES"
  | "UNREADABLE";

export type ImageClarity = "CLEAR" | "PARTIALLY_UNCLEAR" | "UNREADABLE";

export interface ImageInputItem {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface WhatsAppAnalysisDetails {
  isWhatsAppOrChat: boolean;
  participants: string[];
  chronologicalSummary: string;
  toneAndDynamics: string;
  possibleMisunderstandings: string;
  insufficientContextNote: string;
}

export interface DiagramAnalysisDetails {
  isDiagramOrDocument: boolean;
  visibleComponents: string[];
  relationshipsAndFlow: string;
  missingOrBlurryParts: string;
}

export interface VisionAnalysisResult {
  imageCategory: ImageCategory;
  clarity: ImageClarity;
  confidence: number;
  sceneSummary: string;
  extractedText: string;
  unreadableSections: string;
  whatsappAnalysis: WhatsAppAnalysisDetails;
  diagramAnalysis: DiagramAnalysisDetails;
  comparisonNotes: string;
  analyzedActualImages: boolean;
  imageCount: number;
  errorNote?: string;
}

export interface ValidatedImagesResult {
  valid: ImageInputItem[];
  rejected: Array<{ name: string; reason: string }>;
}

/**
 * Validates incoming image attachments for supported MIME types, non-empty payloads,
 * count limits, and size bounds before sending to Gemini or storing.
 */
export function validateImageAttachments(
  items: Array<{ name?: string; mimeType?: string; dataBase64?: string }>
): ValidatedImagesResult {
  const valid: ImageInputItem[] = [];
  const rejected: Array<{ name: string; reason: string }> = [];

  for (const raw of items) {
    const name = (raw.name || "image.jpg").trim();
    const cleanMime = (raw.mimeType || "").split(";")[0].trim().toLowerCase();

    if (!SUPPORTED_IMAGE_MIMES.has(cleanMime)) {
      rejected.push({
        name,
        reason: `Unsupported image format (${cleanMime || "unknown"}). Please use JPG, PNG, WebP, or GIF.`,
      });
      continue;
    }

    const base64 = (raw.dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
    if (!base64 || base64.length < 32) {
      rejected.push({ name, reason: "Image data is empty or corrupted." });
      continue;
    }

    if (base64.length > MAX_IMAGE_BASE64_CHARS) {
      rejected.push({
        name,
        reason: "Image is too large (max ~4 MB per image). Try a smaller or compressed image.",
      });
      continue;
    }

    if (valid.length >= MAX_IMAGES_PER_TURN) {
      rejected.push({
        name,
        reason: `Maximum ${MAX_IMAGES_PER_TURN} images allowed per message.`,
      });
      continue;
    }

    valid.push({
      name,
      mimeType: cleanMime === "image/jpg" ? "image/jpeg" : cleanMime,
      dataBase64: base64,
    });
  }

  return { valid, rejected };
}

/**
 * Analyzes 1 to 4 actual images via Gemini's native multimodal vision API.
 * Returns structured visual facts, faithful OCR, WhatsApp/diagram analysis,
 * multi-image comparisons, and explicit clarity/unreadable flags.
 */
export async function analyzeImagesWithGemini(params: {
  images: ImageInputItem[];
  userPrompt?: string;
  recentHistory?: Array<{ role: string; content: string }>;
}): Promise<VisionAnalysisResult> {
  const { images, userPrompt = "", recentHistory = [] } = params;

  const emptyFailure = (errorNote: string): VisionAnalysisResult => ({
    imageCategory: "UNREADABLE",
    clarity: "UNREADABLE",
    confidence: 0,
    sceneSummary: "",
    extractedText: "",
    unreadableSections: errorNote,
    whatsappAnalysis: {
      isWhatsAppOrChat: false,
      participants: [],
      chronologicalSummary: "",
      toneAndDynamics: "",
      possibleMisunderstandings: "",
      insufficientContextNote: "",
    },
    diagramAnalysis: {
      isDiagramOrDocument: false,
      visibleComponents: [],
      relationshipsAndFlow: "",
      missingOrBlurryParts: "",
    },
    comparisonNotes: "",
    analyzedActualImages: false,
    imageCount: images.length,
    errorNote,
  });

  if (!images || images.length === 0) {
    return emptyFailure("No valid image data was provided.");
  }

  const clients = getGenAIClients();
  if (clients.length === 0) {
    return emptyFailure("Vision model is currently unavailable (no Gemini API key configured).");
  }

  const contextSnippet = recentHistory
    .slice(-4)
    .map((m) => `${m.role === "assistant" ? "AI" : "User"}: ${m.content.slice(0, 180)}`)
    .join("\n");

  const analysisInstruction = `You are a precision multimodal visual analysis engine for BestieAI.
Inspect ALL attached image(s) carefully — every pixel, text line, layout cue, bubble alignment, and diagram label.

CRITICAL ACCURACY & SAFETY RULES:
1. GROUNDING ONLY: Describe ONLY what is genuinely visible in the image(s). Distinguish clearly between visible facts and uncertain interpretations.
2. NEVER INVENT TEXT: When reading screenshots, chats, or documents, extract ONLY readable text faithfully. If any portion is blurry, pixelated, cropped, covered, or illegible, set clarity to "PARTIALLY_UNCLEAR" (if some is readable) or "UNREADABLE" (if mostly/entirely illegible) and list the exact unreadable regions in unreadableSections. NEVER guess or fabricate missing words!
3. PRIVACY: NEVER identify any person in a photograph by name (unless their name is literally written as text in a screenshot) and NEVER infer sensitive personal characteristics (health, religion, ethnicity, income, etc.) from appearance.
4. WHATSAPP / CHAT SCREENSHOTS:
   - Identify who said what using bubble alignment (e.g., left-aligned = other person / contact name at top; right-aligned green/teal/blue = the screenshot owner), timestamps, and quoted replies.
   - Preserve chronological message order. If multiple consecutive screenshots are provided, synthesize them in order into one coherent sequence (or note if they belong to different conversations).
   - Provide a BALANCED, objective analysis in whatsappAnalysis: consider BOTH sides, spot tone shifts, misunderstandings, or contradictions, and explicitly note where context is missing (insufficientContextNote). Do NOT automatically side with the screenshot owner.
5. DIAGRAMS, CHARTS & ACADEMIC IMAGES:
   - Identify visible components, labels, arrows, axes, equations, or flow steps accurately. If blurry or incomplete, note it in missingOrBlurryParts.
6. MULTIPLE IMAGES (${images.length} image(s) attached):
   - Compare similarities, differences, design/visual quality, or sequential continuity across all images in comparisonNotes.
   - Reference images as Image 1, Image 2, etc.

User's message/question with the image(s): "${userPrompt || "(no caption provided)"}"
${contextSnippet ? `Recent conversation context (for continuity only, do not invent visual facts from it):\n${contextSnippet}` : ""}`;

  const parts: any[] = [{ text: analysisInstruction }];
  images.forEach((img, idx) => {
    parts.push({ text: `[Image ${idx + 1}: ${img.name}]` });
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.dataBase64,
      },
    });
  });

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      imageCategory: {
        type: Type.STRING,
        enum: [
          "PHOTO",
          "WHATSAPP_SCREENSHOT",
          "SCREENSHOT_TEXT",
          "DIAGRAM_OR_CHART",
          "MULTIPLE_IMAGES",
          "UNREADABLE",
        ],
      },
      clarity: {
        type: Type.STRING,
        enum: ["CLEAR", "PARTIALLY_UNCLEAR", "UNREADABLE"],
      },
      confidence: { type: Type.NUMBER },
      sceneSummary: { type: Type.STRING },
      extractedText: { type: Type.STRING },
      unreadableSections: { type: Type.STRING },
      whatsappAnalysis: {
        type: Type.OBJECT,
        properties: {
          isWhatsAppOrChat: { type: Type.BOOLEAN },
          participants: { type: Type.ARRAY, items: { type: Type.STRING } },
          chronologicalSummary: { type: Type.STRING },
          toneAndDynamics: { type: Type.STRING },
          possibleMisunderstandings: { type: Type.STRING },
          insufficientContextNote: { type: Type.STRING },
        },
        required: [
          "isWhatsAppOrChat",
          "participants",
          "chronologicalSummary",
          "toneAndDynamics",
          "possibleMisunderstandings",
          "insufficientContextNote",
        ],
      },
      diagramAnalysis: {
        type: Type.OBJECT,
        properties: {
          isDiagramOrDocument: { type: Type.BOOLEAN },
          visibleComponents: { type: Type.ARRAY, items: { type: Type.STRING } },
          relationshipsAndFlow: { type: Type.STRING },
          missingOrBlurryParts: { type: Type.STRING },
        },
        required: [
          "isDiagramOrDocument",
          "visibleComponents",
          "relationshipsAndFlow",
          "missingOrBlurryParts",
        ],
      },
      comparisonNotes: { type: Type.STRING },
    },
    required: [
      "imageCategory",
      "clarity",
      "confidence",
      "sceneSummary",
      "extractedText",
      "unreadableSections",
      "whatsappAnalysis",
      "diagramAnalysis",
      "comparisonNotes",
    ],
  };

  for (const model of CANDIDATE_MODELS) {
    for (let keyIdx = 0; keyIdx < clients.length; keyIdx++) {
      const ai = clients[keyIdx];
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            temperature: 0.2,
            responseMimeType: "application/json",
            responseSchema,
          },
        });

        if (res.text?.trim()) {
          const parsed = JSON.parse(res.text.trim());
          return {
            imageCategory: parsed.imageCategory || "PHOTO",
            clarity: parsed.clarity || "CLEAR",
            confidence: typeof parsed.confidence === "number" ? Math.max(0, Math.min(1, parsed.confidence)) : 0.8,
            sceneSummary: String(parsed.sceneSummary || "").trim(),
            extractedText: String(parsed.extractedText || "").trim(),
            unreadableSections: String(parsed.unreadableSections || "").trim(),
            whatsappAnalysis: {
              isWhatsAppOrChat: Boolean(parsed.whatsappAnalysis?.isWhatsAppOrChat),
              participants: Array.isArray(parsed.whatsappAnalysis?.participants)
                ? parsed.whatsappAnalysis.participants.map(String)
                : [],
              chronologicalSummary: String(parsed.whatsappAnalysis?.chronologicalSummary || "").trim(),
              toneAndDynamics: String(parsed.whatsappAnalysis?.toneAndDynamics || "").trim(),
              possibleMisunderstandings: String(parsed.whatsappAnalysis?.possibleMisunderstandings || "").trim(),
              insufficientContextNote: String(parsed.whatsappAnalysis?.insufficientContextNote || "").trim(),
            },
            diagramAnalysis: {
              isDiagramOrDocument: Boolean(parsed.diagramAnalysis?.isDiagramOrDocument),
              visibleComponents: Array.isArray(parsed.diagramAnalysis?.visibleComponents)
                ? parsed.diagramAnalysis.visibleComponents.map(String)
                : [],
              relationshipsAndFlow: String(parsed.diagramAnalysis?.relationshipsAndFlow || "").trim(),
              missingOrBlurryParts: String(parsed.diagramAnalysis?.missingOrBlurryParts || "").trim(),
            },
            comparisonNotes: String(parsed.comparisonNotes || "").trim(),
            analyzedActualImages: true,
            imageCount: images.length,
          };
        }
      } catch (e: any) {
        const status = e?.status || e?.code;
        const msg = String(e?.message || "");
        if (status === 429 || status === 503 || status === 404 || /429|quota|503|404/i.test(msg)) {
          continue;
        }
        console.warn(`Vision analysis failed on ${model} (key #${keyIdx + 1}):`, msg);
      }
    }
  }

  return emptyFailure("Could not process the image right now due to temporary vision service load.");
}

/**
 * Builds the structured visual context block injected into the persona response turn
 * alongside the raw image bytes so both AI-1 and AI-2 reason accurately in-character.
 */
export function buildVisionPromptContext(
  analysis: VisionAnalysisResult,
  userPrompt: string
): string {
  const lines: string[] = [
    `[MULTIMODAL VISUAL ANALYSIS — ${analysis.imageCount} image(s) inspected directly]`,
    `- Category: ${analysis.imageCategory} | Clarity: ${analysis.clarity} (Confidence: ${Math.round(analysis.confidence * 100)}%)`,
  ];

  if (analysis.sceneSummary) {
    lines.push(`- Visible Scene Summary: ${analysis.sceneSummary}`);
  }

  if (analysis.extractedText) {
    lines.push(`- Faithful Extracted Text (OCR):\n${analysis.extractedText.slice(0, 3500)}`);
  }

  if (analysis.unreadableSections) {
    lines.push(`- Unreadable / Blurry / Cropped Sections: ${analysis.unreadableSections}`);
  }

  if (analysis.whatsappAnalysis.isWhatsAppOrChat) {
    lines.push(`- Chat/WhatsApp Screenshot Breakdown:`);
    if (analysis.whatsappAnalysis.participants.length > 0) {
      lines.push(`  • Participants: ${analysis.whatsappAnalysis.participants.join(", ")}`);
    }
    if (analysis.whatsappAnalysis.chronologicalSummary) {
      lines.push(`  • Chronological Flow: ${analysis.whatsappAnalysis.chronologicalSummary}`);
    }
    if (analysis.whatsappAnalysis.toneAndDynamics) {
      lines.push(`  • Tone & Dynamics: ${analysis.whatsappAnalysis.toneAndDynamics}`);
    }
    if (analysis.whatsappAnalysis.possibleMisunderstandings) {
      lines.push(`  • Misunderstandings / Contradictions: ${analysis.whatsappAnalysis.possibleMisunderstandings}`);
    }
    if (analysis.whatsappAnalysis.insufficientContextNote) {
      lines.push(`  • Missing Context Note: ${analysis.whatsappAnalysis.insufficientContextNote}`);
    }
  }

  if (analysis.diagramAnalysis.isDiagramOrDocument) {
    lines.push(`- Diagram / Document Breakdown:`);
    if (analysis.diagramAnalysis.visibleComponents.length > 0) {
      lines.push(`  • Visible Components: ${analysis.diagramAnalysis.visibleComponents.join(", ")}`);
    }
    if (analysis.diagramAnalysis.relationshipsAndFlow) {
      lines.push(`  • Relationships / Flow: ${analysis.diagramAnalysis.relationshipsAndFlow}`);
    }
    if (analysis.diagramAnalysis.missingOrBlurryParts) {
      lines.push(`  • Missing / Blurry Parts: ${analysis.diagramAnalysis.missingOrBlurryParts}`);
    }
  }

  if (analysis.comparisonNotes) {
    lines.push(`- Multi-Image Comparison / Sequence: ${analysis.comparisonNotes}`);
  }

  lines.push(
    `\nVISUAL RESPONSE RULES (FOLLOW STRICTLY WHILE STAYING 100% IN YOUR CHARACTER):`,
    `1. Respond directly to the actual visual details above and the attached image(s) — NEVER give a generic response that could apply to any image.`,
    `2. Distinguish clearly between what is visibly confirmed and what is an interpretation. NEVER invent missing or unreadable text.`,
    `3. If clarity is PARTIALLY_UNCLEAR, discuss the readable parts accurately and explicitly tell the user which parts are blurry/unreadable instead of guessing.`,
    `4. For WhatsApp/chat screenshots: stay BALANCED and fair. Consider BOTH sides of the exchange, point out tone/misunderstandings/contradictions honestly, acknowledge if context is missing, and only suggest a reply if the user asks for one.`,
    `5. For diagrams/charts/educational images: explain visible components and relationships clearly and accurately.`,
    `6. NEVER name a person in a photo or infer sensitive personal traits from their appearance.`,
    `7. Connect to prior conversation or relevant memories ONLY if genuinely relevant to what is in the image — never force unrelated memories.`
  );

  lines.push(`\nUser's message with the image(s): ${userPrompt || "Look at this and tell me what you think."}`);
  return lines.join("\n");
}

/**
 * Character-consistent honest fallback when an image is unreadable or vision processing failed.
 * Never fabricates or pretends to have analyzed an image.
 */
export function generateUnreadableImageReply(personaName: string, reason?: string): string {
  const isAI2 = personaName === "AI-2";
  if (reason && /unavailable|load|key/i.test(reason)) {
    return isAI2
      ? "my vision processing hit a snag right now, so I couldn't actually read that image. resend it in a moment and I'll look properly."
      : "ahh my bad, I couldn't properly load/read that image just now and I don't want to guess. can you resend it in a sec?";
  }
  return isAI2
    ? "that image is too blurry or unreadable for me to tell what's in it properly. drop a clearer shot and I'll actually break it down for you."
    : "honestly I can't read that clearly enough, it's too blurry/unclear and I don't want to make things up. can you send a clearer screenshot or photo?";
}

/**
 * Builds a concise hidden-from-UI visual context marker persisted on the user's message
 * so future turns in chat history and Phase 2 memory retrieval know what was shared.
 * MessageList.tsx strips `[[VISUAL_CONTEXT:...]]` from the visible bubble.
 */
export function appendVisualContextMarker(
  visibleCaption: string,
  analysis: VisionAnalysisResult
): string {
  if (!analysis.analyzedActualImages) return visibleCaption;
  const parts: string[] = [];
  if (analysis.sceneSummary) parts.push(analysis.sceneSummary.slice(0, 220));
  if (analysis.extractedText) {
    parts.push(`Text: ${analysis.extractedText.replace(/\s+/g, " ").slice(0, 260)}`);
  }
  if (analysis.comparisonNotes) {
    parts.push(`Comparison: ${analysis.comparisonNotes.slice(0, 160)}`);
  }
  const summary = parts.join(" | ").replace(/\]\]/g, ")").trim();
  if (!summary) return visibleCaption;
  return `${visibleCaption}\n[[VISUAL_CONTEXT:${summary}]]`;
}

export function stripVisualContextMarker(content: string): string {
  return content.replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "").trim();
}
