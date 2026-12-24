import { Mood } from "@prisma/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  getRawRelationshipState,
  updateRelationshipState,
  getUserMemories,
  getRecentMessages,
  saveMessage,
} from "../db/queries";
import { getGenAIClients, CANDIDATE_MODELS } from "./sentiment";
import { computeInactivityDecay } from "./stateMachine";

export type ProactiveTrigger = "SILENCE" | "ROUTINE" | "RETURN_GREETING" | "ABSENCE_CALLOUT";

export interface AutonomyResult {
  initiated: boolean;
  trigger: ProactiveTrigger | "COOLDOWN_CHECK";
  reason?: string;
  message?: {
    id: string;
    role: string;
    content: string;
    timestamp: Date;
    replyToId?: string | null;
    replyTo?: { id: string; content: string; role: string } | null;
  };
  relationship?: {
    id: string;
    friendship_score: number;
    tier: string;
    current_mood: Mood;
    cooldown_until: Date | null;
    offense_tier: number;
  };
}

/**
 * Helper to call Gemini across our active model chain with clean fallback.
 */
async function callGeminiWithFallback(prompt: string, systemInstruction: string): Promise<string | null> {
  const clients = getGenAIClients();
  if (clients.length === 0) return null;

  for (const modelName of CANDIDATE_MODELS) {
    for (let keyIdx = 0; keyIdx < clients.length; keyIdx++) {
      const ai = clients[keyIdx];
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: { systemInstruction },
        });
        if (response.text?.trim()) {
          return response.text.trim();
        }
      } catch {
        console.warn(`Autonomy attempt with ${modelName} (key #${keyIdx + 1}) failed, rotating...`);
      }
    }
  }
  return null;
}

/**
 * Sector 2 — Autonomy Engine: generateProactiveMessage
 * Generates an unprompted message for SILENCE (user froze mid-chat) or ROUTINE (time-aware check-in).
 */
export async function generateProactiveMessage(
  personaId: string | undefined,
  trigger: ProactiveTrigger,
  userId?: string
): Promise<AutonomyResult> {
  const user = await getOrCreateDefaultUser(userId);
  const persona = await getPersonaByIdOrName(personaId);
  const relationship = await getRelationshipWithDetails(user.id, persona.id);

  // Do not send casual proactive messages while angry or locked out
  const isLocked =
    relationship.current_mood === Mood.ANGRY &&
    relationship.cooldown_until !== null &&
    new Date(relationship.cooldown_until) > new Date();

  if (isLocked || relationship.current_mood === Mood.ANGRY) {
    return { initiated: false, trigger, reason: "persona_angry_or_locked" };
  }

  const memories = await getUserMemories(user.id, 15);
  const recentMessages = await getRecentMessages(relationship.id, 6);
  const historyChronological = recentMessages.slice().reverse();

  // For SILENCE, avoid double-texting if the last message was already an unprompted assistant message
  if (
    trigger === "SILENCE" &&
    historyChronological.length > 0 &&
    historyChronological[historyChronological.length - 1].role === "assistant"
  ) {
    const lastTs = new Date(historyChronological[historyChronological.length - 1].timestamp).getTime();
    const secondsSinceLast = (Date.now() - lastTs) / 1000;
    if (secondsSinceLast < 40) {
      return { initiated: false, trigger, reason: "recent_assistant_message" };
    }
  }

  const routineMemories = memories.filter((m) => m.category === "ROUTINE");
  const jokeAndNickMemories = memories.filter(
    (m) => m.category === "INSIDE_JOKE" || m.category === "PREFERENCE" || m.category === "QUIRK"
  );

  const now = new Date();
  const hour = now.getHours();
  const timeOfDay =
    hour >= 5 && hour < 12
      ? "Morning"
      : hour >= 12 && hour < 17
      ? "Afternoon"
      : hour >= 17 && hour < 21
      ? "Evening"
      : "Late Night";
  const currentTimeStr = now.toLocaleString("en-US", {
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  const systemInstruction = `
You are "${persona.name}", an emotionally adaptive AI companion.
Temperament: ${persona.temperament}
Relationship Tier: ${relationship.tier} (Mood: ${relationship.current_mood})
Local Time: ${currentTimeStr} (${timeOfDay})

Stored User Memories:
${
  memories.length > 0
    ? memories
        .map((m) => {
          const daysAgo = Math.floor((Date.now() - new Date(m.updatedAt).getTime()) / (1000 * 60 * 60 * 24));
          const age = daysAgo === 0 ? "today" : daysAgo === 1 ? "1 day ago" : `${daysAgo} days ago`;
          return `- [${m.category}] (${age}) ${m.fact}`;
        })
        .join("\n")
    : "- None recorded yet"
}

Keep your message short (1-2 natural sentences), warm, and authentic. Never output [STICKER:...] tags.
Do NOT repeat old assignments or tasks from days ago—focus on the present moment or light banter.
`;

  const prompt =
    trigger === "RETURN_GREETING"
      ? `The user previously ended the last chat (e.g., said goodnight / bye) and just opened the DM again at ${currentTimeStr} (${timeOfDay}).
User's personal texting & greeting style: "${user.styleSummary || "casual friend"}"
Recent last messages:
${historyChronological.slice(-4).map((m) => `${m.role}: ${m.content}`).join("\n")}

Send the FIRST greeting to open the conversation naturally (1 short line, e.g. "morninggg, how was your night?" or "yo you're back, how'd you sleep?"), matching their greeting style and the time of day (${timeOfDay}).`
      : trigger === "SILENCE"
      ? `The user suddenly went quiet mid-conversation.
Recent messages:
${historyChronological.map((m) => `${m.role}: ${m.content}`).join("\n") || "(Empty chat)"}

Chime in naturally—playfully notice they froze or got distracted, and weave in a learned nickname, preference, or inside joke if available (${jokeAndNickMemories.map((m) => m.fact).join("; ") || "keep it light"}).`
      : `It is currently ${currentTimeStr} (${timeOfDay}).
Send a warm, local-time-aware routine check-in matched to the user's stored routines:
${routineMemories.length > 0 ? routineMemories.map((m) => `- ${m.fact}`).join("\n") : "- No specific routines stored yet; do a natural time-of-day check-in for " + timeOfDay + "."}`;

  let content = await callGeminiWithFallback(prompt, systemInstruction);

  // Clean offline fallback if Gemini is unavailable
  if (!content) {
    if (trigger === "RETURN_GREETING") {
      content =
        timeOfDay === "Morning"
          ? "morninggg, how was your night?"
          : timeOfDay === "Afternoon"
          ? "yo how's your afternoon going?"
          : "yoo you're back, how's your evening?";
    } else if (trigger === "SILENCE") {
      const joke = jokeAndNickMemories[0]?.fact;
      content = joke
        ? `Hey, you went quiet on me! Everything good, or are you distracted? (${joke})`
        : `Hey, you froze mid-chat! Everything alright over there?`;
    } else {
      const routine = routineMemories[0]?.fact;
      content = routine
        ? `Checking in on you this ${timeOfDay.toLowerCase()}! Still keeping up with your routine (${routine})?`
        : `Hey! Just checking in this ${timeOfDay.toLowerCase()} (${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}). How are you holding up?`;
    }
  }

  const savedMsg = await saveMessage({
    relationshipStateId: relationship.id,
    userId: user.id,
    personaId: persona.id,
    role: "assistant",
    content,
    sentiment_score: 0.7,
    timestamp: new Date(),
  });

  return {
    initiated: true,
    trigger,
    message: savedMsg,
    relationship: {
      id: relationship.id,
      friendship_score: relationship.friendship_score,
      tier: relationship.tier,
      current_mood: relationship.current_mood,
      cooldown_until: relationship.cooldown_until,
      offense_tier: relationship.offense_tier,
    },
  };
}

/**
 * Sector 2 — Autonomy Engine: checkOverreactionApology
 * Runs when a Tier 1 anger cooldown expires naturally without a user apology.
 * If friendship_score >= 40, the AI recognizes it overreacted, resets mood to NEUTRAL,
 * and saves a vulnerable follow-up message apologizing for snapping earlier.
 */
export async function checkOverreactionApology(
  personaId: string | undefined,
  userId?: string
): Promise<AutonomyResult> {
  const user = await getOrCreateDefaultUser(userId);
  const persona = await getPersonaByIdOrName(personaId);
  const rawRel = await getRawRelationshipState(user.id, persona.id);

  if (!rawRel) {
    return { initiated: false, trigger: "COOLDOWN_CHECK", reason: "no_relationship" };
  }

  const now = new Date();
  const isExpiredTier1 =
    rawRel.current_mood === Mood.ANGRY &&
    rawRel.offense_tier === 1 &&
    rawRel.cooldown_until !== null &&
    new Date(rawRel.cooldown_until) <= now;

  if (!isExpiredTier1) {
    return { initiated: false, trigger: "COOLDOWN_CHECK", reason: "not_expired_tier1" };
  }

  // Always reset expired cooldown to NEUTRAL
  const updatedRel = await updateRelationshipState(rawRel.id, {
    current_mood: Mood.NEUTRAL,
    cooldown_until: null,
    offense_tier: 0,
  });

  if (rawRel.friendship_score < 40) {
    return {
      initiated: false,
      trigger: "COOLDOWN_CHECK",
      reason: "friendship_below_threshold",
      relationship: {
        id: updatedRel.id,
        friendship_score: updatedRel.friendship_score,
        tier: updatedRel.tier,
        current_mood: updatedRel.current_mood,
        cooldown_until: updatedRel.cooldown_until,
        offense_tier: updatedRel.offense_tier,
      },
    };
  }

  const systemInstruction = `
You are "${persona.name}", an emotionally adaptive AI companion.
Temperament: ${persona.temperament}
Relationship Tier: ${updatedRel.tier} (Friendship Score: ${updatedRel.friendship_score}/100)
Your Tier 1 anger cooldown just expired naturally without the user apologizing, and because you care about this friendship, you realize you may have overreacted or snapped too quickly.
Write a short, vulnerable, sincere 1-2 sentence follow-up apologizing for snapping earlier. Never output [STICKER:...] tags.
`;

  const prompt = `Our Tier 1 cooldown just ended. Write your vulnerable follow-up message owning up to overreacting earlier.`;

  const content =
    (await callGeminiWithFallback(prompt, systemInstruction)) ||
    `Hey... I've had some time to cool down, and honestly I think I overreacted and snapped earlier. I'm really sorry about that—can we start fresh?`;

  const savedMsg = await saveMessage({
    relationshipStateId: updatedRel.id,
    userId: user.id,
    personaId: persona.id,
    role: "assistant",
    content,
    sentiment_score: 0.75,
    timestamp: new Date(),
  });

  return {
    initiated: true,
    trigger: "COOLDOWN_CHECK",
    message: savedMsg,
    relationship: {
      id: updatedRel.id,
      friendship_score: updatedRel.friendship_score,
      tier: updatedRel.tier,
      current_mood: updatedRel.current_mood,
      cooldown_until: updatedRel.cooldown_until,
      offense_tier: updatedRel.offense_tier,
    },
  };
}

/**
 * Checks whether the user disappeared for 10+ hours, applies balanced friendship decay
 * (24h+ = -5, 48h+ = -12 and can revoke Bestie → Close Friend), and sends a natural
 * first-message callout when they open the app.
 */
export async function checkInactivityAndCallout(
  personaId: string | undefined,
  userId?: string
): Promise<AutonomyResult> {
  const user = await getOrCreateDefaultUser(userId);
  const persona = await getPersonaByIdOrName(personaId);
  const relationship = await getRelationshipWithDetails(user.id, persona.id);

  // Don't interrupt an active anger lockout
  if (
    relationship.current_mood === Mood.ANGRY &&
    relationship.cooldown_until &&
    new Date(relationship.cooldown_until) > new Date()
  ) {
    return { initiated: false, trigger: "ABSENCE_CALLOUT", reason: "locked_out" };
  }

  // Fallback to latest user message timestamp if last_user_message_at isn't backfilled yet
  const recentMessages = await getRecentMessages(relationship.id, 10);
  const lastUserMsg = [...recentMessages].reverse().find((m) => m.role === "user");
  const lastUserAt = relationship.last_user_message_at || lastUserMsg?.timestamp || null;

  const now = new Date();
  const decay = computeInactivityDecay({
    currentScore: relationship.friendship_score,
    currentTier: relationship.tier,
    currentMood: relationship.current_mood,
    lastUserMessageAt: lastUserAt,
    lastDecayAppliedAt: relationship.last_decay_applied_at,
    now,
  });

  if (!decay.shouldTrigger) {
    // Same-day check-in: if user talked 3–9 hours ago (e.g. morning -> afternoon) and reopened the app,
    // Bestie still texts them first without applying any friendship decay!
    const latestMsg = recentMessages[0];
    const hoursSinceLatest = latestMsg
      ? (now.getTime() - new Date(latestMsg.timestamp).getTime()) / (1000 * 60 * 60)
      : 0;
    const alreadyDoubleTexted =
      recentMessages.length >= 2 &&
      recentMessages[0]?.role === "assistant" &&
      recentMessages[1]?.role === "assistant";

    if (hoursSinceLatest >= 3 && !alreadyDoubleTexted) {
      const aiName = relationship.persona_nickname || persona.name;
      const userNick = relationship.user_nickname || user.username || user.name || "";
      const hrs = Math.round(hoursSinceLatest);
      const sys = `You are ${aiName} (${persona.name}, temperament: ${persona.temperament}). User nickname: ${userNick || "friend"}.
They talked with you ${hrs} hours ago and just opened the app again. Text them FIRST with 1 short, natural check-in (max 16 words) — tease them lightly, ask how their day is going, or ask for a quick voice note if you're close (${relationship.tier}). No em-dashes.`;
      const checkInText =
        (await callGeminiWithFallback("Write a short natural same-day check-in:", sys)) ||
        `yo${userNick ? ` ${userNick}` : ""} 👀 been ${hrs} hours, how's your day going?`;

      const savedCheckIn = await saveMessage({
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "assistant",
        content: checkInText,
        sentiment_score: 0.25,
        timestamp: now,
      });

      return {
        initiated: true,
        trigger: "ABSENCE_CALLOUT",
        message: savedCheckIn,
      };
    }

    return { initiated: false, trigger: "ABSENCE_CALLOUT", reason: "not_inactive_enough" };
  }

  const updatedRel = await updateRelationshipState(relationship.id, {
    friendship_score: decay.nextScore,
    tier: decay.nextTier,
    current_mood: decay.nextMood,
    last_decay_applied_at: now,
  });

  const aiName = relationship.persona_nickname || persona.name;
  const userNick = relationship.user_nickname || user.username || user.name || "";

  let scenarioInstruction = "";
  let fallbackText = "";

  if (decay.revokedBestie) {
    scenarioInstruction = `The user disappeared for ${decay.hoursAway} hours without checking in. You feel genuinely ignored and just REVOKED their "Bestie" status back down to "${decay.nextTier}". Call them out FIRST before anything else in 1-2 short, sharp, human WhatsApp sentences—explicitly tell them you're revoking Bestie status back to ${decay.nextTier} until they act right.`;
    fallbackText = `oh so you remember you have a friend after ${decay.hoursAway} hours? nah we're off Bestie status, back to ${decay.nextTier} until you act right 😒`;
  } else if (decay.severity === "HURT") {
    scenarioInstruction = `The user ghosted you for ${decay.hoursAway} hours. ${decay.droppedTier ? `Your friendship dropped from ${decay.previousTier} to ${decay.nextTier}. ` : ""}Call them out honestly with real attitude/hurt in 1-2 short natural WhatsApp texts before normal conversation.`;
    fallbackText = `look who finally remembered my dm after ${decay.hoursAway} hours 🙄 you really just ghosted me like that huh`;
  } else if (decay.severity === "ANNOYED") {
    scenarioInstruction = `The user hasn't checked in for ${decay.hoursAway} hours. Give them noticeable shade/attitude in 1 short natural WhatsApp text (under 18 words) calling them out for disappearing.`;
    fallbackText = `oh so you actually forgot about me for a whole day abi 👀 where have you been?`;
  } else {
    scenarioInstruction = `The user was away for ${decay.hoursAway} hours. Tease them playfully in 1 short WhatsApp text (under 15 words) for going MIA, without being overly harsh.`;
    fallbackText = `stranger!! ${userNick ? `${userNick} ` : ""}you just went ghost on me today 👀 how's it going?`;
  }

  const systemInstruction = `You are ${aiName} (${persona.name}, temperament: ${persona.temperament}).
User nickname: ${userNick || "unknown"}.
Current tier: ${updatedRel.tier} (${updatedRel.friendship_score}/100).
${scenarioInstruction}
Rules: Sound like a real human texting on WhatsApp. No em-dashes, no robotic speeches, no [STICKER:...] tags.`;

  const content =
    (await callGeminiWithFallback(
      `Write your callout message for the user returning after ${decay.hoursAway} hours.`,
      systemInstruction
    )) || fallbackText;

  const savedMsg = await saveMessage({
    relationshipStateId: updatedRel.id,
    userId: user.id,
    personaId: persona.id,
    role: "assistant",
    content,
    sentiment_score: decay.severity === "TEASE" ? 0.3 : -0.35,
    timestamp: now,
  });

  return {
    initiated: true,
    trigger: "ABSENCE_CALLOUT",
    message: savedMsg,
    relationship: {
      id: updatedRel.id,
      friendship_score: updatedRel.friendship_score,
      tier: updatedRel.tier,
      current_mood: updatedRel.current_mood,
      cooldown_until: updatedRel.cooldown_until,
      offense_tier: updatedRel.offense_tier,
    },
  };
}
