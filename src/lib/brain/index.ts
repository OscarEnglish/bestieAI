import { Mood, PrismaClient } from "@prisma/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  getFastTurnContext,
  updateRelationshipState,
  getUserMemories,
  saveMessage,
  getRecentMessages,
  updateDynamicBoundary,
  getLatestWorldContexts,
  setAiReactionOnMessage,
  getConversationNoQuestionConstraint,
  setConversationNoQuestionConstraint,
} from "../db/queries";
import {
  evaluateSentimentWithGemini,
  heuristicSentimentEvaluation,
  MiddlewareEvaluation,
  SentimentPersonaContext,
} from "./sentiment";
import {
  calculateTier,
  getCooldownDurationMs,
  computeStateTransition,
  calibrateBoundaryFlag,
  applyDailyXpCap,
} from "./stateMachine";
import { extractAndSyncMemories } from "./memory";
import { assessCrisisSignal, resolvePostCrisisTurnState } from "./crisisSafety";
export { resolvePostCrisisTurnState };
import { retrieveRelevantMemories } from "./memoryRetrieval";
import { classifyNoQuestionTurn, resolveNoQuestionConstraint } from "./reasoningEngine";
import { maybeUpdateConversationSummary } from "./contextWindow";
import {
  analyzeVoiceAudioWithGemini,
  generateUnclearAudioReply,
  pruneExpiredVoiceAudio,
  VoiceAnalysisResult,
} from "./voiceAnalysis";
import {
  analyzeImagesWithGemini,
  validateImageAttachments,
  generateUnreadableImageReply,
  appendVisualContextMarker,
  VisionAnalysisResult,
} from "./visionAnalysis";
import { resolveMultimodalContext } from "./multimodalContext";
import {
  performLiveWebResearch,
  needsLiveResearch,
  getPersonaResearchStatusMessage,
} from "./webResearch";
import {
  generateMultiMessageResponses,
  generatePersonaResponse,
  generatePersonaResponseStream,
  generateInitiatedMessage,
  evolvePersonaVoice,
  BrainPersonaContext,
  ChatHistoryMessage,
  ChatAttachment,
  UserMessageItem,
  AssistantReplyItem,
  STICKER_CODES,
  generateOfflinePersonaReply,
} from "./personas";
import { loadCollectiveUpgradesForPrompt } from "./selfUpgrade";

// Re-export modular components for external consumption
export * from "./sentiment";
export * from "./stateMachine";
export * from "./memory";
export * from "./memoryRetrieval";
export * from "./characterProfiles";
export * from "./intellectualEngine";
export * from "./voiceAnalysis";
export * from "./visionAnalysis";
export * from "./multimodalContext";
export * from "./reasoningEngine";
export * from "./webResearch";
export * from "./personas";
export * from "./autonomy";
export * from "./worldFeed";
export * from "./selfUpgrade";
export * from "./contextWindow";

export interface InputMessageItem {
  content: string;
  replyToId?: string | null;
}

export interface SavedMessageItem {
  id: string;
  conversationId?: string | null;
  role: string;
  content: string;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; role: string } | null;
  timestamp: Date;
}

export interface ProcessUserTurnParams {
  userId?: string;
  personaId?: string;
  conversationId?: string | null;
  message?: string;
  messages?: Array<string | InputMessageItem>;
  replyToId?: string | null;
  userTimeZone?: string | null;
  attachment?: ChatAttachment | null;
  attachments?: ChatAttachment[] | null;
}

export interface ProcessUserTurnResult {
  conversationId: string;
  reply: string;
  replies: SavedMessageItem[];
  userMessages: SavedMessageItem[];
  aiReaction?: { messageId: string; emoji: string } | null;
  voiceAnalysis?: {
    transcript: string;
    clarity: string;
    confidence: number;
    analyzedActualAudio: boolean;
  } | null;
  visionAnalysis?: {
    imageCategory: string;
    clarity: string;
    confidence: number;
    analyzedActualImages: boolean;
    imageCount: number;
    rejectedAttachments?: Array<{ name: string; reason: string }>;
  } | null;
  multimodalContext?: {
    referencedImageCount: number;
    accessibleAttachmentCount: number;
    hasUnavailableReference: boolean;
  } | null;
  webResearch?: {
    needed: boolean;
    status: string;
    query: string;
    sourceCount: number;
  } | null;
  cooldown_reason?: string | null;
  timings?: Record<string, number>;
  relationship: {
    id: string;
    userId: string;
    personaId: string;
    friendship_score: number;
    tier: string;
    current_mood: Mood;
    cooldown_until: Date | null;
    offense_tier: number;
  };
  evaluation: MiddlewareEvaluation;
  is_locked: boolean;
  calibration?: string | null;
}

export interface ProcessProactiveCheckParams {
  userId?: string;
  personaId?: string;
}

export interface ProcessProactiveCheckResult {
  initiated: boolean;
  message?: SavedMessageItem;
  reason?: string;
  initiationType?: "FOLLOW_UP_TOPIC" | "MEMORY_RECALL" | "SPONTANEOUS_THOUGHT" | "RANDOM_QUESTION" | string;
}

/**
 * Sector 2: Main Brain Entry Point
 * Orchestrates Sentiment Evaluation, State Transitions, Fluid Boundary Calibration,
 * Multi-Message Response Generation, and Bidirectional Memory Extraction.
 */
export async function processUserTurn({
  userId,
  personaId,
  conversationId,
  message,
  messages,
  replyToId,
  userTimeZone,
  attachment,
  attachments,
}: ProcessUserTurnParams): Promise<ProcessUserTurnResult> {
  // 1. Normalize input messages
  const rawInputList: InputMessageItem[] = [];
  if (Array.isArray(messages) && messages.length > 0) {
    for (const item of messages) {
      if (typeof item === "string" && item.trim()) {
        rawInputList.push({ content: item.trim(), replyToId });
      } else if (
        item &&
        typeof item === "object" &&
        typeof item.content === "string" &&
        item.content.trim()
      ) {
        rawInputList.push({
          content: item.content.trim(),
          replyToId: item.replyToId || replyToId || null,
        });
      }
    }
  } else if (message && typeof message === "string" && message.trim()) {
    rawInputList.push({ content: message.trim(), replyToId: replyToId || null });
  }

  if (rawInputList.length === 0) {
    throw new Error("At least one valid message is required.");
  }

  // 2. Fetch User, Persona, Relationship, Memories, Upgrades in 1 parallel batch
  const tStart = performance.now();
  const tDbReadStart = performance.now();
  const {
    user,
    persona,
    relationship,
    conversation,
    userMemories,
    worldContexts,
    collectiveUpgrades,
  } = await getFastTurnContext(
    userId || "default-fallback-user",
    personaId,
    null,
    null,
    conversationId
  );
  const dbReadsMs = Math.round(performance.now() - tDbReadStart);

  const now = new Date();

  // 2b. Phase 5: Native Multimodal Voice Analysis (Speech Recognition + Vocal Delivery)
  let voiceAnalysis: VoiceAnalysisResult | null = null;
  if (attachment?.mimeType?.startsWith("audio/") && attachment.dataBase64) {
    // Enforce 7-day raw audio retention policy asynchronously
    pruneExpiredVoiceAudio(user.id).catch(() => {});

    const preVoiceHistory = (relationship.messages || []).map((m: { role: string; content: string }) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

    voiceAnalysis = await analyzeVoiceAudioWithGemini({
      dataBase64: attachment.dataBase64,
      mimeType: attachment.mimeType,
      recentHistory: preVoiceHistory,
    });

    if (voiceAnalysis.clarity === "UNINTELLIGIBLE" || !voiceAnalysis.transcript) {
      // Never fabricate responses or pollute memory from unintelligible audio
      const unclearUserMsg = await saveMessage({
        conversationId: conversation.id,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "user",
        content: "[Voice note — audio unclear]",
        replyToId: rawInputList[0]?.replyToId || null,
        attachmentType: "audio",
        attachmentName: attachment.name,
        attachmentPreview:
          attachment.dataBase64.length < 1_500_000
            ? `data:${attachment.mimeType.split(";")[0]};base64,${attachment.dataBase64}`
            : null,
        timestamp: now,
      });

      const clarificationText = generateUnclearAudioReply(persona.name);
      const clarificationReply = await saveMessage({
        conversationId: conversation.id,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "assistant",
        content: clarificationText,
        replyToId: unclearUserMsg.id,
        timestamp: new Date(now.getTime() + 400),
      });

      return {
        conversationId: conversation.id,
        reply: clarificationText,
        replies: [clarificationReply as SavedMessageItem],
        userMessages: [unclearUserMsg as SavedMessageItem],
        aiReaction: null,
        voiceAnalysis: {
          transcript: "",
          clarity: voiceAnalysis.clarity,
          confidence: voiceAnalysis.confidence,
          analyzedActualAudio: voiceAnalysis.analyzedActualAudio,
        },
        cooldown_reason: null,
        relationship: {
          id: relationship.id,
          userId: relationship.userId,
          personaId: relationship.personaId,
          friendship_score: relationship.friendship_score,
          tier: relationship.tier,
          current_mood: relationship.current_mood,
          cooldown_until: relationship.cooldown_until,
          offense_tier: relationship.offense_tier,
        },
        evaluation: heuristicSentimentEvaluation("", {
          name: persona.name,
          temperament: persona.temperament,
          base_triggers: persona.base_triggers,
          current_mood: relationship.current_mood,
          tier: relationship.tier,
          friendship_score: relationship.friendship_score,
          offense_tier: relationship.offense_tier,
          boundaries: relationship.boundaries.map((b) => ({
            topic: b.topic,
            flag_color: b.flag_color,
            notes: b.notes,
          })),
        }),
        is_locked: false,
        calibration: null,
      };
    }

    // Replace generic "Sent Voice note (00:04)" placeholder with the real spoken transcript
    // so chat history, Phase 2 relevance retrieval, and memory extraction work seamlessly!
    rawInputList[0].content = voiceAnalysis.transcript;
  }

  // 2c. Phase 6: Native Multimodal Image & Visual Intelligence (Single or Multiple Images)
  const rawAttachmentsList: ChatAttachment[] = [
    ...(Array.isArray(attachments) ? attachments : []),
    ...(attachment ? [attachment] : []),
  ].filter(Boolean);
  const rawImageAttachments = rawAttachmentsList.filter((a) => a.mimeType?.startsWith("image/"));
  const nonImageAttachment = rawAttachmentsList.find((a) => !a.mimeType?.startsWith("image/")) || null;

  let visionAnalysis: VisionAnalysisResult | null = null;
  let validatedImages: ChatAttachment[] = [];
  let rejectedImageAttachments: Array<{ name: string; reason: string }> = [];

  if (rawImageAttachments.length > 0) {
    const validation = validateImageAttachments(rawImageAttachments);
    validatedImages = validation.valid;
    rejectedImageAttachments = validation.rejected;

    if (validatedImages.length === 0) {
      const rejectReasons = rejectedImageAttachments.map((r) => `${r.name}: ${r.reason}`).join(" ");
      const rejectedUserMsg = await saveMessage({
        conversationId: conversation.id,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "user",
        content: rawInputList[0]?.content || "Sent an image",
        replyToId: rawInputList[0]?.replyToId || null,
        timestamp: now,
      });
      const honestRejectReply =
        persona.name === "AI-2"
          ? `Couldn't open that image (${rejectReasons || "unsupported or oversized file"}). Send a JPG, PNG, or WebP under 4 MB.`
          : `Ahh I couldn't open that image (${rejectReasons || "unsupported or too large"}). Try sending a JPG, PNG, or WebP under 4 MB!`;
      const savedRejectReply = await saveMessage({
        conversationId: conversation.id,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "assistant",
        content: honestRejectReply,
        replyToId: rejectedUserMsg.id,
        timestamp: new Date(now.getTime() + 400),
      });
      return {
        conversationId: conversation.id,
        reply: honestRejectReply,
        replies: [savedRejectReply as SavedMessageItem],
        userMessages: [rejectedUserMsg as SavedMessageItem],
        aiReaction: null,
        visionAnalysis: {
          imageCategory: "UNREADABLE",
          clarity: "UNREADABLE",
          confidence: 0,
          analyzedActualImages: false,
          imageCount: 0,
          rejectedAttachments: rejectedImageAttachments,
        },
        cooldown_reason: null,
        relationship: {
          id: relationship.id,
          userId: relationship.userId,
          personaId: relationship.personaId,
          friendship_score: relationship.friendship_score,
          tier: relationship.tier,
          current_mood: relationship.current_mood,
          cooldown_until: relationship.cooldown_until,
          offense_tier: relationship.offense_tier,
        },
        evaluation: heuristicSentimentEvaluation("", {
          name: persona.name,
          temperament: persona.temperament,
          base_triggers: persona.base_triggers,
          current_mood: relationship.current_mood,
          tier: relationship.tier,
          friendship_score: relationship.friendship_score,
          offense_tier: relationship.offense_tier,
          boundaries: relationship.boundaries.map((b) => ({
            topic: b.topic,
            flag_color: b.flag_color,
            notes: b.notes,
          })),
        }),
        is_locked: false,
        calibration: null,
      };
    }

    const preVisionHistory = (relationship.messages || []).map((m: { role: string; content: string }) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

    visionAnalysis = await analyzeImagesWithGemini({
      images: validatedImages.map((img) => ({
        name: img.name,
        mimeType: img.mimeType,
        dataBase64: img.dataBase64 || "",
      })),
      userPrompt: rawInputList[0]?.content || "",
      recentHistory: preVisionHistory,
    });

    if (!visionAnalysis.analyzedActualImages || visionAnalysis.clarity === "UNREADABLE") {
      const firstImg = validatedImages[0];
      const unreadablePreview =
        firstImg?.dataBase64 && firstImg.dataBase64.length < 1_500_000
          ? `data:${firstImg.mimeType};base64,${firstImg.dataBase64}`
          : null;
      const unclearImgUserMsg = await saveMessage({
        conversationId: conversation.id,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "user",
        content: rawInputList[0]?.content || `Sent ${firstImg?.name || "image"}`,
        replyToId: rawInputList[0]?.replyToId || null,
        attachmentType: "image",
        attachmentName: validatedImages.map((v) => v.name).join(", "),
        attachmentPreview: unreadablePreview,
        timestamp: now,
      });

      const honestReply = generateUnreadableImageReply(persona.name, visionAnalysis.errorNote);
      const savedHonestReply = await saveMessage({
        conversationId: conversation.id,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "assistant",
        content: honestReply,
        replyToId: unclearImgUserMsg.id,
        timestamp: new Date(now.getTime() + 400),
      });

      return {
        conversationId: conversation.id,
        reply: honestReply,
        replies: [savedHonestReply as SavedMessageItem],
        userMessages: [unclearImgUserMsg as SavedMessageItem],
        aiReaction: null,
        visionAnalysis: {
          imageCategory: visionAnalysis.imageCategory,
          clarity: visionAnalysis.clarity,
          confidence: visionAnalysis.confidence,
          analyzedActualImages: visionAnalysis.analyzedActualImages,
          imageCount: visionAnalysis.imageCount,
          rejectedAttachments: rejectedImageAttachments.length > 0 ? rejectedImageAttachments : undefined,
        },
        cooldown_reason: null,
        relationship: {
          id: relationship.id,
          userId: relationship.userId,
          personaId: relationship.personaId,
          friendship_score: relationship.friendship_score,
          tier: relationship.tier,
          current_mood: relationship.current_mood,
          cooldown_until: relationship.cooldown_until,
          offense_tier: relationship.offense_tier,
        },
        evaluation: heuristicSentimentEvaluation("", {
          name: persona.name,
          temperament: persona.temperament,
          base_triggers: persona.base_triggers,
          current_mood: relationship.current_mood,
          tier: relationship.tier,
          friendship_score: relationship.friendship_score,
          offense_tier: relationship.offense_tier,
          boundaries: relationship.boundaries.map((b) => ({
            topic: b.topic,
            flag_color: b.flag_color,
            notes: b.notes,
          })),
        }),
        is_locked: false,
        calibration: null,
      };
    }

    // Persist compact visual context marker on the user message (hidden in UI, visible to chat history & memory)
    rawInputList[0].content = appendVisualContextMarker(rawInputList[0].content, visionAnalysis);
  }

  // Build stored attachment preview (supports single image/audio OR multi-image JSON array)
  const buildStoredAttachmentPreview = (): string | null => {
    if (validatedImages.length === 1) {
      const img = validatedImages[0];
      return img.dataBase64 && img.dataBase64.length < 1_800_000
        ? `data:${img.mimeType};base64,${img.dataBase64}`
        : null;
    }
    if (validatedImages.length > 1) {
      const previews = validatedImages
        .filter((img) => img.dataBase64 && img.dataBase64.length < 750_000)
        .map((img) => `data:${img.mimeType};base64,${img.dataBase64}`);
      if (previews.length > 0) {
        return JSON.stringify(previews);
      }
      return null;
    }
    if (
      nonImageAttachment?.dataBase64 &&
      nonImageAttachment.mimeType.startsWith("audio/") &&
      nonImageAttachment.dataBase64.length < 1_500_000
    ) {
      return `data:${nonImageAttachment.mimeType};base64,${nonImageAttachment.dataBase64}`;
    }
    return null;
  };
  const primaryStoredAttachment = validatedImages[0] || nonImageAttachment || null;
  const storedAttachmentPreview = buildStoredAttachmentPreview();
  const hasAnyAttachment = validatedImages.length > 0 || Boolean(nonImageAttachment);

  // 3. Save each incoming user message individually (scoped strictly to conversation.id)
  const tSaveUserStart = performance.now();
  const savedUserMessages: SavedMessageItem[] = [];
  for (let i = 0; i < rawInputList.length; i++) {
    const raw = rawInputList[i];
    const createdUserMsg = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "user",
      content: raw.content,
      replyToId: raw.replyToId || null,
      attachmentType:
        i === 0 && primaryStoredAttachment
          ? validatedImages.length > 0
            ? "image"
            : primaryStoredAttachment.mimeType.startsWith("video/")
            ? "video"
            : primaryStoredAttachment.mimeType.startsWith("audio/")
            ? "audio"
            : "document"
          : null,
      attachmentName:
        i === 0 && primaryStoredAttachment
          ? validatedImages.length > 1
            ? validatedImages.map((v) => v.name).join(", ")
            : primaryStoredAttachment.name
          : null,
      attachmentPreview: i === 0 ? storedAttachmentPreview : null,
      timestamp: new Date(now.getTime() + i * 50),
    });
    savedUserMessages.push(createdUserMsg as SavedMessageItem);
  }
  const dbSaveUserMsgMs = Math.round(performance.now() - tSaveUserStart);

  // 4. Build Sentiment & Brain Context
  const sentimentContext: SentimentPersonaContext = {
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: relationship.current_mood,
    tier: relationship.tier,
    friendship_score: relationship.friendship_score,
    offense_tier: relationship.offense_tier,
    boundaries: relationship.boundaries.map((b) => ({
      topic: b.topic,
      flag_color: b.flag_color,
      notes: b.notes,
    })),
  };

  // 5. Evaluate Sentiment & Boundaries (use instant heuristic when sending an attachment in NEUTRAL mood to avoid 2x Gemini calls)
  const combinedText = rawInputList.map((m) => m.content).join("\n");
  const tSentStart = performance.now();
  const evaluation =
    hasAnyAttachment && relationship.current_mood === Mood.NEUTRAL
      ? heuristicSentimentEvaluation(combinedText, sentimentContext)
      : await evaluateSentimentWithGemini(combinedText, sentimentContext);
  const aiSentimentMs = Math.round(performance.now() - tSentStart);

  // 6. Compute State Transitions (Mood, Tier, Cooldown) + Daily XP Cap (max +12/day)
  const rawStateResult = computeStateTransition({
    currentMood: relationship.current_mood,
    currentFriendshipScore: relationship.friendship_score,
    currentTier: relationship.tier,
    currentCooldownUntil: relationship.cooldown_until,
    currentOffenseTier: relationship.offense_tier,
    evaluation,
    now,
  });
  const xpCapped = applyDailyXpCap({
    currentScore: relationship.friendship_score,
    rawDelta: rawStateResult.nextFriendshipScore - relationship.friendship_score,
    dailyXpGain: relationship.daily_xp_gain,
    dailyXpDate: relationship.daily_xp_date,
    now,
  });
  const crisisAssessment = assessCrisisSignal(
    savedUserMessages.map((m) => m.content).join("\n")
  );

  const stateResult = resolvePostCrisisTurnState(
    {
      ...rawStateResult,
      nextFriendshipScore: xpCapped.nextScore,
      nextTier: xpCapped.nextTier,
    },
    crisisAssessment.level,
    {
      mood: relationship.current_mood,
      cooldownUntil: relationship.cooldown_until,
      offenseTier: relationship.offense_tier,
    }
  );

  // 7. Fluid Flag Calibration (RED -> ORANGE -> YELLOW -> GREEN)
  const calibrationResult = calibrateBoundaryFlag(
    relationship.boundaries,
    evaluation,
    stateResult.nextTier
  );

  if (calibrationResult.updatedBoundary) {
    await updateDynamicBoundary(calibrationResult.updatedBoundary.id, {
      flag_color: calibrationResult.updatedBoundary.flag_color,
      interaction_count: calibrationResult.updatedBoundary.interaction_count,
      harmless_streak: calibrationResult.updatedBoundary.harmless_streak,
    });
  }

  // Build chronological chat history strictly from this conversation (already oldest -> newest)
  const recentHistory = (relationship.messages || [])
    .slice()
    .map((m: { role: string; content: string }) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

  // Retrieve ONLY relevant long-term memories for this turn (strictly user-isolated)
  // and resolve attachment-aware multimodal context strictly for THIS (userId, conversationId)
  const currentModality: "text" | "voice" | "image" | "other" =
    validatedImages.length > 0
      ? "image"
      : nonImageAttachment?.mimeType?.startsWith("audio/")
      ? "voice"
      : nonImageAttachment
      ? "other"
      : "text";

  const [relevantMemories, multimodalContext, persistedNoQuestions] = await Promise.all([
    retrieveRelevantMemories({
      userId: user.id,
      currentMessage: combinedText,
      recentHistory,
      conversationId: conversation.id,
      maxResults: 6,
    }),
    resolveMultimodalContext({
      userId: user.id,
      conversationId: conversation.id,
      currentText: combinedText,
      currentModality,
      replyToId: rawInputList[0]?.replyToId || null,
      hasFreshImagesInCurrentTurn: validatedImages.length > 0,
    }),
    getConversationNoQuestionConstraint(user.id, conversation.id),
  ]);

  const noQuestionTurnSignal = classifyNoQuestionTurn(combinedText);
  if (noQuestionTurnSignal !== "NEUTRAL") {
    try {
      await setConversationNoQuestionConstraint(
        user.id,
        conversation.id,
        noQuestionTurnSignal === "ACTIVATE"
      );
    } catch (err) {
      console.error("[NoQuestionConstraint] Failed to persist:", err);
    }
  }
  const noQuestionsActive = resolveNoQuestionConstraint(
    combinedText,
    recentHistory,
    persistedNoQuestions
  );

  // Only fresh current-turn uploaded attachments suppress live web research;
  // historical multimodal references must never silently disable web research.
  const webResearch = await performLiveWebResearch({
    message: combinedText,
    history: recentHistory,
    memories: relevantMemories.map((m) => ({ category: m.category, fact: m.fact })),
    hasAttachments: hasAnyAttachment,
  });

  // 8. Construct BrainPersonaContext for Response Generation
  const brainContext: BrainPersonaContext = {
    id: persona.id,
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: stateResult.nextMood,
    tier: stateResult.nextTier,
    friendship_score: stateResult.nextFriendshipScore,
    offense_tier: stateResult.nextOffenseTier,
    cooldown_until: stateResult.nextCooldownUntil,
    boundaries: relationship.boundaries.map((b) => ({
      id: b.id,
      topic: b.topic,
      flag_color: b.flag_color,
      interaction_count: b.interaction_count,
      harmless_streak: b.harmless_streak,
      notes: b.notes,
    })),
    memories: relevantMemories.map((m) => ({
      category: m.category,
      fact: m.fact,
      certainty: m.certainty,
      previousFact: m.previousFact,
      updatedAt: m.updatedAt,
    })),
    worldContexts: worldContexts.map((w) => ({
      topic: w.topic,
      summary: w.summary,
      personaTake: w.personaTake,
    })),
    evolved_persona: relationship.evolved_persona,
    conversation_summary: conversation.summary || null,
    multimodal_context: multimodalContext.contextBlock || null,
    web_research: webResearch.needed ? webResearch : null,
    crisis_assessment: crisisAssessment,
    no_questions_active: noQuestionsActive,
    persona_nickname: relationship.persona_nickname,
    user_nickname: relationship.user_nickname || user.username || user.name,
    user_timezone: userTimeZone || null,
    user_style_summary: user.styleSummary,
    collectiveUpgrades,
  };

  // 9. Generate Multi-Message Responses
  const userMessageItems: UserMessageItem[] = savedUserMessages.map((m) => ({
    id: m.id,
    content: m.content,
    replyToId: m.replyToId,
  }));

  const tReplyStart = performance.now();
  const useSingleMultimodalPath =
    hasAnyAttachment ||
    multimodalContext.referencedImages.length > 0 ||
    multimodalContext.hasUnavailableReference;

  const assistantRepliesGenerated = useSingleMultimodalPath
    ? [
        {
          replyToId: userMessageItems[0]?.id || null,
          content: await generatePersonaResponse({
            message: userMessageItems[0]?.content || "Check this out",
            history: recentHistory,
            context: brainContext,
            evaluation,
            isLockedOut: stateResult.isLocked,
            rejectionReason: stateResult.rejectionReason,
            attachment: nonImageAttachment,
            attachments: validatedImages.length > 0 ? validatedImages : null,
            referencedImages:
              multimodalContext.referencedImages.length > 0
                ? multimodalContext.referencedImages
                : null,
            voiceAnalysis,
            visionAnalysis,
          }),
        },
      ]
    : await generateMultiMessageResponses({
        userMessages: userMessageItems,
        history: recentHistory,
        context: brainContext,
        evaluation,
        isLockedOut: stateResult.isLocked,
        rejectionReason: stateResult.rejectionReason,
      });
  const aiReplyMs = Math.round(performance.now() - tReplyStart);

  // 10. Persist Generated Assistant Replies (and parse optional [REACT:<emoji>] tag)
  const tSaveAiStart = performance.now();
  let aiReactionResult: { messageId: string; emoji: string } | null = null;
  const savedAssistantReplies: SavedMessageItem[] = [];
  for (let i = 0; i < assistantRepliesGenerated.length; i++) {
    const item = assistantRepliesGenerated[i];
    let cleanContent = item.content;

    if (i === 0) {
      const reactMatch = cleanContent.match(/^\[REACT:([^\]]+)\]\s*/i);
      if (reactMatch && reactMatch[1]) {
        const emoji = reactMatch[1].trim();
        cleanContent = cleanContent.replace(reactMatch[0], "").trim();
        const lastUserMsg = savedUserMessages[savedUserMessages.length - 1];
        if (lastUserMsg?.id) {
          await setAiReactionOnMessage(lastUserMsg.id, emoji).catch(() => {});
          aiReactionResult = { messageId: lastUserMsg.id, emoji };
        }
      }
    }

    if (!cleanContent) continue;

    const createdAssistantMsg = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "assistant",
      content: cleanContent,
      sentiment_score: evaluation.sentiment_score,
      replyToId: item.replyToId || null,
      timestamp: new Date(now.getTime() + 1000 + i * 300),
    });
    savedAssistantReplies.push(createdAssistantMsg as SavedMessageItem);
  }

  // Fallback if no reply was saved
  if (savedAssistantReplies.length === 0) {
    const fallbackText = generateOfflinePersonaReply(
      rawInputList[0]?.content || "...",
      brainContext,
      evaluation,
      recentHistory
    );
    const fallbackMsg = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "assistant",
      content: fallbackText,
      sentiment_score: evaluation.sentiment_score,
      replyToId: rawInputList[0]?.replyToId || null,
      timestamp: new Date(now.getTime() + 1000),
    });
    savedAssistantReplies.push(fallbackMsg as SavedMessageItem);
  }

  // 11. Run Bidirectional Memory Sync, Conversation Summary & Bounded Persona Evolution in background
  const combinedReplies = savedAssistantReplies.map((r) => r.content).join(" ");
  if (crisisAssessment.level === "NONE") {
    maybeUpdateConversationSummary({
      conversationId: conversation.id,
      userId: user.id,
      personaName: relationship.persona_nickname || persona.name,
    }).catch(() => {});
    extractAndSyncMemories({
      userId: user.id,
      userMessage: combinedText,
      assistantReply: combinedReplies,
      conversationId: conversation.id,
    }).catch((err) => {
      console.error("[MemorySync] Background error:", err);
    });
  }

  evolvePersonaVoice({
    personaName: persona.name,
    coreTemperament: persona.temperament,
    currentEvolvedPersona: relationship.evolved_persona,
    tier: stateResult.nextTier,
    userMessage: combinedText,
    assistantReply: combinedReplies,
  })
    .then(async (updatedVoice) => {
      if (updatedVoice) {
        await updateRelationshipState(relationship.id, { evolved_persona: updatedVoice });
        console.log(`✨ [${persona.name}] Evolved persona voice: "${updatedVoice}"`);
      }
    })
    .catch((err) => {
      console.error("[PersonaEvolution] Background error:", err);
    });

  // 12. Update Relationship State in DB
  const dbSaveAssistantMs = Math.round(performance.now() - tSaveAiStart);
  const tStateStart = performance.now();
  const updatedRelationship = await updateRelationshipState(relationship.id, {
    friendship_score: stateResult.nextFriendshipScore,
    tier: stateResult.nextTier,
    current_mood: stateResult.nextMood,
    cooldown_until: stateResult.nextCooldownUntil,
    offense_tier: stateResult.nextOffenseTier,
    daily_xp_gain: xpCapped.nextDailyXpGain,
    daily_xp_date: xpCapped.nextDailyXpDate,
    last_user_message_at: now,
  });
  const dbUpdateStateMs = Math.round(performance.now() - tStateStart);
  const totalServerMs = Math.round(performance.now() - tStart);

  const timings = {
    dbReadsMs,
    dbSaveUserMsgMs,
    aiSentimentMs,
    aiReplyMs,
    dbSaveAssistantMs,
    dbUpdateStateMs,
    totalServerMs,
  };
  console.log("[TIMING] processUserTurn:", JSON.stringify(timings));

  return {
    conversationId: conversation.id,
    reply: savedAssistantReplies.map((r) => r.content).join("\n\n"),
    replies: savedAssistantReplies,
    userMessages: savedUserMessages,
    aiReaction: aiReactionResult,
    voiceAnalysis: voiceAnalysis
      ? {
          transcript: voiceAnalysis.transcript,
          clarity: voiceAnalysis.clarity,
          confidence: voiceAnalysis.confidence,
          analyzedActualAudio: voiceAnalysis.analyzedActualAudio,
        }
      : null,
    visionAnalysis: visionAnalysis
      ? {
          imageCategory: visionAnalysis.imageCategory,
          clarity: visionAnalysis.clarity,
          confidence: visionAnalysis.confidence,
          analyzedActualImages: visionAnalysis.analyzedActualImages,
          imageCount: visionAnalysis.imageCount,
          rejectedAttachments:
            rejectedImageAttachments.length > 0 ? rejectedImageAttachments : undefined,
        }
      : null,
    multimodalContext: {
      referencedImageCount: multimodalContext.referencedImages.length,
      accessibleAttachmentCount: multimodalContext.accessibleAttachmentCount,
      hasUnavailableReference: multimodalContext.hasUnavailableReference,
    },
    webResearch: {
      needed: webResearch.needed,
      status: webResearch.status,
      query: webResearch.query,
      sourceCount: webResearch.sources.length,
    },
    cooldown_reason: evaluation.cooldown_reason || null,
    timings,
    relationship: {
      id: updatedRelationship.id,
      userId: updatedRelationship.userId,
      personaId: updatedRelationship.personaId,
      friendship_score: updatedRelationship.friendship_score,
      tier: updatedRelationship.tier,
      current_mood: updatedRelationship.current_mood,
      cooldown_until: updatedRelationship.cooldown_until,
      offense_tier: updatedRelationship.offense_tier,
    },
    evaluation,
    is_locked: stateResult.isLocked,
    calibration: calibrationResult.notice,
  };
}

// Hot in-memory turn buffer so rapid consecutive messages always see the previous turn immediately
const recentTurnsCache = new Map<
  string,
  Array<{ role: "user" | "assistant"; content: string; ts: number }>
>();

function recordHotTurn(key: string, role: "user" | "assistant", content: string) {
  const now = Date.now();
  const list = (recentTurnsCache.get(key) || []).filter((item) => now - item.ts < 90_000);
  list.push({ role, content, ts: now });
  recentTurnsCache.set(key, list.slice(-8));
}

function mergeHotHistory(
  key: string,
  dbHistory: Array<{ role: "user" | "assistant" | "system"; content: string }>
) {
  const now = Date.now();
  const hot = (recentTurnsCache.get(key) || []).filter((item) => now - item.ts < 90_000);
  if (hot.length === 0) return dbHistory;

  const merged = [...dbHistory];
  const recentSet = new Set(dbHistory.slice(-6).map((m) => `${m.role}:${m.content}`));
  for (const item of hot) {
    const sig = `${item.role}:${item.content}`;
    if (!recentSet.has(sig)) {
      merged.push({ role: item.role, content: item.content });
      recentSet.add(sig);
    }
  }
  return merged.slice(-24);
}

/**
 * Fast Streaming Turn:
 * 1) 1 parallel DB read (getFastTurnContext) scoped strictly to conversationId
 * 2) 0ms heuristic sentiment + state check (no blocking second AI call)
 * 3) Starts saving user message IN PARALLEL with streaming AI reply
 * 4) Awaits BOTH user & assistant saves before closing SSE stream (zero lost messages on refresh!)
 */
export async function prepareStreamingTurn(params: {
  userId: string;
  email?: string | null;
  username?: string | null;
  personaId?: string;
  conversationId?: string | null;
  message: string;
  replyToId?: string | null;
  voiceCall?: boolean;
  userTimeZone?: string | null;
  simulateSearchFailure?: boolean;
  onResearchStart?: (statusText: string) => void;
}) {
  const tStart = performance.now();
  const tDbReadStart = performance.now();
  const {
    user,
    persona,
    relationship,
    conversation,
    userMemories,
    worldContexts,
    collectiveUpgrades,
  } = await getFastTurnContext(
    params.userId,
    params.personaId,
    params.email,
    params.username,
    params.conversationId
  );
  const dbReadsMs = Math.round(performance.now() - tDbReadStart);

  const now = new Date();
  // Scope hot turn buffer strictly to (user, conversation) so different conversations NEVER leak
  const hotKey = `${user.id}:${conversation.id}`;

  // relationship.messages is ALREADY in chronological order (oldest -> newest) from getFastTurnContext!
  const dbHistory = (relationship.messages || []).map((m: { role: string; content: string }) => ({
    role: m.role as "user" | "assistant" | "system",
    content: m.content,
  }));
  const recentHistory = mergeHotHistory(hotKey, dbHistory);

  // Immediately record user message in hot buffer AND fire DB save in parallel with Gemini!
  recordHotTurn(hotKey, "user", params.message);
  const userMsgSavePromise = saveMessage({
    conversationId: conversation.id,
    relationshipStateId: relationship.id,
    userId: user.id,
    personaId: persona.id,
    role: "user",
    content: params.message,
    replyToId: params.replyToId || null,
    timestamp: now,
  }).catch((err) => {
    console.error("[StreamingTurn] Failed to save user message:", err);
    return null;
  });

  const sentimentContext: SentimentPersonaContext = {
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: relationship.current_mood,
    tier: relationship.tier,
    friendship_score: relationship.friendship_score,
    offense_tier: relationship.offense_tier,
    boundaries: relationship.boundaries.map((b) => ({
      topic: b.topic,
      flag_color: b.flag_color,
      notes: b.notes,
    })),
  };

  // Instant 0ms evaluation for fast streaming start
  const crisisAssessment = assessCrisisSignal(params.message, recentHistory);
  const evaluation = heuristicSentimentEvaluation(params.message, sentimentContext);
  const stateResult = computeStateTransition({
    currentMood: relationship.current_mood,
    currentFriendshipScore: relationship.friendship_score,
    currentTier: relationship.tier,
    currentCooldownUntil: relationship.cooldown_until,
    currentOffenseTier: relationship.offense_tier,
    evaluation,
    now,
  });
  if (crisisAssessment.level === "ACUTE") {
    stateResult.isLocked = false;
    stateResult.rejectionReason = undefined;
  }

  // Retrieve ONLY relevant long-term memories + attachment-aware multimodal context for this streaming turn
  const [relevantMemories, multimodalContext, persistedNoQuestions] = await Promise.all([
    retrieveRelevantMemories({
      userId: user.id,
      currentMessage: params.message,
      recentHistory,
      conversationId: conversation.id,
      maxResults: 6,
    }),
    resolveMultimodalContext({
      userId: user.id,
      conversationId: conversation.id,
      currentText: params.message,
      currentModality: "text",
      replyToId: params.replyToId || null,
      hasFreshImagesInCurrentTurn: false,
    }),
    getConversationNoQuestionConstraint(user.id, conversation.id),
  ]);

  const noQuestionTurnSignal = classifyNoQuestionTurn(params.message);
  const noQuestionsActive = resolveNoQuestionConstraint(
    params.message,
    recentHistory,
    persistedNoQuestions
  );

  // Streaming turns have no fresh current-turn uploaded attachments;
  // historical multimodalContext.referencedImages must NOT disable live web research.
  if (
    params.onResearchStart &&
    needsLiveResearch({
      message: params.message,
      history: recentHistory,
      hasAttachments: false,
    })
  ) {
    params.onResearchStart(getPersonaResearchStatusMessage(persona.name));
  }

  const webResearch = await performLiveWebResearch({
    message: params.message,
    history: recentHistory,
    memories: relevantMemories.map((m) => ({ category: m.category, fact: m.fact })),
    hasAttachments: false,
    simulateFailure: Boolean(params.simulateSearchFailure),
  });

  const brainContext: BrainPersonaContext = {
    id: persona.id,
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: stateResult.nextMood,
    tier: stateResult.nextTier,
    friendship_score: stateResult.nextFriendshipScore,
    offense_tier: stateResult.nextOffenseTier,
    cooldown_until: stateResult.nextCooldownUntil,
    boundaries: relationship.boundaries.map((b) => ({
      id: b.id,
      topic: b.topic,
      flag_color: b.flag_color,
      interaction_count: b.interaction_count,
      harmless_streak: b.harmless_streak,
      notes: b.notes,
    })),
    memories: relevantMemories.map((m) => ({
      category: m.category,
      fact: m.fact,
      certainty: m.certainty,
      previousFact: m.previousFact,
      updatedAt: m.updatedAt,
    })),
    worldContexts: worldContexts.map((w) => ({
      topic: w.topic,
      summary: w.summary,
      personaTake: w.personaTake,
    })),
    evolved_persona: relationship.evolved_persona,
    conversation_summary: conversation.summary || null,
    multimodal_context: multimodalContext.contextBlock || null,
    web_research: webResearch.needed ? webResearch : null,
    crisis_assessment: crisisAssessment,
    no_questions_active: noQuestionsActive,
    persona_nickname: relationship.persona_nickname,
    user_nickname: relationship.user_nickname || user.username || user.name,
    user_timezone: params.userTimeZone || null,
    user_style_summary: user.styleSummary,
    collectiveUpgrades,
  };

  const modelInputMessage = params.voiceCall
    ? `[LIVE VOICE CALL: Reply like a real phone call — 1 to 2 short spoken sentences max (~25 words), natural tone, no lists or markdown.]\n${params.message}`
    : params.message;

  const tokenStream = generatePersonaResponseStream({
    message: modelInputMessage,
    history: recentHistory,
    context: brainContext,
    evaluation,
    isLockedOut: stateResult.isLocked,
    rejectionReason: stateResult.rejectionReason,
    referencedImages:
      multimodalContext.referencedImages.length > 0
        ? multimodalContext.referencedImages
        : null,
  });

  return {
    tStart,
    dbReadsMs,
    hotKey,
    user,
    persona,
    relationship,
    conversation,
    sentimentContext,
    evaluation,
    stateResult,
    now,
    userMsgSavePromise,
    tokenStream,
    webResearch,
    noQuestionTurnSignal,
  };
}

/**
 * Awaits BOTH user and assistant message persistence BEFORE closing the SSE stream
 * so refreshing immediately after a reply never loses messages or breaks message IDs.
 */
export async function finalizeStreamingMessages(params: {
  prepared: Awaited<ReturnType<typeof prepareStreamingTurn>>;
  fullReplyText: string;
}): Promise<{
  savedUserMessageId: string | null;
  savedAssistantMessageId: string | null;
  cleanReply: string;
  aiReactionEmoji: string | null;
  cooldownClearedByReply: boolean;
}> {
  const { prepared, fullReplyText } = params;
  const { user, persona, relationship, conversation, now, hotKey, userMsgSavePromise } = prepared;

  let cleanReply = fullReplyText.trim();
  let aiReactionEmoji: string | null = null;
  const reactMatch = cleanReply.match(/^\[REACT:([^\]]+)\]\s*/i);
  if (reactMatch && reactMatch[1]) {
    aiReactionEmoji = reactMatch[1].trim();
    cleanReply = cleanReply.replace(reactMatch[0], "").trim();
  }

  // If the AI itself explicitly forgave/de-escalated in its reply, clear the cooldown immediately!
  const replyIndicatesForgiveness =
    prepared.stateResult.isLocked &&
    /\b(we(?:'re| are)? good|we good now|apology accepted|all good|we'?re cool|let'?s move on|no wahala|forgive you|fine,?\s*whatever\.?\s*i'?m here)\b/i.test(
      cleanReply
    );

  if (replyIndicatesForgiveness) {
    prepared.stateResult.isLocked = false;
    prepared.stateResult.nextMood = Mood.NEUTRAL;
    prepared.stateResult.nextCooldownUntil = null;
    prepared.stateResult.nextOffenseTier = 0;
    await updateRelationshipState(relationship.id, {
      current_mood: Mood.NEUTRAL,
      cooldown_until: null,
      offense_tier: 0,
    }).catch(() => {});
  }

  if (cleanReply) {
    recordHotTurn(hotKey, "assistant", cleanReply);
  }

  const savedUserMsg = await userMsgSavePromise;

  if (aiReactionEmoji && savedUserMsg?.id) {
    await setAiReactionOnMessage(savedUserMsg.id, aiReactionEmoji).catch(() => {});
  }

  let savedAssistantMsg: { id: string } | null = null;
  if (cleanReply) {
    savedAssistantMsg = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "assistant",
      content: cleanReply,
      sentiment_score: prepared.evaluation.sentiment_score,
      replyToId: savedUserMsg?.id || null,
      timestamp: new Date(now.getTime() + 500),
    });
  }

  return {
    savedUserMessageId: savedUserMsg?.id || null,
    savedAssistantMessageId: savedAssistantMsg?.id || null,
    cleanReply,
    aiReactionEmoji,
    cooldownClearedByReply: replyIndicatesForgiveness,
  };
}

export async function persistStreamingTurnAfterReply(params: {
  prepared: Awaited<ReturnType<typeof prepareStreamingTurn>>;
  userMessageText: string;
  replyToId?: string | null;
  fullReplyText: string;
  messagesAlreadySaved?: boolean;
}) {
  const { prepared, userMessageText, fullReplyText, messagesAlreadySaved } = params;
  const { user, persona, relationship, conversation, sentimentContext, now } = prepared;

  let cleanReply = fullReplyText.replace(/^\[REACT:[^\]]+\]\s*/i, "").trim();

  if (!messagesAlreadySaved) {
    const finalized = await finalizeStreamingMessages({ prepared, fullReplyText });
    cleanReply = finalized.cleanReply;
  }

  const finalEval = await evaluateSentimentWithGemini(userMessageText, sentimentContext).catch(
    () => prepared.evaluation
  );
  // If the streaming turn already cleared the cooldown (via apology, banter clarification, or AI forgiveness),
  // prevent background sentiment re-evaluation from re-locking the user unless it was severe abuse (tier 3).
  const unlockedDuringTurn =
    relationship.current_mood === Mood.ANGRY &&
    !prepared.stateResult.isLocked &&
    finalEval.offense_tier < 3;

  const rawFinalState = computeStateTransition({
    currentMood: unlockedDuringTurn ? Mood.NEUTRAL : relationship.current_mood,
    currentFriendshipScore: relationship.friendship_score,
    currentTier: relationship.tier,
    currentCooldownUntil: unlockedDuringTurn ? null : relationship.cooldown_until,
    currentOffenseTier: unlockedDuringTurn ? 0 : relationship.offense_tier,
    evaluation: unlockedDuringTurn
      ? { ...finalEval, offense_tier: 0, is_malicious: false }
      : finalEval,
    now,
  });
  const streamXp = applyDailyXpCap({
    currentScore: relationship.friendship_score,
    rawDelta: rawFinalState.nextFriendshipScore - relationship.friendship_score,
    dailyXpGain: relationship.daily_xp_gain,
    dailyXpDate: relationship.daily_xp_date,
    now,
  });
  const streamCrisis = assessCrisisSignal(userMessageText);
  const finalState = resolvePostCrisisTurnState(
    {
      ...rawFinalState,
      nextFriendshipScore: streamXp.nextScore,
      nextTier: streamXp.nextTier,
    },
    streamCrisis.level,
    {
      mood: relationship.current_mood,
      cooldownUntil: relationship.cooldown_until,
      offenseTier: relationship.offense_tier,
    }
  );

  const calibrationResult = calibrateBoundaryFlag(
    relationship.boundaries,
    finalEval,
    finalState.nextTier
  );
  if (calibrationResult.updatedBoundary) {
    await updateDynamicBoundary(calibrationResult.updatedBoundary.id, {
      flag_color: calibrationResult.updatedBoundary.flag_color,
      interaction_count: calibrationResult.updatedBoundary.interaction_count,
      harmless_streak: calibrationResult.updatedBoundary.harmless_streak,
    }).catch(() => {});
  }

  await updateRelationshipState(relationship.id, {
    friendship_score: finalState.nextFriendshipScore,
    tier: finalState.nextTier,
    current_mood: finalState.nextMood,
    cooldown_until: finalState.nextCooldownUntil,
    offense_tier: finalState.nextOffenseTier,
    daily_xp_gain: streamXp.nextDailyXpGain,
    daily_xp_date: streamXp.nextDailyXpDate,
    last_user_message_at: now,
  }).catch(() => {});

  await Promise.all([
    prepared.noQuestionTurnSignal !== "NEUTRAL"
      ? setConversationNoQuestionConstraint(
          user.id,
          conversation.id,
          prepared.noQuestionTurnSignal === "ACTIVATE"
        ).catch((err) => {
          console.error("[NoQuestionConstraint] Failed to persist:", err);
        })
      : Promise.resolve(),
    streamCrisis.level !== "NONE"
      ? Promise.resolve()
      : extractAndSyncMemories({
          userId: user.id,
          userMessage: userMessageText,
          assistantReply: cleanReply,
          conversationId: conversation.id,
        }).catch(() => {}),
    streamCrisis.level !== "NONE"
      ? Promise.resolve()
      : maybeUpdateConversationSummary({
          conversationId: conversation.id,
          userId: user.id,
          personaName: relationship.persona_nickname || persona.name,
        }).catch(() => {}),
  ]);
}

/**
 * Sector 2: Intelligent 30s Inactivity Conversation Initiation
 */
export async function processProactiveCheck({
  userId,
  personaId,
}: ProcessProactiveCheckParams): Promise<ProcessProactiveCheckResult> {
  const user = await getOrCreateDefaultUser(userId);
  const persona = await getPersonaByIdOrName(personaId);
  const relationship = await getRelationshipWithDetails(user.id, persona.id);

  const now = new Date();

  // Safeguard 1: Do not initiate if in Angry lockout cooldown
  if (
    relationship.current_mood === Mood.ANGRY &&
    relationship.cooldown_until &&
    new Date(relationship.cooldown_until) > now
  ) {
    return { initiated: false, reason: "locked_out" };
  }

  // Safeguard 2: Check the latest message in chat
  const recentMessages = await getRecentMessages(relationship.id, 10);
  const latestMessage = recentMessages[0];
  if (latestMessage) {
    const elapsedSeconds =
      (now.getTime() - new Date(latestMessage.timestamp).getTime()) / 1000;

    // Do not initiate if the last message was less than 20 seconds ago
    if (elapsedSeconds < 20) {
      return { initiated: false, reason: "recent_activity" };
    }

    // If the last message was assistant and < 90 seconds, wait for user reply
    if (latestMessage.role === "assistant" && elapsedSeconds < 90) {
      return { initiated: false, reason: "awaiting_user_reply" };
    }
  }

  // Fetch long-term memories & world contexts
  const userMemories = await getUserMemories(user.id, 10);
  const worldContexts = await getLatestWorldContexts(persona.id, 4);
  const collectiveUpgrades = await loadCollectiveUpgradesForPrompt(persona.name, 6);

  const brainContext: BrainPersonaContext = {
    id: persona.id,
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: relationship.current_mood,
    tier: relationship.tier,
    friendship_score: relationship.friendship_score,
    offense_tier: relationship.offense_tier,
    cooldown_until: relationship.cooldown_until,
    boundaries: relationship.boundaries.map((b) => ({
      id: b.id,
      topic: b.topic,
      flag_color: b.flag_color,
      interaction_count: b.interaction_count,
      harmless_streak: b.harmless_streak,
      notes: b.notes,
    })),
    memories: userMemories.map((m) => ({
      category: m.category,
      fact: m.fact,
      updatedAt: m.updatedAt,
    })),
    worldContexts: worldContexts.map((w) => ({
      topic: w.topic,
      summary: w.summary,
      personaTake: w.personaTake,
    })),
    evolved_persona: relationship.evolved_persona,
    persona_nickname: relationship.persona_nickname,
    user_nickname: relationship.user_nickname || user.username || user.name,
    user_timezone: null,
    user_style_summary: user.styleSummary,
    collectiveUpgrades,
  };

  const history: ChatHistoryMessage[] = recentMessages
    .slice()
    .reverse()
    .map((m) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

  const initiation = await generateInitiatedMessage({
    history,
    context: brainContext,
  });

  if (!initiation.shouldInitiate || !initiation.message?.trim()) {
    return { initiated: false, reason: "no_topic_to_initiate" };
  }

  const createdMsg = await saveMessage({
    relationshipStateId: relationship.id,
    userId: user.id,
    personaId: persona.id,
    role: "assistant",
    content: initiation.message.trim(),
    sentiment_score: 0.6,
    timestamp: new Date(),
  });

  return {
    initiated: true,
    message: createdMsg as SavedMessageItem,
    initiationType: initiation.initiationType,
  };
}
