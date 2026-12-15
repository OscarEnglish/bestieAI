import { Mood, PrismaClient } from "@prisma/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  updateRelationshipState,
  getUserMemories,
  saveMessage,
  getRecentMessages,
  updateDynamicBoundary,
  getLatestWorldContexts,
  setAiReactionOnMessage,
} from "../db/queries";
import {
  evaluateSentimentWithGemini,
  MiddlewareEvaluation,
  SentimentPersonaContext,
} from "./sentiment";
import {
  calculateTier,
  getCooldownDurationMs,
  computeStateTransition,
  calibrateBoundaryFlag,
} from "./stateMachine";
import { extractAndSyncMemories } from "./memory";
import {
  generateMultiMessageResponses,
  generateInitiatedMessage,
  evolvePersonaVoice,
  BrainPersonaContext,
  ChatHistoryMessage,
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
export * from "./personas";
export * from "./autonomy";
export * from "./worldFeed";
export * from "./selfUpgrade";

export interface InputMessageItem {
  content: string;
  replyToId?: string | null;
}

export interface SavedMessageItem {
  id: string;
  role: string;
  content: string;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; role: string } | null;
  timestamp: Date;
}

export interface ProcessUserTurnParams {
  userId?: string;
  personaId?: string;
  message?: string;
  messages?: Array<string | InputMessageItem>;
  replyToId?: string | null;
}

export interface ProcessUserTurnResult {
  reply: string;
  replies: SavedMessageItem[];
  userMessages: SavedMessageItem[];
  aiReaction?: { messageId: string; emoji: string } | null;
  cooldown_reason?: string | null;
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
  message,
  messages,
  replyToId,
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

  // 2. Fetch or initialize User, Persona, and RelationshipState through Sector 1 queries
  const user = await getOrCreateDefaultUser(userId);
  const persona = await getPersonaByIdOrName(personaId);
  const relationship = await getRelationshipWithDetails(user.id, persona.id);
  const userMemories = await getUserMemories(user.id, 15);
  const worldContexts = await getLatestWorldContexts(persona.id, 4);
  const collectiveUpgrades = await loadCollectiveUpgradesForPrompt(persona.name, 6);

  const now = new Date();

  // 3. Save each incoming user message individually
  const savedUserMessages: SavedMessageItem[] = [];
  for (let i = 0; i < rawInputList.length; i++) {
    const raw = rawInputList[i];
    const createdUserMsg = await saveMessage({
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "user",
      content: raw.content,
      replyToId: raw.replyToId || null,
      timestamp: new Date(now.getTime() + i * 50),
    });
    savedUserMessages.push(createdUserMsg as SavedMessageItem);
  }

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

  // 5. Evaluate Sentiment & Boundaries
  const combinedText = rawInputList.map((m) => m.content).join("\n");
  const evaluation = await evaluateSentimentWithGemini(combinedText, sentimentContext);

  // 6. Compute State Transitions (Mood, Tier, Cooldown)
  const stateResult = computeStateTransition({
    currentMood: relationship.current_mood,
    currentFriendshipScore: relationship.friendship_score,
    currentTier: relationship.tier,
    currentCooldownUntil: relationship.cooldown_until,
    currentOffenseTier: relationship.offense_tier,
    evaluation,
    now,
  });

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
    user_style_summary: user.styleSummary,
    collectiveUpgrades,
  };

  // Build chat history from recent messages
  const recentHistory = (relationship.messages || [])
    .slice()
    .map((m) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

  // 9. Generate Multi-Message Responses
  const userMessageItems: UserMessageItem[] = savedUserMessages.map((m) => ({
    id: m.id,
    content: m.content,
    replyToId: m.replyToId,
  }));

  const assistantRepliesGenerated = await generateMultiMessageResponses({
    userMessages: userMessageItems,
    history: recentHistory,
    context: brainContext,
    evaluation,
    isLockedOut: stateResult.isLocked,
    rejectionReason: stateResult.rejectionReason,
  });

  // 10. Persist Generated Assistant Replies (and parse optional [REACT:<emoji>] tag)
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

  // 11. Run Bidirectional Memory Sync & Bounded Persona Evolution asynchronously in background
  const combinedReplies = savedAssistantReplies.map((r) => r.content).join(" ");
  extractAndSyncMemories({
    userId: user.id,
    userMessage: combinedText,
    assistantReply: combinedReplies,
  }).catch((err) => {
    console.error("[MemorySync] Background error:", err);
  });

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
  const updatedRelationship = await updateRelationshipState(relationship.id, {
    friendship_score: stateResult.nextFriendshipScore,
    tier: stateResult.nextTier,
    current_mood: stateResult.nextMood,
    cooldown_until: stateResult.nextCooldownUntil,
    offense_tier: stateResult.nextOffenseTier,
  });

  return {
    reply: savedAssistantReplies.map((r) => r.content).join("\n\n"),
    replies: savedAssistantReplies,
    userMessages: savedUserMessages,
    aiReaction: aiReactionResult,
    cooldown_reason: evaluation.cooldown_reason || null,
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
