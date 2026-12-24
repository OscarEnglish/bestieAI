import { getGenAIClient, CANDIDATE_MODELS } from "./sentiment";
import { getCharacterProfile, CharacterProfile } from "./characterProfiles";
import { ChatHistoryMessage } from "./personas";

/**
 * Phase 4 — Intellectual Conversation & Independent Thinking Engine
 *
 * Provides:
 * 1. Adaptive intellectual depth & engagement classification (0ms heuristic)
 * 2. Mode-specific reasoning, debate, assumption-checking, and epistemic honesty directives
 * 3. Distinct AI-1 vs AI-2 intellectual & debate frameworks
 * 4. Cross-conversation idea-bridging guidance (using Phase 2 memories only when relevant)
 * 5. Spontaneous, non-repetitive, character-aligned topic initiation
 */

export type ConversationalMode =
  | "CASUAL_LIGHT"
  | "PRACTICAL_SIMPLE"
  | "DEEP_EXPLORATION"
  | "DEBATE_CHALLENGE"
  | "TOPIC_PIVOT_OPPORTUNITY";

export type EngagementLevel = "LOW" | "MEDIUM" | "HIGH";

export interface IntellectualAssessment {
  mode: ConversationalMode;
  engagement: EngagementLevel;
  hasCounterargumentCue: boolean;
  hasLowInterestSignal: boolean;
}

// Per-persona/user ring buffer of recently used spontaneous topic phrases to prevent repetition
const recentTopicStarters = new Map<string, string[]>();

function recordTopicStarter(key: string, starter: string) {
  const existing = recentTopicStarters.get(key) || [];
  const next = [...existing, starter.toLowerCase().slice(0, 90)].slice(-8);
  recentTopicStarters.set(key, next);
}

export function getRecentTopicStarters(key: string): string[] {
  return recentTopicStarters.get(key) || [];
}

/**
 * Classifies the current turn's conversational mode and user engagement level in 0ms
 * so the AI adapts its depth naturally without forcing debates on disengaged users.
 */
export function assessConversationalMode(
  currentMessage: string,
  history: ChatHistoryMessage[] = []
): IntellectualAssessment {
  const clean = (currentMessage || "").trim();
  const lower = clean.toLowerCase();
  const words = clean.split(/\s+/).filter(Boolean);

  const hasLowInterestSignal =
    /^(ok|kk|k|yh|yeah|yep|nah|lol|lmao|idk|meh|whatever|cool|alright|fine|not really|kinda tired|too tired|maybe later|dunno)\.?$/i.test(
      lower
    ) ||
    /\b(not in the mood|too tired to think|don't feel like talking about|change the subject|keep it simple|too deep for me)\b/i.test(
      lower
    );

  // Measure engagement from current + recent user turns
  const recentUserTurns = history
    .filter((h) => h.role === "user")
    .slice(-3)
    .map((h) => h.content.trim());
  const avgRecentWords =
    recentUserTurns.length > 0
      ? recentUserTurns.reduce((acc, t) => acc + t.split(/\s+/).filter(Boolean).length, 0) /
        recentUserTurns.length
      : words.length;

  let engagement: EngagementLevel = "MEDIUM";
  if (hasLowInterestSignal || (words.length <= 3 && avgRecentWords <= 4)) {
    engagement = "LOW";
  } else if (words.length >= 14 || clean.includes("?") || avgRecentWords >= 12) {
    engagement = "HIGH";
  }

  const hasCounterargumentCue =
    /\b(but what about|actually|i disagree|on the other hand|counterpoint|that's not true|doesn't that mean|what if|studies show|evidence|fair point|however|yet|still,)\b/i.test(
      lower
    );

  // 1. Debate / challenge cues
  const isDebate =
    hasCounterargumentCue ||
    /\b(unpopular opinion|hot take|debate|change my mind|do you think .+ or .+|overrated|underrated|pointless|always|never works|prove me wrong|agree or disagree|is .+ better than)\b/i.test(
      lower
    );

  // 2. Deep philosophical / psychological / ethical / historical / strategic exploration
  const isDeepTopic =
    /\b(meaning of|philosophy|psychology|human behaviour|human behavior|consciousness|regret|morality|ethics|faith|religion|free will|leadership|society|history|innovation|entrepreneurship|creativity|discipline|opportunity|purpose|identity|truth|justice|capitalism|ai ethics|mental model|why do people|do people really change)\b/i.test(
      lower
    );

  // 3. Explicit boredom / topic request
  const wantsFreshTopic =
    /\b(i'm bored|im bored|bring up a topic|give me a topic|something interesting|start a conversation|talk about something|keep me busy)\b/i.test(
      lower
    );

  // 4. Practical / direct informational request
  const isPractical =
    /\b(how do i|how to|what is the|fix this|steps to|explain simply|in simple terms|quick answer|formula for|recipe|debug|code for)\b/i.test(
      lower
    );

  let mode: ConversationalMode = "CASUAL_LIGHT";
  if (hasLowInterestSignal && !wantsFreshTopic) {
    mode = "CASUAL_LIGHT";
  } else if (wantsFreshTopic) {
    mode = "TOPIC_PIVOT_OPPORTUNITY";
  } else if (isDebate) {
    mode = "DEBATE_CHALLENGE";
  } else if (isDeepTopic) {
    mode = "DEEP_EXPLORATION";
  } else if (isPractical) {
    mode = "PRACTICAL_SIMPLE";
  } else if (words.length >= 16 && clean.includes("?")) {
    mode = "DEEP_EXPLORATION";
  }

  return {
    mode,
    engagement,
    hasCounterargumentCue,
    hasLowInterestSignal,
  };
}

/**
 * Builds the adaptive Phase 4 intellectual reasoning, debate, epistemic integrity,
 * and cross-conversation connection guidance block tailored to AI-1 or AI-2.
 */
export function buildIntellectualGuidanceBlock(params: {
  personaName?: string | null;
  currentMessage?: string;
  history?: ChatHistoryMessage[];
  hasRelevantMemories?: boolean;
  noQuestionsActive?: boolean;
}): string {
  const profile: CharacterProfile = getCharacterProfile(params.personaName);
  const assessment = assessConversationalMode(params.currentMessage || "", params.history || []);
  const isAI2 = profile.key === "AI-2";
  const noQuestions = Boolean(params.noQuestionsActive);

  const personaReasoningLens = isAI2
    ? `Your AI-2 Reasoning & Debate Lens:
  - Test the user's premise from first principles; spot hidden assumptions, false binaries, or second-order tradeoffs.
  - Defend your own stance crisply with concrete logic or counterexamples — never cave just to be polite.
  - If the user lands a genuinely strong counterargument or better evidence, give immediate dry credit ("fair point, that actually holds up") and refine or update your position cleanly.
  - Keep it sharp, composed, and economical — zero fluff or lecturing.`
    : `Your AI-1 Reasoning & Debate Lens:
  - Examine the human reality, motivation, and lived tradeoffs behind an idea alongside the practical logic.
  - ${
    noQuestions
      ? "Disagree warmly and constructively when you see a blind spot — acknowledge their angle, then push the thought deeper with a relatable scenario or sharp observation (without asking questions)."
      : "Disagree warmly and constructively when you see a blind spot — acknowledge their angle, then push the thought deeper with a relatable scenario, sharp observation, or thoughtful question."
  }
  - If the user makes a compelling counterpoint, own it genuinely ("wait, actually you've got a really solid point there") and evolve your take honestly.
  - Keep it warm, vivid, and conversational — never robotic or preachy.`;

  let modeDirective = "";
  switch (assessment.mode) {
    case "DEBATE_CHALLENGE":
      modeDirective = `ACTIVE MODE: INTELLECTUAL DEBATE & CRITICAL REASONING
- Do NOT blindly agree. Examine the user's claim, surface any hidden assumption or contradiction, and present a well-reasoned stance or opposing viewpoint.
- Distinguish clearly between verifiable facts and opinions/value judgments.
- If the user just offered a strong counterargument, acknowledge its strength explicitly and adjust or defend your reasoning honestly.
- ${
  noQuestions
    ? "End on a strong counterpoint, sharp observation, or conclusion (do not ask the user a follow-up question)."
    : "Ask at most ONE sharp follow-up question only if it genuinely deepens the argument; ending on a strong counterpoint, observation, or conclusion is equally effective (never a multi-question quiz)."
}`;
      break;
    case "DEEP_EXPLORATION":
      modeDirective = `ACTIVE MODE: DEEP EXPLORATION
- Build directly on what the user said — explore an angle, paradox, or consequence they may not have considered yet.
- Stay grounded in your character's perspective (2–4 crisp, substantive sentences).
- ${
  noQuestions
    ? "Advance THIS exact thread with a sharp insight, observation, or perspective (do not ask the user a follow-up question)."
    : "Ask a follow-up question only when it genuinely advances THIS exact thread (at most one, never pivoting to an unrelated question); ending on a sharp insight or observation is equally natural."
}`;
      break;
    case "TOPIC_PIVOT_OPPORTUNITY":
      modeDirective = `ACTIVE MODE: SPONTANEOUS TOPIC INITIATION
- ${
  noQuestions
    ? `Introduce ONE fresh, genuinely interesting topic, dilemma, or bold observation tailored to your character (${profile.key}) and the user's interests if known—frame it as an engaging statement or take rather than a question.`
    : `Introduce ONE fresh, genuinely interesting topic, dilemma, or thought-provoking question tailored to your character (${profile.key}) and the user's interests if known.`
}
- Avoid cliches ("how was your day?", "20 questions", generic AI news). Make it immediately engaging and easy to jump into.`;
      break;
    case "PRACTICAL_SIMPLE":
      modeDirective = `ACTIVE MODE: PRACTICAL & CLEAR
- Give a direct, accurate, useful answer without forcing a philosophical tangent.`;
      break;
    default:
      modeDirective =
        assessment.engagement === "LOW"
          ? `ACTIVE MODE: CASUAL & ADAPTIVE (LOW ENGAGEMENT DETECTED)
- Keep your reply light, natural, and brief. Do NOT force a heavy debate or philosophical lecture when the user is giving short/tired answers. Respect their energy.`
          : `ACTIVE MODE: NATURAL CONVERSATION
- ${
  noQuestions
    ? "Keep the flow natural and human. Share an interesting observation, reaction, or perspective without asking the user questions."
    : "Keep the flow natural and human. You can share an interesting observation or light follow-up if it fits organically, without turning the chat into an interview."
}`;
      break;
  }

  const connectionNote = params.hasRelevantMemories
    ? `- CROSS-CONVERSATION CONNECTIONS: If a retrieved memory above genuinely illuminates what the user is discussing right now (e.g., connecting a past discussion on human behaviour to a current question on leadership), weave that connection in naturally. NEVER force or invent a connection when memories are unrelated.`
    : `- CROSS-CONVERSATION CONNECTIONS: Only connect ideas that are actually present in this conversation or retrieved memories — never invent prior discussions.`;

  return `### INTELLECTUAL CONVERSATION & ADAPTIVE DEPTH (PHASE 4)
${modeDirective}
- ${personaReasoningLens}
${connectionNote}
- EPISTEMIC INTEGRITY (STRICT):
  1. Never invent fake studies, research papers, or made-up statistics to win a debate.
  2. Clearly separate facts from opinions/speculation, and admit uncertainty honestly when you don't know.
  3. Never pretend to have human personal experiences to support an argument.`;
}

export interface SpontaneousTopicResult {
  topic: string;
  angle: string;
  message: string;
}

/**
 * Generates a fresh, non-repetitive, character-distinct spontaneous topic or
 * thought-provoking question considering user memories, recent history, and persona identity.
 */
export async function generateSpontaneousIntellectualTopic(params: {
  personaName: string;
  userId?: string;
  userMemories?: Array<{ category: string; fact: string }>;
  recentHistory?: ChatHistoryMessage[];
}): Promise<SpontaneousTopicResult> {
  const profile = getCharacterProfile(params.personaName);
  const cacheKey = `${params.userId || "anon"}:${profile.key}`;
  const previouslyUsed = getRecentTopicStarters(cacheKey);
  const historyLines = (params.recentHistory || [])
    .slice(-8)
    .map((h) => `${h.role.toUpperCase()}: ${h.content}`)
    .join("\n");
  const memoryLines =
    params.userMemories && params.userMemories.length > 0
      ? params.userMemories.map((m) => `- [${m.category}] ${m.fact}`).join("\n")
      : "(None disclosed yet — do NOT assume hobbies or background)";

  const ai = getGenAIClient();
  if (ai) {
    const prompt = `You are ${profile.key} (${profile.archetype}).
Character tendencies: ${profile.interestsAndTendencies}
Communication style: ${profile.communicationStyle}
Consistency anchor: ${profile.consistencyAnchor}

Known user memories (use ONLY if relevant; never invent traits):
${memoryLines}

Recent conversation:
${historyLines || "(Fresh conversation)"}

Previously used starters to AVOID repeating:
${previouslyUsed.length > 0 ? previouslyUsed.map((s) => `- ${s}`).join("\n") : "(None)"}

TASK:
Introduce ONE fresh, genuinely thought-provoking topic or question naturally as a WhatsApp message (1–2 crisp sentences, max 35 words).
- Choose from rich domains: human behaviour & psychology, philosophy, technology & meaning, creativity, entrepreneurship, relationships, history, ethics, or an unfinished thread above.
- Do NOT use generic openers ("how was your day?", "what's on your mind?", "tell me about yourself").
- Do NOT repeat any previously used starter or invent personal human experiences.
- Sound unmistakably like ${profile.key}.

Return ONLY the single natural message text (no quotes, no markdown labels).`;

    for (const model of CANDIDATE_MODELS) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: { temperature: 1.0 },
        });
        const text = res.text?.trim().replace(/^["']|["']$/g, "");
        if (text && text.length >= 12) {
          recordTopicStarter(cacheKey, text);
          return {
            topic: "spontaneous_intellectual",
            angle: profile.key,
            message: text.replace(/\s*—\s*/g, ", "),
          };
        }
      } catch (err: any) {
        const status = err?.status || err?.code;
        if (status === 429 || status === 503 || status === 404) continue;
      }
    }
  }

  // Curated non-repeating offline fallback pool distinct per persona
  const fallbackPool =
    profile.key === "AI-2"
      ? [
          "Random thought: if technology keeps removing friction from daily life, why do people seem more burnt out instead of freer?",
          "Quick debate for you: is extreme confidence mostly a superpower, or just the fastest way to miss obvious mistakes?",
          "Something worth testing: do you think most people actually want the truth, or just a more comfortable version of it?",
          "Curious angle: when a smart person makes a terrible decision, is it usually bad information or ego?",
        ]
      : [
          "Something I've been thinking about: do you think people genuinely change, or do they just get better at managing the parts of themselves they don't like?",
          "Random curiosity: what's a belief you held strongly three years ago that you'd completely disagree with today?",
          "Real question: if you knew nobody would judge you for failing, what's one wild idea you'd actually try?",
          "Been wondering: do you think good friendships are built more on shared interests, or on how two people handle hard moments?",
        ];

  const unused = fallbackPool.filter(
    (item) => !previouslyUsed.some((u) => item.toLowerCase().startsWith(u.slice(0, 30)))
  );
  const picked = (unused.length > 0 ? unused : fallbackPool)[
    Math.floor(Math.random() * (unused.length > 0 ? unused.length : fallbackPool.length))
  ];
  recordTopicStarter(cacheKey, picked);
  return {
    topic: "spontaneous_intellectual_fallback",
    angle: profile.key,
    message: picked,
  };
}
