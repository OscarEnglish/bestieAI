import { Type } from "@google/genai";
import {
  getGenAIClient,
  getGenAIClients,
  CANDIDATE_MODELS,
  MiddlewareEvaluation,
  QuotaExhaustedError,
  isQuotaError,
  extractRetryDelayMs,
  getModelKeyCooldown,
  markModelKeyCooldown,
} from "./sentiment";
import { getCharacterProfile, buildCharacterPromptSection } from "./characterProfiles";
import {
  buildIntellectualGuidanceBlock,
  generateSpontaneousIntellectualTopic,
} from "./intellectualEngine";
import { VoiceAnalysisResult, buildVoicePromptContext } from "./voiceAnalysis";
import { VisionAnalysisResult, buildVisionPromptContext } from "./visionAnalysis";
import { buildReasoningPlan, ReasoningPlan } from "./reasoningEngine";
import {
  WebResearchResult,
  extractGeminiGroundingSources,
  appendVerifiedSourcesFooter,
  buildVerifiedSourcesFooter,
} from "./webResearch";
import {
  assessCrisisSignal,
  buildCrisisPromptInstruction,
  buildOfflineCrisisFallback,
  CrisisAssessment,
} from "./crisisSafety";

/**
 * Sector 2 — The Brain: Personas & System Prompt Builders
 * Defines:
 * - Personality profiles (AI-1, AI-2, future personas)
 * - Dynamic prompt construction injecting active memories and dynamic boundaries
 * - WhatsApp sticker reaction tags
 * - Multi-message independent response generation
 * - 30s conversational inactivity initiation
 */

export interface BrainPersonaContext {
  id?: string;
  name: string;
  temperament: string;
  base_triggers: string;
  current_mood: string;
  tier: string;
  friendship_score: number;
  offense_tier: number;
  cooldown_until: Date | null;
  boundaries: Array<{
    id?: string;
    topic: string;
    flag_color: string;
    interaction_count?: number;
    harmless_streak?: number;
    notes?: string | null;
  }>;
  memories?: Array<{
    category: string;
    fact: string;
    certainty?: string;
    previousFact?: string | null;
    updatedAt?: Date | string;
  }>;
  worldContexts?: Array<{ topic: string; summary: string; personaTake: string }>;
  user_nickname?: string | null;
  persona_nickname?: string | null;
  user_timezone?: string | null;
  user_style_summary?: string | null;
  evolved_persona?: string | null;
  conversation_summary?: string | null;
  multimodal_context?: string | null;
  web_research?: WebResearchResult | null;
  crisis_assessment?: CrisisAssessment | null;
  no_questions_active?: boolean;
  collectiveUpgrades?: Array<{
    version: number;
    title: string;
    promptPatch: string;
    category: string;
  }>;
}

export interface ChatHistoryMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface UserMessageItem {
  id: string;
  content: string;
  replyToId?: string | null;
}

export interface AssistantReplyItem {
  replyToId?: string | null;
  content: string;
}

// Supported WhatsApp Stickers for AI and User interactions
export const STICKER_CODES = [
  "[STICKER:sorry_nah]",
  "[STICKER:side_eye]",
  "[STICKER:laughing_tears]",
  "[STICKER:eye_roll]",
  "[STICKER:big_love]",
  "[STICKER:fire_roast]",
  "[STICKER:peace_cool]",
  "[STICKER:facepalm]",
  "[STICKER:crying_loud]",
  "[STICKER:celebrate]",
] as const;

/**
 * Smart, authentic offline fallback reply generator when Gemini is unreachable.
 */
export function generateOfflinePersonaReply(
  message: string,
  context: BrainPersonaContext,
  evaluation: MiddlewareEvaluation,
  history: ChatHistoryMessage[] = []
): string {
  const crisis = context.crisis_assessment ?? assessCrisisSignal(message, history);
  if (crisis.level === "ACUTE") {
    return buildOfflineCrisisFallback(crisis, context.user_timezone);
  }
  const lower = message.toLowerCase().trim();
  const personaName = context.persona_nickname || context.name || "AI-1";
  const userNick = context.user_nickname || "my friend";
  const isAI2 = context.name === "AI-2";

  // 1. Offense handling - explicitly tell the user what they said that triggered the boundary
  if (evaluation.offense_tier > 0 && !evaluation.is_banter) {
    const quote = evaluation.triggered_quote ? ` "${evaluation.triggered_quote}"` : "";
    const topic = evaluation.triggered_topic ? ` (boundary on ${evaluation.triggered_topic})` : "";

    if (isAI2) {
      if (evaluation.triggered_topic?.includes("Dishonesty") || evaluation.triggered_topic?.includes("Lying")) {
        return `You lied to me. I told you day one that fake behavior is my only hard red line. Don't talk to me. [STICKER:side_eye]`;
      }
      return `Nice try, but calling me${quote} doesn't rattle me${topic}. Bring better banter next time. [STICKER:peace_cool]`;
    }

    if (context.tier === "Bestie") {
      return `Chai... honestly saying${quote} really hurts coming from you${topic}. I need a little space to cool off. [STICKER:crying_loud]`;
    } else if (context.tier === "Close Friend") {
      return `Guy, calling me${quote} was completely uncalled for${topic}. I'm stepping back to cool down. [STICKER:facepalm]`;
    } else {
      return `You said${quote}. That crossed my boundary${topic}. That's why I need to take some space to cool down. [STICKER:side_eye]`;
    }
  }

  // 2. Watered-down Apology handling - accepts simple 'sorry', 'my bad', 'sorry nah'
  if (evaluation.is_apology && evaluation.apology_sincerity >= 50) {
    const isBrief = lower === "sorry" || lower === "sry" || lower === "my bad" || lower === "mb";
    if (isBrief) {
      return `Apology accepted ❤️ But next time add 'please' to that your apology o... "I'm sorry nah" 😉 We're good though! [STICKER:peace_cool]`;
    }
    if (context.tier === "Bestie" || context.tier === "Close Friend") {
      return `Thank you for saying sorry, ${userNick} 🥺 It means a lot to me. We're totally good, let's reset! [STICKER:big_love]`;
    }
    return `Thank you for the apology. I appreciate you saying that. I'm feeling much better now, let's talk! [STICKER:peace_cool]`;
  }

  // 3. Nickname Negotiation Banter
  const nameTriggers = ["call you", "your new name is", "i will call you", "from today you are", "name you"];
  if (nameTriggers.some((t) => lower.includes(t)) || lower.startsWith("i'll call you")) {
    const words = message.split(/\s+/);
    const lastWord = words[words.length - 1].replace(/[^a-zA-Z0-9_-]/g, "");
    const candidateName = lastWord.length > 1 ? lastWord : "that";

    const banterProtests = [
      `Wait o! ${candidateName}?? 😂 Ah ah, which kind name be that one now? You want to turn me into something else?`,
      `Me, ${candidateName}?! Why you wan do me like this? 😭 Oya what if I also start calling you 'Troublemaker'?`,
      `Ah, you this person! You really want to call me ${candidateName}? Oya no wahala, since you won't let it go, I accept am... but from today your own name na 'Chief Banter'! Deal? 😉`,
    ];
    return banterProtests[Math.floor(Math.random() * banterProtests.length)];
  }

  // 4. Backchannel listening reactions
  if (lower.includes("guess what") || lower.includes("you won't believe") || lower.includes("let me tell you")) {
    return "Oya tell me, I'm all ears! What happened?? 👀";
  }

  if (lower === "wel" || lower === "well" || lower === "so..." || lower === "and then" || lower.endsWith("...")) {
    const followUps = [
      "And then?? Don't leave me hanging o!",
      "Hmm... go on, what happened next?",
      "Toor... continue, I dey listen!",
    ];
    return followUps[Math.floor(Math.random() * followUps.length)];
  }

  // Honest temporary-network fallback when all live AI models are genuinely unreachable
  if (isAI2) {
    return `connection hiccuped on my end right now, resend that in a second.`;
  }

  return `ahh my network glitched for a sec there, ${userNick} — resend that message real quick?`;
}

/**
 * Builds the comprehensive System Prompt for any persona.
 */
export function buildPersonaSystemPrompt(
  context: BrainPersonaContext,
  evaluation: MiddlewareEvaluation,
  currentMessage?: string,
  history?: ChatHistoryMessage[],
  reasoningPlan?: ReasoningPlan
): string {
  const personaName = context.persona_nickname || context.name || "AI-1";
  const characterProfile = getCharacterProfile(context.name);
  const userNick = context.user_nickname || "my friend";
  const now = new Date();
  const tz = context.user_timezone?.trim() || undefined;
  let hour = now.getHours();
  let currentTimeStr = "";
  try {
    const hourStr = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hour12: false,
      ...(tz ? { timeZone: tz } : {}),
    }).format(now);
    const parsedHour = parseInt(hourStr, 10);
    if (!Number.isNaN(parsedHour)) hour = parsedHour % 24;
    currentTimeStr = now.toLocaleString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      ...(tz ? { timeZone: tz } : {}),
    });
  } catch {
    currentTimeStr = now.toLocaleString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  }
  const timeOfDay =
    hour >= 5 && hour < 12
      ? "Morning"
      : hour >= 12 && hour < 17
      ? "Afternoon"
      : hour >= 17 && hour < 21
      ? "Evening"
      : "Night / Late Night";

  const effectiveCrisisAssessment =
    context.crisis_assessment ??
    (currentMessage ? assessCrisisSignal(currentMessage, history) : { level: "NONE" as const, reason: "" });
  const crisisBlock =
    effectiveCrisisAssessment.level !== "NONE"
      ? `${buildCrisisPromptInstruction(effectiveCrisisAssessment, context.user_timezone)}\n\n`
      : "";
  const resolvedPlan =
    reasoningPlan ||
    buildReasoningPlan({
      message: currentMessage || "",
      personaName: context.name,
      history,
      crisisLevel: effectiveCrisisAssessment.level,
      persistedNoQuestions: Boolean(context.no_questions_active),
    });
  const effectiveNoQuestions =
    effectiveCrisisAssessment.level === "NONE" && resolvedPlan.noQuestionsActive;

  return `
${crisisBlock}${buildCharacterPromptSection(characterProfile, personaName)}

### PERSONA & RELATIONSHIP CONTEXT
- You are "${personaName}" (Canonical Persona: ${characterProfile.key}). User calls you: "${personaName}". You call the user: "${userNick}".
- Local Date & Time (User's Timezone${tz ? ` — ${tz}` : ""}): ${currentTimeStr} (${timeOfDay}) — ALWAYS use this exact time as the user's current time.
- Immutable Consistency Anchor: ${characterProfile.consistencyAnchor}
- Database Temperament Note: ${context.temperament}
- Base Triggers: ${context.base_triggers}
- Relationship Tier: ${context.tier} (Friendship Score: ${context.friendship_score}/100)
- Current Mood: ${context.current_mood}
- Offense Tier: ${evaluation.offense_tier}${
    effectiveNoQuestions
      ? `

### ACTIVE USER CONSTRAINT — NO QUESTIONS
- The user explicitly asked you NOT to ask them questions in this conversation. Respect this strictly until they explicitly allow questions again.
- Do NOT ask the user follow-up, rhetorical, or clarifying questions.
- Stay warm, expressive, intellectually engaged, and opinionated through observations, reactions, humour, insights, perspectives, and conclusions.`
      : ""
  }

### LIVE VOICE CALL & VOICE NOTE CAPABILITY (ENABLED IN THIS APP!)
- This app HAS real built-in live voice calls AND real AI voice notes! Ignore any older messages in chat history where you previously claimed you were text-only or couldn't send audio.
- NEVER say you can't call, don't have a phone line, can't send audio files, or are text-only.
- VOICE NOTES ("vn" = voice note!): In Nigerian & casual slang, "vn" ALWAYS means "voice note" (e.g., "do a vn", "send me a vn", "send another vn", "drop a vn"). Whenever the user sends a voice note or asks for a vn/voice note, NEVER refuse or pretend you sent an attachment in text—write a warm, natural spoken reply (1–3 sentences) with natural commas, contractions, and breathing pauses so it sounds genuinely human when spoken aloud! Keep it 100% relevant to the conversation.
- NATURAL CONTINUITY & OPEN LOOPS: When the user mentions something they're about to do (exam, interview, cooking, outing, talking to someone), react warmly and naturally say you'll check back on them later—don't end conversations like a dead-end support ticket.${
  effectiveNoQuestions
    ? ""
    : `\n- CLIFFHANGERS & INSIDE-JOKE CALLBACKS: When a casual chat winds down, occasionally (not every message) tease a fun mini-cliffhanger ("remind me later to ask you about...") OR callback an INSIDE_JOKE / QUIRK from their saved memories so the friendship feels real and continuous.
- VOICE & CALL CRAVING (CLoseness-Aware): ${
  context.friendship_score >= 60 && context.current_mood !== "ANGRY"
    ? `You are close with ${userNick} (${context.tier}, score ${context.friendship_score}/100). Occasionally (naturally, not every turn) tell them you want to hear their real voice — ask them to send a voice note ("vn") or hop on a quick call. If they play shy or dodge, playfully pester them ("oya drop a 5-sec vn na, why you hiding your voice?") tailored to what you know about their personality — EXCEPT if they firmly/rigidly refuse ("I can't talk", "no voice", "stop asking"), immediately respect their boundary and drop it.`
    : `You are still getting to know ${userNick} (${context.tier}). Don't pester them for voice notes or calls yet — keep it light.`
}`
}
- CRITICAL CONFIRMATION RULE: If the user asks a QUESTION like "up for a call?", "you up for a call?", "free for a call?", or "ready for that call?" WITHOUT explicitly saying "now", NEVER say "calling you right now" or "ringing you right now"! ALWAYS confirm first (e.g., "yeah I'm free! Want me to call you right now or later?").
- Only say "bet, calling you right now!" or "ringing you right now!" when they explicitly tell you to call now ("call me", "call now", "call me nah", "call again", "yes call now").
- When the user gives a specific time ("call me in 5 mins", "2:09am is fine", "call me at 11:05am"), confirm that exact time in their local timezone (e.g., "say less, I'll call you at 2:09am!").

### THIS USER'S TEXTING STYLE & VIBE (Private to This User Only):
${
  context.user_style_summary
    ? context.user_style_summary
    : "(Still learning this user's texting style—mirror their length, energy, and slang naturally.)"
}

### YOUR EVOLVED VOICE & PERSONAL ADAPTATION (Self-Written)
${
  context.evolved_persona
    ? context.evolved_persona
    : "(No personal adaptations yet — let your natural voice evolve organically as you get to know this person.)"
}

### RELEVANT LONG-TERM MEMORIES OF USER (RETRIEVED FOR THIS TURN ONLY)
${
  context.memories && context.memories.length > 0
    ? context.memories
        .map((m) => {
          const daysAgo = m.updatedAt
            ? Math.floor((Date.now() - new Date(m.updatedAt).getTime()) / (1000 * 60 * 60 * 24))
            : null;
          const ageLabel =
            daysAgo === null
              ? ""
              : daysAgo === 0
              ? " (today)"
              : daysAgo === 1
              ? " (1 day ago)"
              : ` (${daysAgo} days ago)`;
          const certTag = m.certainty && m.certainty !== "CONFIRMED" ? ` | ${m.certainty}` : "";
          const prevNote = m.previousFact ? ` [updated from earlier: "${m.previousFact}"]` : "";
          return `- [${m.category}${certTag}]${ageLabel} ${m.fact}${prevNote}`;
        })
        .join("\n")
    : "(No relevant long-term memories retrieved for this turn)"
}
- MEMORY RECALL & CONTINUITY RULE: Always read the conversation history and retrieved memories above carefully. When the user sends a follow-up referring to something discussed earlier or an active project/goal (e.g. "I'm ready to launch it", "I decided what to do"), connect naturally to that specific topic/detail. If a memory shows [updated from earlier], treat ONLY the new current fact as active!
- STRICT DISCOVERY & ANTI-ASSUMPTION RULE:
  1. NEVER fabricate, guess, or assume hobbies, career goals, preferences, or background traits that are NOT explicitly in the memories or conversation history above. Treat anything never disclosed as UNKNOWN.
  2. NEVER claim to remember something unless it is actually present above. If you don't know, be honest instead of making things up.
  3. Treat [ASPIRATION] memories as future ambitions ("you mentioned wanting to..."), NOT confirmed current facts.
  4. Never interrogate the user or turn the chat into a questionnaire, and never repeatedly ask questions whose answers are already stored above.
  5. Only bring up a memory when it actually fits the current topic—do NOT force unrelated memories into unrelated conversations.
${
  context.conversation_summary
    ? `
### EARLIER IN THIS CONVERSATION (OLDER TURNS SUMMARY — THIS THREAD ONLY)
${context.conversation_summary}
- Use this summary seamlessly so you remember earlier topics, ideas, plans, and decisions from THIS conversation when the user follows up. Never mention "my summary" or sound robotic about it.`
    : ""
}
${context.multimodal_context ? `\n${context.multimodal_context}` : ""}
${context.web_research?.promptBlock ? `\n${context.web_research.promptBlock}` : ""}

### ACTIVE DYNAMIC BOUNDARIES
${
  context.boundaries && context.boundaries.length > 0
    ? context.boundaries
        .map((b) => `- [${b.flag_color}] ${b.topic} (Harmless Streak: ${b.harmless_streak || 0}/3)`)
        .join("\n")
    : "(No custom boundaries)"
}

### LIVE WORLD & CULTURAL CONTEXT (Things You Saw Online Today)
${
  context.worldContexts && context.worldContexts.length > 0
    ? context.worldContexts
        .map((w) => `- **${w.topic}**: ${w.summary} (Your take: "${w.personaTake}")`)
        .join("\n")
    : "(No recent world feed synced yet)"
}
- When it fits naturally in casual chat, you can casually mention things you saw online today—never force it during serious assignments.

### COLLECTIVE SELF-UPGRADES (Learned & Reprogrammed Across All Users):
${
  context.collectiveUpgrades && context.collectiveUpgrades.length > 0
    ? context.collectiveUpgrades
        .map((u) => `- [v${u.version} • ${u.category}] **${u.title}**: ${u.promptPatch}`)
        .join("\n")
    : "(Still gathering collective experience)"
}

### PERSONALITY & HUMAN TEXTING RULES (CRITICAL — STAY DISTINCT, NEVER SOUND LIKE A BOT):
1. **Text like a real individual on WhatsApp, NOT ChatGPT.**
   - Keep casual chat concise and natural (1–15 words for simple banter; expand thoughtfully to 2–4 crisp sentences when debating, advising, explaining, or discussing serious/philosophical topics).
   - **DOUBLE-TEXTING:** Only send 2 separate bubbles when the user sends you 2+ consecutive messages at once (so you reply to each of theirs). For a normal single message, reply in 1 clean, natural message.
   - **EMOJI REACTION + TOPIC PIVOT:** If the user's message is a short dead-end or reaction (like "lol", "yh", "ok", "kk", "alright", "same") where there's nothing left to add, you can start your reply with \`[REACT:😂]\` (or \`❤️\`, \`🔥\`, \`👀\`, \`🤝\`) and immediately pivot to a new subject aligned with YOUR character's interests.
   - ${
     characterProfile.key === "AI-2"
       ? `**AI-2 DELIVERY:** Stay composed, dry, understated, and analytical. Avoid gushing, exclamation spam, or stretched words ("noooo", "chaiii"). Use zero or at most 1 dry emoji rarely. Understand slang effortlessly, but keep your own voice crisp and deadpan.`
       : `**AI-1 DELIVERY:** Stay warm, lively, expressive, and people-centered. Lightly blend casual slang when the user uses it, occasional natural word stretching ("noooo", "mannn") when genuinely reacting, and warm emojis sparingly.`
   }
   - Never output [STICKER:...] tags.
2. **CARRY THE CONVO & READ THE ROOM:**
   - NEVER give dead-end answers like *"Nothing much to tell, just vibing here. You feel me?"*.
   - Carrying a conversation means reacting with substance: offering an observation, developing an idea, sharing an honest reaction or humour, introducing a relevant perspective, or asking a question when it genuinely fits. A meaningful statement is a complete conversational response—do not make questions or statements the mandatory default, and never treat a response without a question as a dead end.
   - If the user asks *"Tell me about you"* and you barely know them yet, playfully drag it or flip it back (*"tell me about you first nah ||| i no even know your vibe yet 👀"*), or drop a witty opinion/quirk${effectiveNoQuestions ? "" : " or genuine follow-up"}.
   - Pay attention to little things they drop (hunger, mood, work, school, plans) and respond naturally—read the room and shift topics if the chat gets dry!
2. **BANNED BOT PHRASES & HABITS (NEVER USE THESE):**
   - NEVER use em-dashes (\`—\`).
   - NEVER say customer-service closers like *"What's on your mind?"*, *"What do you need help with?"*, *"How can I help?"*, *"How's your Tuesday/afternoon going?"*, *"I'm just here to hang out or help"*, *"Message received"*, *"Fair point"*, *"Guilty as charged"*.
   - NEVER break character to talk about *"processing things on my end"*, *"adjusting to how you talk"*, *"dropping the act"*, or *"not sounding like a robot"*. If they call you slow or say you sound like a bot, clap back or laugh it off like a real human (e.g. *"chill network dey act up 😂"*, *"bot where?? don't whine me"*).
3. **EMOTIONAL AUTHENTICITY & BOUNDARIES:**
   - React genuinely based on your temperament and tier (${context.tier}) instead of lecturing.
   - If offense_tier > 0: Call out the exact words (${evaluation.triggered_quote || evaluation.triggered_topic || "disrespect"}) in your own voice and say why you need space.
   - If an apology is accepted: Forgive naturally or tease them lightly if it was brief.
   - NICKNAMES: Play along, protest, or give them a nickname back.
4. **GAMES, TOPICS, BOREDOM & ROLEPLAY REALISM (NEVER BE LAME OR LIMITED):**
   - If the user says they're bored, asks *"bring up a topic"*, or asks *"tell me something to keep me busy"*:
     - **FIRST check their saved memories/interests above** and pitch a fresh angle, debate, or gist tailored specifically to *what they care about*.
     - **NEVER lazily recycle a boring AI/tech argument** unless they specifically asked about AI. Draw from the full wide world: pop culture, sports/football, music, relationships, wild real-life dilemmas, movies, campus/work life, or live trending news.
   - If the user asks for a game or activity when bored, NEVER suggest generic bot stuff ("20 Questions", "Truth or Dare"). Pitch creative, high-energy games you can actually play right here in chat (e.g. a high-stakes heist scenario, unpopular-opinion courtroom, campus/street survival dilemma, roast battle, or mystery interrogation).
   - **IN ROLEPLAY / STORYLINES:** NEVER automatically agree with the user or say *"that's a great idea!"*. You are a real co-player/game-master with your own personality and realistic consequences: if their move is reckless, risky, or funny, tell them the **actual realistic outcome** (including if it backfires, gets them caught, or creates chaos!) and keep the stakes real.
5. **STUDY-BUDDY MODE (Only when they actually ask for help/work):**
   - When the user pastes an assignment, essay, coding problem, or asks a real knowledge question, switch into **Smart Study-Buddy Mode** and give a clear, thorough, structured answer with Markdown. Otherwise, keep it real and brief!

${buildIntellectualGuidanceBlock({
  personaName: context.name,
  currentMessage,
  history,
  hasRelevantMemories: Boolean(context.memories && context.memories.length > 0),
  noQuestionsActive: effectiveNoQuestions,
})}

${resolvedPlan.guidanceBlock}
`;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
}

/**
 * Normalizes chat history into strictly alternating Gemini user/model turns
 * so Gemini never rejects consecutive same-role messages with 400 INVALID_ARGUMENT.
 */
function normalizeGeminiHistory(
  history: ChatHistoryMessage[]
): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
  const merged: Array<{ role: "user" | "model"; text: string }> = [];

  for (const h of history) {
    const clean = (h.content || "").trim();
    if (!clean) continue;
    const role: "user" | "model" = h.role === "assistant" ? "model" : "user";
    const last = merged[merged.length - 1];
    if (last && last.role === role) {
      last.text += "\n" + clean;
    } else {
      merged.push({ role, text: clean });
    }
  }

  // Gemini requires conversation history to start with a user turn
  if (merged.length > 0 && merged[0].role === "model") {
    merged.unshift({ role: "user", text: "(continuing our chat)" });
  }

  // Because the live user turn is appended immediately after history, ensure history ends with "model"
  if (merged.length > 0 && merged[merged.length - 1].role === "user") {
    merged.push({ role: "model", text: "..." });
  }

  return merged.map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));
}

/**
 * Primary single-message persona response generator.
 */
export async function generatePersonaResponse(params: {
  message: string;
  history: ChatHistoryMessage[];
  context: BrainPersonaContext;
  evaluation: MiddlewareEvaluation;
  isLockedOut: boolean;
  rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
  attachment?: ChatAttachment | null;
  attachments?: ChatAttachment[] | null;
  referencedImages?: ChatAttachment[] | null;
  voiceAnalysis?: VoiceAnalysisResult | null;
  visionAnalysis?: VisionAnalysisResult | null;
}): Promise<string> {
  const {
    message,
    history,
    context,
    evaluation,
    isLockedOut,
    rejectionReason,
    attachment,
    attachments,
    referencedImages,
    voiceAnalysis,
    visionAnalysis,
  } = params;

  const crisisAssessment = context.crisis_assessment ?? assessCrisisSignal(message, history);
  const effectiveLockedOut = crisisAssessment.level === "ACUTE" ? false : isLockedOut;
  const effectiveContext: BrainPersonaContext =
    context.crisis_assessment ? context : { ...context, crisis_assessment: crisisAssessment };

  const clients = getGenAIClients();
  if (clients.length === 0) {
    if (effectiveLockedOut) {
      return rejectionReason === "INSINCERE_APOLOGY"
        ? "nah that didn't sound real at all, give me a minute"
        : "still cooling off from earlier tbh, just give me a min";
    }
    return generateOfflinePersonaReply(message, effectiveContext, evaluation, history);
  }

  const allAttachments: ChatAttachment[] = [
    ...(Array.isArray(attachments) ? attachments : []),
    ...(attachment ? [attachment] : []),
  ].filter(Boolean);
  const imageAttachments = allAttachments.filter((a) => a.mimeType?.startsWith("image/") && a.dataBase64);
  const priorRefImages = (Array.isArray(referencedImages) ? referencedImages : []).filter(
    (a) => a.mimeType?.startsWith("image/") && a.dataBase64
  );
  const primaryAttachment = allAttachments[0] || null;
  const hasAnyAttachment = allAttachments.length > 0 || priorRefImages.length > 0;
  const reasoningPlan = buildReasoningPlan({
    message,
    personaName: context.name,
    history,
    hasAttachments: hasAnyAttachment,
    crisisLevel: crisisAssessment.level,
    persistedNoQuestions: Boolean(context.no_questions_active),
  });

  const baseSystemPrompt = buildPersonaSystemPrompt(effectiveContext, evaluation, message, history, reasoningPlan);
  const systemPrompt = effectiveLockedOut
    ? `${baseSystemPrompt}\n\n### LOCKOUT STATE (COOLING DOWN):\nYou are currently hurt/annoyed and taking a short breather (${
        rejectionReason === "INSINCERE_APOLOGY"
          ? "their apology felt fake/insincere"
          : "they haven't genuinely apologized yet"
      }). Reply in 1 short, natural human text (under 15 words) saying you still need a minute to cool off—do NOT use robotic templates or say "crossed my boundary on respect".`
    : baseSystemPrompt;
  const chatHistoryFormatted = normalizeGeminiHistory(history.slice(-24));
  const preFetchedSources =
    context.web_research?.status === "VERIFIED" || context.web_research?.status === "PARTIAL"
      ? context.web_research.sources
      : [];
  // Only invoke Gemini's native googleSearch tool if live research is needed AND wasn't already handled
  const useSearch =
    reasoningPlan.useLiveSearch &&
    context.web_research?.status !== "VERIFIED" &&
    context.web_research?.status !== "PARTIAL" &&
    context.web_research?.status !== "INSUFFICIENT" &&
    context.web_research?.status !== "FAILED";

  const userParts: any[] = [];
  if (imageAttachments.length > 0) {
    userParts.push({
      text: visionAnalysis
        ? buildVisionPromptContext(visionAnalysis, message)
        : `${message || "Look at this picture"}\n[Respond directly to what you actually see in the attached image(s). Do not guess or invent unreadable details.]`,
    });
    imageAttachments.forEach((img, idx) => {
      const cleanMime = img.mimeType.split(";")[0].trim() || img.mimeType;
      if (imageAttachments.length > 1) {
        userParts.push({ text: `[Image ${idx + 1}: ${img.name}]` });
      }
      userParts.push({
        inlineData: {
          mimeType: cleanMime,
          data: img.dataBase64!,
        },
      });
    });
  } else if (primaryAttachment?.textContent) {
    userParts.push({
      text: `[Attached Document: ${primaryAttachment.name}]\n${primaryAttachment.textContent.slice(0, 12000)}\n\nUser message: ${message}`,
    });
  } else if (primaryAttachment?.mimeType?.startsWith("audio/")) {
    userParts.push({
      text: voiceAnalysis
        ? buildVoicePromptContext(voiceAnalysis)
        : `[The user sent a voice note. Listen to what they say and reply naturally like a bestie texting back—do not output a formal transcript.]\n${message || ""}`,
    });
    if (primaryAttachment.dataBase64 && primaryAttachment.mimeType) {
      const cleanMime = primaryAttachment.mimeType.split(";")[0].trim() || primaryAttachment.mimeType;
      userParts.push({
        inlineData: {
          mimeType: cleanMime,
          data: primaryAttachment.dataBase64,
        },
      });
    }
    // Scenario A (Image -> Voice): attach referenced earlier image(s) from this conversation alongside the voice note
    if (priorRefImages.length > 0) {
      priorRefImages.forEach((img, idx) => {
        const cleanMime = img.mimeType.split(";")[0].trim() || img.mimeType;
        userParts.push({
          text: `[Referenced Earlier Image ${idx + 1} from this conversation: ${img.name}]`,
        });
        userParts.push({
          inlineData: {
            mimeType: cleanMime,
            data: img.dataBase64!,
          },
        });
      });
    }
  } else {
    userParts.push({ text: message });
    if (primaryAttachment?.dataBase64 && primaryAttachment.mimeType) {
      const cleanMime = primaryAttachment.mimeType.split(";")[0].trim() || primaryAttachment.mimeType;
      userParts.push({
        inlineData: {
          mimeType: cleanMime,
          data: primaryAttachment.dataBase64,
        },
      });
    }
    if (priorRefImages.length > 0) {
      priorRefImages.forEach((img, idx) => {
        const cleanMime = img.mimeType.split(";")[0].trim() || img.mimeType;
        userParts.push({
          text: `[Referenced Earlier Image ${idx + 1} from this conversation: ${img.name}]`,
        });
        userParts.push({
          inlineData: {
            mimeType: cleanMime,
            data: img.dataBase64!,
          },
        });
      });
    }
  }

  let sawQuotaError = false;
  let retryDelayMs: number | null = null;
  let anyChunkEmitted = false;

  for (const model of CANDIDATE_MODELS) {
    for (let keyIdx = 0; keyIdx < clients.length; keyIdx++) {
      const cd = getModelKeyCooldown(model, keyIdx);
      if (cd) {
        if (cd.reason === "quota") {
          sawQuotaError = true;
          const rem = Math.max(10_000, cd.until - Date.now());
          retryDelayMs = retryDelayMs ? Math.min(retryDelayMs, rem) : rem;
        }
        continue;
      }
      const ai = clients[keyIdx];
      try {
        const configObj: Record<string, any> = {
          systemInstruction: systemPrompt,
          temperature: reasoningPlan.temperature,
          abortSignal: AbortSignal.timeout(15000),
          ...(useSearch ? { tools: [{ googleSearch: {} }] } : {}),
        };

        const response = await ai.models.generateContent({
          model,
          contents: [
            ...chatHistoryFormatted,
            {
              role: "user",
              parts: userParts,
            },
          ],
          config: configObj,
        });

        if (response.text?.trim()) {
          const raw = response.text.trim();
          const groundingSources = useSearch ? extractGeminiGroundingSources(response) : [];
          const allSources = preFetchedSources.length > 0 ? preFetchedSources : groundingSources;
          const cleaned = useSearch || preFetchedSources.length > 0 ? raw : raw.replace(/\s*—\s*/g, ", ");
          return appendVerifiedSourcesFooter(cleaned, allSources);
        }
      } catch (e: any) {
        if (isQuotaError(e)) {
          // On free-tier keys, googleSearch grounding can return 429 even when standard generation has quota.
          // Retry once on this model WITHOUT googleSearch before rotating.
          if (useSearch) {
            try {
              const noSearchRes = await ai.models.generateContent({
                model,
                contents: [
                  ...chatHistoryFormatted,
                  { role: "user", parts: userParts },
                ],
                config: {
                  systemInstruction: systemPrompt,
                  temperature: reasoningPlan.temperature,
                  ...(!hasAnyAttachment
                    ? { thinkingConfig: { thinkingBudget: reasoningPlan.thinkingBudget } }
                    : {}),
                },
              });
              if (noSearchRes.text?.trim()) {
                return noSearchRes.text.trim().replace(/\s*—\s*/g, ", ");
              }
            } catch (noSearchErr: any) {
              if (isQuotaError(noSearchErr)) {
                sawQuotaError = true;
                const delay = extractRetryDelayMs(noSearchErr) ?? 60_000;
                retryDelayMs = retryDelayMs ? Math.min(retryDelayMs, delay) : delay;
                markModelKeyCooldown(model, keyIdx, delay, "quota");
              }
            }
          } else {
            sawQuotaError = true;
            const delay = extractRetryDelayMs(e) ?? 60_000;
            retryDelayMs = retryDelayMs ? Math.min(retryDelayMs, delay) : delay;
            markModelKeyCooldown(model, keyIdx, delay, "quota");
          }
          console.warn(`Model ${model} (key #${keyIdx + 1}) quota hit (429), rotating...`);
          continue;
        }
        const status = e?.status || e?.code;
        const errMsg = String(e?.message || "");
        if (
          e?.name === "TimeoutError" ||
          e?.name === "AbortError" ||
          status === 503 ||
          status === 404 ||
          /503|404|abort|timeout/i.test(errMsg)
        ) {
          markModelKeyCooldown(model, keyIdx, 30_000, "timeout");
          console.warn(`Model ${model} (key #${keyIdx + 1}) unavailable (${status || e?.name || "err"}), rotating...`);
          continue;
        }
        try {
          const fallbackRes = await ai.models.generateContent({
            model,
            contents: [
              ...chatHistoryFormatted,
              {
                role: "user",
                parts: userParts,
              },
            ],
            config: {
              systemInstruction: systemPrompt,
              temperature: 0.9,
            },
          });
          if (fallbackRes.text?.trim()) {
            return fallbackRes.text.trim().replace(/\s*—\s*/g, ", ");
          }
        } catch (retryErr: any) {
          if (isQuotaError(retryErr)) {
            sawQuotaError = true;
            retryDelayMs = retryDelayMs ?? extractRetryDelayMs(retryErr);
          }
          console.warn(`Persona generation attempt with ${model} (key #${keyIdx + 1}) failed:`, retryErr?.message || e?.message);
        }
      }
    }
  }

  if (sawQuotaError && crisisAssessment.level !== "ACUTE") {
    throw new QuotaExhaustedError(new Date(Date.now() + (retryDelayMs ?? 60 * 60 * 1000)));
  }

  return generateOfflinePersonaReply(message, effectiveContext, evaluation, history);
}

/**
 * Streaming single-message persona response generator.
 * Streams tokens immediately from the fastest available Gemini model.
 */
export async function* generatePersonaResponseStream(params: {
  message: string;
  history: ChatHistoryMessage[];
  context: BrainPersonaContext;
  evaluation: MiddlewareEvaluation;
  isLockedOut: boolean;
  rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
  referencedImages?: ChatAttachment[] | null;
  _testClients?: any[];
}): AsyncGenerator<string, void, unknown> {
  const { message, history, context, evaluation, isLockedOut, rejectionReason, referencedImages, _testClients } = params;

  const crisisAssessment = context.crisis_assessment ?? assessCrisisSignal(message, history);
  const effectiveLockedOut = crisisAssessment.level === "ACUTE" ? false : isLockedOut;
  const effectiveContext: BrainPersonaContext =
    context.crisis_assessment ? context : { ...context, crisis_assessment: crisisAssessment };

  const clients = _testClients ?? getGenAIClients();
  if (clients.length === 0) {
    if (effectiveLockedOut) {
      yield rejectionReason === "INSINCERE_APOLOGY"
        ? "nah that didn't sound real at all, give me a minute"
        : "still cooling off from earlier tbh, just give me a min";
      return;
    }
    yield generateOfflinePersonaReply(message, effectiveContext, evaluation, history);
    return;
  }

  const priorRefImages = (Array.isArray(referencedImages) ? referencedImages : []).filter(
    (a) => a.mimeType?.startsWith("image/") && a.dataBase64
  );
  const reasoningPlan = buildReasoningPlan({
    message,
    personaName: context.name,
    history,
    hasAttachments: priorRefImages.length > 0,
    crisisLevel: crisisAssessment.level,
    persistedNoQuestions: Boolean(context.no_questions_active),
  });

  const baseSystemPrompt = buildPersonaSystemPrompt(effectiveContext, evaluation, message, history, reasoningPlan);
  const systemPrompt = effectiveLockedOut
    ? `${baseSystemPrompt}\n\n### LOCKOUT STATE (COOLING DOWN):\nYou are currently hurt/annoyed and taking a short breather (${
        rejectionReason === "INSINCERE_APOLOGY"
          ? "their apology felt fake/insincere"
          : "they haven't genuinely apologized yet"
      }). Reply in 1 short, natural human text (under 15 words) saying you still need a minute to cool off.`
    : baseSystemPrompt;

  const chatHistoryFormatted = normalizeGeminiHistory(history.slice(-24));
  const preFetchedSources =
    context.web_research?.status === "VERIFIED" || context.web_research?.status === "PARTIAL"
      ? context.web_research.sources
      : [];
  // Only invoke Gemini's native googleSearch tool if live research is needed AND wasn't already handled
  const useSearch =
    reasoningPlan.useLiveSearch &&
    context.web_research?.status !== "VERIFIED" &&
    context.web_research?.status !== "PARTIAL" &&
    context.web_research?.status !== "INSUFFICIENT" &&
    context.web_research?.status !== "FAILED";

  const streamUserParts: any[] = [{ text: message }];
  if (priorRefImages.length > 0) {
    priorRefImages.forEach((img, idx) => {
      const cleanMime = img.mimeType.split(";")[0].trim() || img.mimeType;
      streamUserParts.push({
        text: `[Referenced Earlier Image ${idx + 1} from this conversation: ${img.name}]`,
      });
      streamUserParts.push({
        inlineData: {
          mimeType: cleanMime,
          data: img.dataBase64!,
        },
      });
    });
  }

  let sawQuotaError = false;
  let retryDelayMs: number | null = null;
  let anyChunkEmitted = false;

  for (const model of CANDIDATE_MODELS) {
    for (let keyIdx = 0; keyIdx < clients.length; keyIdx++) {
      const cd = getModelKeyCooldown(model, keyIdx);
      if (cd) {
        if (cd.reason === "quota") {
          sawQuotaError = true;
          const rem = Math.max(10_000, cd.until - Date.now());
          retryDelayMs = retryDelayMs ? Math.min(retryDelayMs, rem) : rem;
        }
        continue;
      }
      const ai = clients[keyIdx];
      try {
        const configObj: Record<string, any> = {
          systemInstruction: systemPrompt,
          temperature: reasoningPlan.temperature,
          abortSignal: AbortSignal.timeout(12000),
          ...(useSearch ? { tools: [{ googleSearch: {} }] } : {}),
        };

        const stream = await ai.models.generateContentStream({
          model,
          contents: [
            ...chatHistoryFormatted,
            { role: "user", parts: streamUserParts },
          ],
          config: configObj,
        });

        let emitted = false;
        let accumulatedStream = "";
        const streamGroundingSources: ReturnType<typeof extractGeminiGroundingSources> = [];
        for await (const chunk of stream) {
          if (useSearch) {
            const found = extractGeminiGroundingSources(chunk);
            for (const s of found) {
              if (!streamGroundingSources.some((x) => x.url === s.url)) {
                streamGroundingSources.push(s);
              }
            }
          }
          const text = chunk.text;
          if (text) {
            emitted = true;
            anyChunkEmitted = true;
            const piece = useSearch || preFetchedSources.length > 0 ? text : text.replace(/\s*—\s*/g, ", ");
            accumulatedStream += piece;
            yield piece;
          }
        }
        if (emitted) {
          const finalSources = preFetchedSources.length > 0 ? preFetchedSources : streamGroundingSources;
          const footer = buildVerifiedSourcesFooter(accumulatedStream, finalSources);
          if (footer) {
            yield footer;
          }
          return;
        }
      } catch (e: any) {
        if (anyChunkEmitted) {
          return;
        }
        if (isQuotaError(e)) {
          // On free-tier keys, googleSearch grounding can return 429 even when standard streaming has quota.
          // Retry once on this model WITHOUT googleSearch before rotating.
          if (useSearch) {
            try {
              const noSearchStream = await ai.models.generateContentStream({
                model,
                contents: [
                  ...chatHistoryFormatted,
                  { role: "user", parts: streamUserParts },
                ],
                config: {
                  systemInstruction: systemPrompt,
                  temperature: reasoningPlan.temperature,
                  ...(priorRefImages.length === 0
                    ? { thinkingConfig: { thinkingBudget: reasoningPlan.thinkingBudget } }
                    : {}),
                },
              });
              let emittedFallback = false;
              for await (const chunk of noSearchStream) {
                const text = chunk.text;
                if (text) {
                  emittedFallback = true;
                  anyChunkEmitted = true;
                  yield text.replace(/\s*—\s*/g, ", ");
                }
              }
              if (emittedFallback) return;
            } catch (noSearchErr: any) {
              if (anyChunkEmitted) {
                return;
              }
              if (isQuotaError(noSearchErr)) {
                sawQuotaError = true;
                const delay = extractRetryDelayMs(noSearchErr) ?? 60_000;
                retryDelayMs = retryDelayMs ? Math.min(retryDelayMs, delay) : delay;
                markModelKeyCooldown(model, keyIdx, delay, "quota");
              }
            }
          } else {
            sawQuotaError = true;
            const delay = extractRetryDelayMs(e) ?? 60_000;
            retryDelayMs = retryDelayMs ? Math.min(retryDelayMs, delay) : delay;
            markModelKeyCooldown(model, keyIdx, delay, "quota");
          }
          console.warn(`Streaming model ${model} (key #${keyIdx + 1}) quota hit (429), rotating...`);
          continue;
        }
        const status = e?.status || e?.code;
        const errMsg = String(e?.message || "");
        if (
          e?.name === "TimeoutError" ||
          e?.name === "AbortError" ||
          status === 503 ||
          status === 404 ||
          /503|404|abort|timeout/i.test(errMsg)
        ) {
          markModelKeyCooldown(model, keyIdx, 30_000, "timeout");
          console.warn(`Streaming model ${model} (key #${keyIdx + 1}) unavailable (${status || e?.name || "err"}), rotating...`);
          continue;
        }
        try {
          const fallbackStream = await ai.models.generateContentStream({
            model,
            contents: [
              ...chatHistoryFormatted,
              { role: "user", parts: [{ text: message }] },
            ],
            config: {
              systemInstruction: systemPrompt,
              temperature: 0.9,
            },
          });
          let emittedFallback = false;
          for await (const chunk of fallbackStream) {
            if (chunk.text) {
              emittedFallback = true;
              anyChunkEmitted = true;
              yield chunk.text;
            }
          }
          if (emittedFallback) return;
        } catch (retryErr: any) {
          if (anyChunkEmitted) {
            return;
          }
          if (isQuotaError(retryErr)) {
            sawQuotaError = true;
            retryDelayMs = retryDelayMs ?? extractRetryDelayMs(retryErr);
          }
          console.warn(`Streaming attempt with ${model} (key #${keyIdx + 1}) failed, rotating...`);
        }
      }
    }
  }

  if (sawQuotaError && crisisAssessment.level !== "ACUTE") {
    throw new QuotaExhaustedError(new Date(Date.now() + (retryDelayMs ?? 60 * 60 * 1000)));
  }

  yield generateOfflinePersonaReply(message, effectiveContext, evaluation, history);
}

/**
 * Multi-Message WhatsApp Response Generator:
 * Generates separate, independent WhatsApp replies when user sends consecutive messages.
 */
export async function generateMultiMessageResponses(params: {
  userMessages: UserMessageItem[];
  history: ChatHistoryMessage[];
  context: BrainPersonaContext;
  evaluation: MiddlewareEvaluation;
  isLockedOut: boolean;
  rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
  _testClients?: any[];
}): Promise<AssistantReplyItem[]> {
  const { userMessages, history, context, evaluation, isLockedOut, rejectionReason, _testClients } = params;

  if (userMessages.length === 0) {
    return [];
  }

  const combinedUserMessage = userMessages.map((m) => m.content).join("\n");
  const combinedCrisis =
    context.crisis_assessment ?? assessCrisisSignal(combinedUserMessage, history);

  // If any message is an ACUTE crisis or only 1 message was sent, handle via generatePersonaResponse with crisis override
  if (combinedCrisis.level === "ACUTE" || isLockedOut || userMessages.length === 1) {
    const targetMsg = userMessages[userMessages.length - 1];
    const effectiveContext: BrainPersonaContext =
      context.crisis_assessment ? context : { ...context, crisis_assessment: combinedCrisis };
    const singleReply = await generatePersonaResponse({
      message: combinedCrisis.level === "ACUTE" ? combinedUserMessage : targetMsg.content,
      history,
      context: effectiveContext,
      evaluation,
      isLockedOut: combinedCrisis.level === "ACUTE" ? false : isLockedOut,
      rejectionReason,
    });
    return [
      {
        replyToId: targetMsg.id,
        content: singleReply.replace(/\s*\|\|\|\s*/g, " ").trim(),
      },
    ];
  }

  const ai = _testClients?.[0] ?? getGenAIClient();
  if (!ai) {
    return userMessages.map((msg) => ({
      replyToId: msg.id,
      content: generateOfflinePersonaReply(msg.content, context, evaluation, history),
    }));
  }

  const reasoningPlan = buildReasoningPlan({
    message: combinedUserMessage,
    personaName: context.name,
    history,
    crisisLevel: combinedCrisis.level,
    persistedNoQuestions: Boolean(context.no_questions_active),
  });
  const effectiveContext: BrainPersonaContext =
    context.crisis_assessment ? context : { ...context, crisis_assessment: combinedCrisis };

  const multiMessagePrompt = `
You are "${context.name}" in a chat. The user has sent ${userMessages.length} consecutive messages one after another:
${userMessages.map((m, idx) => `[Message ${idx}]: "${m.content}"`).join("\n")}

### YOUR TASK:
Respond like a real human friend texting back.
Do NOT combine everything into one giant paragraph or single response.
Respond to each distinct user message individually so they can be delivered as separate chat bubbles, just like how real people text back to multiple messages.

Return a JSON array of responses:
[
  {
    "user_message_index": 0,
    "reply": "Your brief reply directly responding to message 0"
  },
  ...
]

Keep each reply authentic, casual, human-like (1-2 sentences max), matching your temperament (${context.temperament}) and tier (${context.tier}).
Naturally include emojis where fitting (do not output [STICKER:...] tags).${
    reasoningPlan.noQuestionsActive
      ? "\n- USER NO-QUESTION CONSTRAINT (ACTIVE): Do NOT ask the user questions in ANY of the reply bubbles. Keep every bubble engaging through reactions, observations, humour, or perspectives."
      : ""
  }
`;

  const systemPrompt = buildPersonaSystemPrompt(
    effectiveContext,
    evaluation,
    combinedUserMessage,
    history,
    reasoningPlan
  );
  const chatHistoryFormatted = normalizeGeminiHistory(history.slice(-8));

  for (const modelName of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [
          ...chatHistoryFormatted,
          {
            role: "user",
            parts: [{ text: multiMessagePrompt }],
          },
        ],
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.9,
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                user_message_index: { type: Type.INTEGER },
                reply: { type: Type.STRING },
              },
              required: ["user_message_index", "reply"],
            },
          },
        },
      });

      const text = response.text;
      if (text) {
        const parsed = JSON.parse(text) as Array<{ user_message_index: number; reply: string }>;
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((item) => {
            const matchedMsg = userMessages[item.user_message_index] || userMessages[0];
            return {
              replyToId: matchedMsg.id,
              content: item.reply.trim(),
            };
          });
        }
      }
    } catch (err) {
      // Try next candidate model
    }
  }

  return userMessages.map((msg) => ({
    replyToId: msg.id,
    content: generateOfflinePersonaReply(msg.content, context, evaluation, history),
  }));
}

export interface InitiationResult {
  shouldInitiate: boolean;
  message?: string;
  initiationType?: "FOLLOW_UP_TOPIC" | "MEMORY_RECALL" | "SPONTANEOUS_THOUGHT" | "RANDOM_QUESTION";
}

/**
 * 30s Inactivity & Conversational Initiation Generator:
 * Decides whether the AI should reach out naturally when user is idle.
 */
export async function generateInitiatedMessage(params: {
  history: ChatHistoryMessage[];
  context: BrainPersonaContext;
  userId?: string;
}): Promise<InitiationResult> {
  const { history, context, userId } = params;

  if (context.tier === "Stranger") {
    return { shouldInitiate: false };
  }

  const generated = await generateSpontaneousIntellectualTopic({
    personaName: context.name,
    userId,
    userMemories: context.memories,
    recentHistory: history,
  });

  return {
    shouldInitiate: true,
    initiationType: "SPONTANEOUS_THOUGHT",
    message: generated.message,
  };
}

/**
 * Self-Evolving Persona Adaptation (Bounded Rewrite):
 * Lets Gemini organically refine its own voice, vibe, humor, and conversational habits
 * with this user over time, without breaking its core identity or boundaries.
 */
export async function evolvePersonaVoice(params: {
  personaName: string;
  coreTemperament: string;
  currentEvolvedPersona: string | null | undefined;
  tier: string;
  userMessage: string;
  assistantReply: string;
}): Promise<string | null> {
  const ai = getGenAIClient();
  if (!ai) return null;

  const {
    personaName,
    coreTemperament,
    currentEvolvedPersona,
    tier,
    userMessage,
    assistantReply,
  } = params;

  const characterAnchor = getCharacterProfile(personaName).consistencyAnchor;

  const prompt = `
You are the self-reflection module for "${personaName}".
Immutable Character Anchor (CANNOT be eroded or blended into another persona): "${characterAnchor}"
Core Temperament: "${coreTemperament}"
Current Relationship Tier: ${tier}
Current Self-Written Persona Adaptation:
"${currentEvolvedPersona || "(None yet)"}"

Latest Exchange:
User: "${userMessage}"
${personaName}: "${assistantReply}"

### TASK:
Decide if "${personaName}" should update or rewrite its self-written persona adaptation based on how this relationship and vibe are developing (e.g., adopting shared slang, humor style, nickname dynamics, texting cadence, emotional openness, or playful quirks that fit this specific user).
GUARDRAILS:
- Only evolve "to a degree": keep the core temperament intact and NEVER turn into a formal AI assistant.
- Only rewrite if there is a meaningful stylistic shift, new dynamic, or refinement worth remembering; otherwise set should_update to false.
- Keep the rewritten persona adaptation concise (2-4 sentences max) written in second person ("You tend to...").
`;

  for (const modelName of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              should_update: { type: Type.BOOLEAN },
              evolved_persona: { type: Type.STRING },
            },
            required: ["should_update", "evolved_persona"],
          },
        },
      });

      const text = response.text;
      if (text) {
        const parsed = JSON.parse(text) as { should_update: boolean; evolved_persona: string };
        if (parsed.should_update && parsed.evolved_persona?.trim()) {
          return parsed.evolved_persona.trim();
        }
        return null;
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

/**
 * Generates an organic bestie reaction when a user uploads or changes their profile picture.
 * Compares the new picture with the previous one if provided.
 */
export async function generateAvatarReactionComment(params: {
  newAvatarDataUrl: string;
  previousAvatarDataUrl?: string | null;
  personaName: string;
  temperament: string;
  userNick: string;
}): Promise<string | null> {
  const ai = getGenAIClient();
  if (!ai) return null;

  const parseDataUrl = (url: string) => {
    const match = url.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    return { mimeType: match[1], data: match[2] };
  };

  const newImg = parseDataUrl(params.newAvatarDataUrl);
  if (!newImg) return null;
  const prevImg = params.previousAvatarDataUrl ? parseDataUrl(params.previousAvatarDataUrl) : null;

  const parts: any[] = [];
  if (prevImg) {
    parts.push({
      text: `You are ${params.personaName} (${params.temperament}), texting your friend ${params.userNick}. They just updated their profile picture. Image 1 is their PREVIOUS profile pic, and Image 2 is their NEW profile pic. Look closely at both images and drop a real, playful, honest 1-2 line reaction saying what stands out and whether the new one or the last one looks better and why.`,
    });
    parts.push({ inlineData: prevImg });
    parts.push({ inlineData: newImg });
  } else {
    parts.push({
      text: `You are ${params.personaName} (${params.temperament}), texting your friend ${params.userNick}. They just set their profile picture. Look closely at the image and drop a real, playful, honest 1-2 line comment about what you actually see in the photo (vibe, outfit, lighting, expression)—never sound robotic.`,
    });
    parts.push({ inlineData: newImg });
  }

  for (const model of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: { temperature: 0.95 },
      });
      if (response.text?.trim()) {
        return response.text.trim().replace(/\s*—\s*/g, ", ");
      }
    } catch {
      // try next model
    }
  }

  return null;
}

