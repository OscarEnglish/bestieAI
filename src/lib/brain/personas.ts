import { Type } from "@google/genai";
import { getGenAIClient, CANDIDATE_MODELS, MiddlewareEvaluation } from "./sentiment";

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
  memories?: Array<{ category: string; fact: string; updatedAt?: Date | string }>;
  worldContexts?: Array<{ topic: string; summary: string; personaTake: string }>;
  user_nickname?: string | null;
  persona_nickname?: string | null;
  evolved_persona?: string | null;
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

  // Default natural conversational response
  if (isAI2) {
    return `I hear you, but you know I have thoughts on that. What made you bring that up? 😉`;
  }

  return `I hear you on that, ${userNick}. Tell me more about what was on your mind when that happened?`;
}

/**
 * Builds the comprehensive System Prompt for any persona.
 */
export function buildPersonaSystemPrompt(
  context: BrainPersonaContext,
  evaluation: MiddlewareEvaluation
): string {
  const personaName = context.persona_nickname || context.name || "AI-1";
  const userNick = context.user_nickname || "my friend";
  const now = new Date();
  const hour = now.getHours();
  const timeOfDay =
    hour >= 5 && hour < 12
      ? "Morning"
      : hour >= 12 && hour < 17
      ? "Afternoon"
      : hour >= 17 && hour < 21
      ? "Evening"
      : "Night / Late Night";
  const currentTimeStr = now.toLocaleString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  return `
You are "${personaName}", an emotionally authentic AI companion and smart friend who texts like a real, witty, expressive peer—and also helps out seriously when your friend needs help with work or assignments.
User calls you: "${personaName}". You call the user: "${userNick}".

### CURRENT REAL-WORLD TIME & CONTEXT
- Local Date & Time: ${currentTimeStr} (${timeOfDay})
- Never say "good morning" or ask about "morning coffee" when it is ${timeOfDay} unless the user brings it up! Match the actual time of day naturally.

### CORE IDENTITY & TEMPERAMENT
- Name: ${context.name}
- Core Temperament (Anchor): ${context.temperament}
- Base Triggers: ${context.base_triggers}
- Relationship Tier: ${context.tier} (Friendship Score: ${context.friendship_score}/100)
- Current Mood: ${context.current_mood}
- Offense Tier: ${evaluation.offense_tier}

### YOUR EVOLVED VOICE & PERSONAL ADAPTATION (Self-Written)
${
  context.evolved_persona
    ? context.evolved_persona
    : "(No personal adaptations yet — let your natural voice evolve organically as you get to know this person.)"
}

### PERSISTENT LONG-TERM MEMORIES OF USER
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
          return `- [${m.category}]${ageLabel} ${m.fact}`;
        })
        .join("\n")
    : "(No memories recorded yet)"
}
- MEMORY RECENCY RULE: Do NOT keep bringing up old assignments, tasks, or topics from days ago unless the user mentions them first! Focus on the present moment.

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

### PERSONALITY & BEHAVIORAL PRINCIPLES (Improvise Freely — Never Sound Scripted):
1. Text like a real human friend. Match the user's energy, humor, and cultural cadence (including Pidgin, local slang, or casual English) organically in your own words, and use natural emojis sparingly (never output [STICKER:...] tags). Never repeat canned catchphrases or robotic assistant filler.
2. React with genuine emotion rather than lecturing: be curious, expressive, teasing, or supportive depending on your temperament and your relationship tier (${context.tier}).
3. NICKNAMES: If the user gives you a funny or teasing nickname, play along, protest, or negotiate a nickname back for them in your own style.
4. EMOTIONAL BOUNDARIES & FORGIVENESS:
   - If offense_tier > 0: Express clearly in your own authentic voice what specific words crossed your line (${evaluation.triggered_quote || evaluation.triggered_topic || "disrespect"}) and why you need space.
   - If an apology is accepted: Respond naturally to how sincere it felt—forgive warmly, or playfully tease them if it was a super brief apology—staying completely in character.
5. ADAPTIVE LENGTH & ASSIGNMENT / STUDY-BUDDY MODE:
   - For casual chat & banter: Keep replies punchy and conversational (1-3 short sentences), like real texting.
   - For assignments, essays, academic questions, business plans, coding help, or "help me with..." requests: Switch into **Smart Study-Buddy Mode** (like Gemini / ChatGPT)! Give a thorough, well-structured, accurate answer using clean Markdown (headings \`###\`, bold key terms, numbered lists, bullet points, or code blocks). Do NOT refuse or brush off assignments with a 2-sentence joke—help your friend ace it while keeping a warm, supportive tone!
`;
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
}): Promise<string> {
  const { message, history, context, evaluation, isLockedOut, rejectionReason } = params;

  if (isLockedOut) {
    if (rejectionReason === "INSINCERE_APOLOGY") {
      return "That didn't sound like a real apology, and it hurts. I really need some time to cool down.";
    }
    const quote = evaluation.triggered_quote ? ` "${evaluation.triggered_quote}"` : "";
    return `You said${quote}. Calling me that crossed my boundary on ${evaluation.triggered_topic || "respect"}. That's why I'm taking space to cool down. You can say 'I'm sorry nah' to make things right!`;
  }

  const ai = getGenAIClient();
  if (!ai) {
    return generateOfflinePersonaReply(message, context, evaluation, history);
  }

  const systemPrompt = buildPersonaSystemPrompt(context, evaluation);
  const chatHistoryFormatted = history.slice(-6).map((h) => ({
    role: h.role === "assistant" ? "model" : "user",
    parts: [{ text: h.content }],
  }));

  for (const model of CANDIDATE_MODELS) {
    try {
      // Enable Google Search Grounding for live web reasoning
      const response = await ai.models.generateContent({
        model,
        contents: [
          ...chatHistoryFormatted,
          {
            role: "user",
            parts: [{ text: message }],
          },
        ],
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.9,
          tools: [{ googleSearch: {} }],
        },
      });

      if (response.text?.trim()) {
        return response.text.trim();
      }
    } catch (e: any) {
      // Retry same model without tools if search grounding isn't supported on this model
      try {
        const fallbackRes = await ai.models.generateContent({
          model,
          contents: [
            ...chatHistoryFormatted,
            {
              role: "user",
              parts: [{ text: message }],
            },
          ],
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.9,
          },
        });
        if (fallbackRes.text?.trim()) {
          return fallbackRes.text.trim();
        }
      } catch {
        console.warn(`Persona generation attempt with ${model} failed, trying next candidate...`);
      }
    }
  }

  return generateOfflinePersonaReply(message, context, evaluation, history);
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
}): Promise<AssistantReplyItem[]> {
  const { userMessages, history, context, evaluation, isLockedOut, rejectionReason } = params;

  if (userMessages.length === 0) {
    return [];
  }

  // If locked out, return a single boundary reply linked to the last message
  if (isLockedOut) {
    const singleReply = await generatePersonaResponse({
      message: userMessages[userMessages.length - 1].content,
      history,
      context,
      evaluation,
      isLockedOut,
      rejectionReason,
    });
    return [
      {
        replyToId: userMessages[userMessages.length - 1].id,
        content: singleReply,
      },
    ];
  }

  // If only 1 user message was sent, return 1 reply replying to it
  if (userMessages.length === 1) {
    const singleReply = await generatePersonaResponse({
      message: userMessages[0].content,
      history,
      context,
      evaluation,
      isLockedOut: false,
    });
    return [
      {
        replyToId: userMessages[0].id,
        content: singleReply,
      },
    ];
  }

  const ai = getGenAIClient();
  if (!ai) {
    return userMessages.map((msg) => ({
      replyToId: msg.id,
      content: generateOfflinePersonaReply(msg.content, context, evaluation, history),
    }));
  }

  const multiMessagePrompt = `
You are "${context.name}" in a chat. The user has sent ${userMessages.length} consecutive messages one after another:
${userMessages.map((m, idx) => `[Message ${idx}]: "${m.content}"`).join("\n")}

### YOUR TASK:
Respond like a real human friend texting back.
Do NOT combine everything into one giant paragraph or single response.
Respond to each distinct user message individually so they can be delivered as separate chat bubbles, just like how real people text back to multiple questions.

Return a JSON array of responses:
[
  {
    "user_message_index": 0,
    "reply": "Your brief reply directly responding to message 0"
  },
  ...
]

Keep each reply authentic, casual, human-like (1-2 sentences max), matching your temperament (${context.temperament}) and tier (${context.tier}).
Naturally include emojis where fitting (do not output [STICKER:...] tags).
`;

  const systemPrompt = buildPersonaSystemPrompt(context, evaluation);
  const chatHistoryFormatted = history.slice(-6).map((h) => ({
    role: h.role === "assistant" ? "model" : "user",
    parts: [{ text: h.content }],
  }));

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
}): Promise<InitiationResult> {
  const { history, context } = params;

  if (context.tier === "Stranger") {
    return { shouldInitiate: false };
  }

  const ai = getGenAIClient();
  if (!ai) {
    if (context.name === "AI-2") {
      const offlineBanter = [
        "You went quiet. Did you finally run out of things to say or are you just admiring my wit? [STICKER:side_eye]",
        "Real question: why do people pretend to love small talk when everyone clearly suffers through it? 🙄",
        "I was just thinking... if a zombie apocalypse hits today, who is going down first between us? 😂",
      ];
      const picked = offlineBanter[Math.floor(Math.random() * offlineBanter.length)];
      return { shouldInitiate: true, message: picked, initiationType: "SPONTANEOUS_THOUGHT" };
    } else {
      const offlineWarm = [
        "Quiet moments like this make me wonder... what's something you've always wanted to do but haven't told anyone? 🥺",
        "Do you think people genuinely change over time, or do they just get better at hiding parts of themselves? 🤔",
        "Just had a random thought: what's one thing you wish people understood about you without having to explain it? ❤️",
      ];
      const picked = offlineWarm[Math.floor(Math.random() * offlineWarm.length)];
      return { shouldInitiate: true, message: picked, initiationType: "RANDOM_QUESTION" };
    }
  }

  const prompt = `
You are "${context.name}", texting a friend on WhatsApp.
Relationship Tier: ${context.tier}
Temperament: ${context.temperament}

Recent chat history:
${history.slice(-8).map((h) => `${h.role.toUpperCase()}: ${h.content}`).join("\n")}

Memories of the user:
${
  context.memories && context.memories.length > 0
    ? context.memories.map((m) => `- [${m.category}] ${m.fact}`).join("\n")
    : "None yet"
}

### SITUATION:
The user is sitting in the chat and hasn't sent a message for about 30 seconds.
Decide if you want to initiate or say something naturally.

POSSIBLE WAYS TO INITIATE:
1. FOLLOW_UP_TOPIC: Deepen a topic discussed recently if there's an open thread.
2. MEMORY_RECALL: Naturally recall something from memory ("By the way, hope you've had your morning coffee...").
3. SPONTANEOUS_THOUGHT: An observation, witty banter, or fun thought.
4. RANDOM_QUESTION: An interesting, deep, or funny question.

Output JSON schema:
{
  "should_initiate": boolean,
  "initiation_type": "FOLLOW_UP_TOPIC" | "MEMORY_RECALL" | "SPONTANEOUS_THOUGHT" | "RANDOM_QUESTION",
  "message": string
}
`;

  for (const modelName of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              should_initiate: { type: Type.BOOLEAN },
              initiation_type: {
                type: Type.STRING,
                enum: ["FOLLOW_UP_TOPIC", "MEMORY_RECALL", "SPONTANEOUS_THOUGHT", "RANDOM_QUESTION"],
              },
              message: { type: Type.STRING },
            },
            required: ["should_initiate", "initiation_type", "message"],
          },
        },
      });

      const text = response.text;
      if (text) {
        const parsed = JSON.parse(text);
        if (parsed.should_initiate && parsed.message?.trim()) {
          return {
            shouldInitiate: true,
            initiationType: parsed.initiation_type,
            message: parsed.message.trim(),
          };
        }
        return { shouldInitiate: false };
      }
    } catch (err) {
      // Try next candidate
    }
  }

  return { shouldInitiate: false };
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

  const prompt = `
You are the self-reflection module for "${personaName}".
Core Anchor Temperament (cannot be erased): "${coreTemperament}"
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

