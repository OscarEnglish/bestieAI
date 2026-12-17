import { prisma } from "../db/client";
import type { ChatAttachment } from "./personas";

/**
 * Phase 7 — Unified Multimodal Context & Attachment-Aware Resolver
 *
 * Connects text, voice, and image turns into one continuous, attachment-aware conversation:
 * - Strictly scoped to (userId, conversationId) — zero cross-user or cross-conversation leakage.
 * - Selective retrieval: ONLY loads prior image bytes when the user's current text or voice
 *   message actually refers to a prior image/screenshot (or replies directly to an image message).
 * - Preserves chronological order and distinguishes multiple images/voice notes clearly.
 * - Detects deleted or unavailable attachments and instructs the AI to be honest instead of fabricating.
 * - Zero extra paid APIs or duplicate OCR/transcription calls.
 */

export interface ConversationAttachmentSummary {
  messageId: string;
  orderIndex: number;
  modality: "image" | "audio" | "document" | "video" | "deleted";
  name: string;
  timestamp: Date;
  isAccessible: boolean;
  wasDeleted: boolean;
  captionOrTranscript: string;
}

export interface ResolvedMultimodalContext {
  /** Compact, ordered summary of attachments in THIS conversation for system/turn context */
  contextBlock: string;
  /** Selectively retrieved prior image bytes (0..2 images) ONLY when current message references them */
  referencedImages: ChatAttachment[];
  /** True if the user appears to reference an attachment that was deleted or isn't in this conversation */
  hasUnavailableReference: boolean;
  /** Human-readable reason if a referenced attachment is unavailable/deleted */
  unavailableReason: string | null;
  /** Count of accessible attachments indexed in this conversation */
  accessibleAttachmentCount: number;
}

const VISUAL_REFERENCE_REGEX =
  /\b(picture|pic|photo|image|screenshot|screenshots|chat|convo|conversation|diagram|chart|graph|design|slide|error|screen|she said|he said|they said|what.*said|look closer|look at|in it|in there|that one|first one|second one|both of them|above|earlier|attached|uploaded|sent you|this one|here)\b/i;

const AUDIO_REFERENCE_REGEX =
  /\b(voice\s?note|audio|recording|what i said|heard me|listen|earlier i said|forgot to mention)\b/i;

const DELETED_MARKER = "[Attachment deleted by user]";

function extractImageDataUrls(preview: string | null | undefined): Array<{ mimeType: string; dataBase64: string }> {
  if (!preview) return [];
  const urls: string[] = [];
  if (preview.startsWith("[")) {
    try {
      const parsed = JSON.parse(preview);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string" && item.startsWith("data:image/")) {
            urls.push(item);
          }
        }
      }
    } catch {
      return [];
    }
  } else if (preview.startsWith("data:image/")) {
    urls.push(preview);
  }

  const out: Array<{ mimeType: string; dataBase64: string }> = [];
  for (const dataUrl of urls) {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match && match[1] && match[2]) {
      out.push({ mimeType: match[1], dataBase64: match[2] });
    }
  }
  return out;
}

/**
 * Resolves attachment-aware multimodal context strictly within (userId, conversationId).
 * Never fetches attachments from other users or other conversations.
 */
export async function resolveMultimodalContext(params: {
  userId: string;
  conversationId: string;
  currentText: string;
  currentModality: "text" | "voice" | "image" | "other";
  replyToId?: string | null;
  hasFreshImagesInCurrentTurn?: boolean;
}): Promise<ResolvedMultimodalContext> {
  const {
    userId,
    conversationId,
    currentText,
    currentModality,
    replyToId,
    hasFreshImagesInCurrentTurn = false,
  } = params;

  // Query recent attachment-bearing or deleted-attachment messages strictly inside THIS (userId, conversationId)
  const rawAttachmentMessages = await prisma.message.findMany({
    where: {
      userId,
      conversationId,
      OR: [
        { attachmentType: { not: null } },
        { content: { contains: DELETED_MARKER } },
        ...(replyToId ? [{ id: replyToId }] : []),
      ],
    },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: 12,
    select: {
      id: true,
      role: true,
      content: true,
      attachmentType: true,
      attachmentName: true,
      attachmentPreview: true,
      timestamp: true,
    },
  });

  // Put in chronological order (oldest -> newest)
  const ordered = rawAttachmentMessages.slice().reverse();

  const summaries: ConversationAttachmentSummary[] = [];
  let deletedCount = 0;

  ordered.forEach((m, idx) => {
    const wasDeleted = m.content.includes(DELETED_MARKER) && !m.attachmentPreview;
    if (wasDeleted) {
      deletedCount++;
      summaries.push({
        messageId: m.id,
        orderIndex: idx + 1,
        modality: "deleted",
        name: "Deleted attachment",
        timestamp: m.timestamp,
        isAccessible: false,
        wasDeleted: true,
        captionOrTranscript: m.content.replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "").trim().slice(0, 140),
      });
      return;
    }

    if (!m.attachmentType) return;

    const cleanText = m.content.replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "").trim();
    const isImage = m.attachmentType === "image";
    const isAudio = m.attachmentType === "audio";
    const isAccessible = isImage
      ? Boolean(m.attachmentPreview)
      : isAudio
      ? Boolean(cleanText && !cleanText.startsWith("[Voice note — audio unclear]"))
      : true;

    summaries.push({
      messageId: m.id,
      orderIndex: idx + 1,
      modality: isImage ? "image" : isAudio ? "audio" : m.attachmentType === "video" ? "video" : "document",
      name: m.attachmentName || `${m.attachmentType} attachment`,
      timestamp: m.timestamp,
      isAccessible,
      wasDeleted: false,
      captionOrTranscript: cleanText.slice(0, 180),
    });
  });

  const accessibleImages = ordered.filter(
    (m) => m.attachmentType === "image" && Boolean(m.attachmentPreview)
  );
  const replyTarget = replyToId ? ordered.find((m) => m.id === replyToId) : null;

  // Determine whether the current turn is referring to an earlier image/screenshot
  const explicitlyMentionsVisual = VISUAL_REFERENCE_REGEX.test(currentText);
  const isVoiceAfterRecentImage =
    currentModality === "voice" &&
    accessibleImages.length > 0 &&
    Date.now() - new Date(accessibleImages[accessibleImages.length - 1].timestamp).getTime() < 20 * 60 * 1000;
  const isReplyToImage = Boolean(replyTarget && replyTarget.attachmentType === "image");
  const isReplyToDeleted = Boolean(replyTarget && replyTarget.content.includes(DELETED_MARKER) && !replyTarget.attachmentPreview);

  const shouldRetrievePriorImages =
    !hasFreshImagesInCurrentTurn &&
    (isReplyToImage || explicitlyMentionsVisual || isVoiceAfterRecentImage);

  const referencedImages: ChatAttachment[] = [];
  let hasUnavailableReference = false;
  let unavailableReason: string | null = null;

  if (isReplyToDeleted) {
    hasUnavailableReference = true;
    unavailableReason = "The user replied to a message whose attachment was deleted and is no longer accessible.";
  } else if (shouldRetrievePriorImages) {
    if (accessibleImages.length > 0) {
      // Pick the exact target if replied to, or the latest 1-2 image messages (max 2 actual images attached)
      let targetMessages = isReplyToImage && replyTarget
        ? [replyTarget]
        : /\b(first|earlier|previous|1st)\b/i.test(currentText) && accessibleImages.length > 1
        ? [accessibleImages[0]]
        : /\b(both|all|compare|screenshots)\b/i.test(currentText)
        ? accessibleImages.slice(-2)
        : [accessibleImages[accessibleImages.length - 1]];

      for (const msg of targetMessages) {
        const extracted = extractImageDataUrls(msg.attachmentPreview);
        const names = (msg.attachmentName || "earlier_image.jpg").split(",").map((s) => s.trim());
        for (let i = 0; i < extracted.length && referencedImages.length < 2; i++) {
          referencedImages.push({
            name: names[i] || `earlier_image_${i + 1}.jpg`,
            mimeType: extracted[i].mimeType,
            dataBase64: extracted[i].dataBase64,
          });
        }
      }
    } else if (deletedCount > 0 && explicitlyMentionsVisual) {
      hasUnavailableReference = true;
      unavailableReason =
        "The attachment previously shared in this conversation was deleted by the user and is no longer accessible.";
    } else if (
      /\b(screenshot|picture|photo|image|diagram)\b/i.test(currentText) &&
      /\b(earlier|other chat|previous chat|before|sent you|uploaded|that)\b/i.test(currentText)
    ) {
      hasUnavailableReference = true;
      unavailableReason =
        "No accessible image or screenshot exists in THIS conversation (it may have been deleted or sent in a different conversation).";
    }
  }

  // Build compact multimodal context prompt block ONLY when relevant attachments/deletions exist
  const lines: string[] = [];
  if (summaries.length > 0 || hasUnavailableReference) {
    lines.push("### UNIFIED MULTIMODAL CONVERSATION CONTEXT (THIS CONVERSATION ONLY)");
    lines.push(
      `- Current turn modality: ${currentModality.toUpperCase()}${
        referencedImages.length > 0
          ? ` | Re-attached ${referencedImages.length} referenced prior image(s) from this conversation for direct visual inspection.`
          : ""
      }`
    );

    if (summaries.length > 0) {
      lines.push("- Chronological Attachments in This Thread:");
      for (const s of summaries.slice(-6)) {
        const status = s.wasDeleted
          ? "DELETED / UNAVAILABLE — DO NOT claim to see or recall its contents"
          : s.isAccessible
          ? "ACCESSIBLE"
          : "UNAVAILABLE / UNCLEAR";
        lines.push(
          `  ${s.orderIndex}. [${s.modality.toUpperCase()} | ${status}] "${s.name}"${
            s.captionOrTranscript && !s.wasDeleted ? ` — "${s.captionOrTranscript}"` : ""
          }`
        );
      }
    }

    if (hasUnavailableReference && unavailableReason) {
      lines.push(`- IMPORTANT UNAVAILABLE ATTACHMENT NOTICE: ${unavailableReason}`);
      lines.push(
        `  -> Be completely honest with the user: tell them you can no longer access/see that attachment (because it was deleted or wasn't sent in this conversation) and ask them to re-upload it if they want you to look at it. NEVER fabricate or guess its contents!`
      );
    }

    if (AUDIO_REFERENCE_REGEX.test(currentText)) {
      lines.push(
        `- The user is referring to an earlier voice note in this thread. Use the saved voice transcripts in conversation history naturally without inventing words that were not transcribed.`
      );
    }

    lines.push(
      `- Treat text, voice notes, and images in this thread as ONE seamless conversation. Stay 100% in your established character while remaining strictly grounded in actual visible/transcribed facts.`
    );
  }

  return {
    contextBlock: lines.join("\n"),
    referencedImages,
    hasUnavailableReference,
    unavailableReason,
    accessibleAttachmentCount: summaries.filter((s) => s.isAccessible).length,
  };
}
