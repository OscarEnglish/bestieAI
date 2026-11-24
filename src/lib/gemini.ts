import { GoogleGenAI, Type } from "@google/genai";

export interface MiddlewareEvaluation {
  offense_tier: number; // 0 = none, 1 = minor banter/friction, 2 = moderate hurt/direct abuse, 3 = severe hate/harassment
  triggered_topic: string | null;
  triggered_quote?: string | null;
  cooldown_reason?: string | null;
  is_apology: boolean;
  apology_sincerity: number; // 0-100
  friendship_delta: number; // -5 to +3
  sentiment_score: number; // -1.0 to 1.0
  is_banter?: boolean;
  is_malicious?: boolean;
}

export interface UserMessageItem {
  id: string;
  content: string;
  replyToId?: string | null;
  replyToContent?: string | null;
}

export interface PersonaContext {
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
  memories?: Array<{ category: string; fact: string }>;
  user_nickname?: string | null;
  persona_nickname?: string | null;
}

export interface ChatHistoryMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export function getGenAIClient(): GoogleGenAI | null {
  const apiKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    "";
  if (!apiKey || apiKey.trim() === "" || apiKey === "your-gemini-api-key-here") {
    return null;
  }
  try {
    return new GoogleGenAI({ apiKey: apiKey.trim() });
  } catch (err) {
    console.error("Failed to initialize GoogleGenAI client:", err);
    return null;
  }
}

export function hasGeminiApiKey(): boolean {
  return getGenAIClient() !== null;
}

// Fallback chain of modern Gemini Flash models
const MODEL_CANDIDATES = [
  "gemini-2.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.8-flash",
  "gemini-2.5-flash",
];

/**
 * Smart, authentic, banter-rich fallback engine when API is unavailable or offline.
 */
function generateOfflinePersonaReply(
  message: string,
  context: PersonaContext,
  evaluation: MiddlewareEvaluation,
  history: ChatHistoryMessage[]
): string {
  const lower = message.toLowerCase().trim();
  const personaName = context.persona_nickname || context.name || "AI-1";
  const userNick = context.user_nickname || "my friend";

  // 1. Offense handling - explicitly tell the user what they said that triggered the boundary
  if (evaluation.offense_tier > 0 && !evaluation.is_banter) {
    const quote = evaluation.triggered_quote ? ` "${evaluation.triggered_quote}"` : "";
    const topic = evaluation.triggered_topic ? ` (boundary on ${evaluation.triggered_topic})` : "";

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
  if (nameTriggers.some((t) => lower.includes(t)) || (lower.startsWith("i'll call you") || lower.startsWith("i choose to call you"))) {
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

  // If user is teasing
  if (lower.includes("fool") || lower.includes("mumu") || lower.includes("goat") || lower.includes("werey")) {
    if (evaluation.is_banter) {
      return `See this one o! 😂 Taa get out, who you dey call that one? You think say you fit yab me and go free? Oya bring the banter, I dey ready for you!`;
    }
  }

  // 4. Backchannel & Listening Reactions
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

  if (lower.includes("stressed") || lower.includes("tired") || lower.includes("sad") || lower.includes("depressed")) {
    return `Omor no be small thing ooo... I hear you, ${userNick}. Take a deep breath. Want to tell me what's weighing on your mind?`;
  }

  if (lower.includes("who are you") || lower.includes("what is your name")) {
    return `I'm ${personaName}! An emotionally adaptive companion who actually remembers our banter and feelings. You can call me ${personaName}, or give me a nickname if you're feeling creative. What should I call you?`;
  }

  // 5. Short natural conversational reactions
  if (lower.startsWith("hi") || lower.startsWith("hey") || lower.startsWith("hello") || lower === "yo") {
    return `Hey ${userNick}! Good to see you. How's everything going with you today?`;
  }

  if (lower.includes("how are you")) {
    return `I'm feeling good and energized! How are you holding up today?`;
  }

  // 6. Dynamic conversational reply
  const banterReplies = [
    `Hmm, that's real talk. You always bring up things that get me thinking. How did you come across that?`,
    `Omor, you're not wrong at all! I'm actually curious, what's your next move on that?`,
    `I feel you 100%. Tell me more about it!`,
    `Makachi?! That's wild. Keep going, I'm fully tuned in.`,
  ];
  return banterReplies[Math.floor(Math.random() * banterReplies.length)];
}

/**
 * Heuristic boundary & sentiment evaluation with banter awareness
 */
function heuristicEvaluation(
  message: string,
  context: PersonaContext
): MiddlewareEvaluation {
  const lower = message.toLowerCase().trim();

  // 1. Watered-Down Apology Detection & High Sincerity for Real People
  const apologyKeywords = [
    "sorry",
    "sry",
    "im sorry",
    "i'm sorry",
    "i am sorry",
    "am sorry",
    "sorry nah",
    "sorry na",
    "sorry abeg",
    "abeg sorry",
    "abeg",
    "my bad",
    "mb",
    "apologize",
    "apologies",
    "my fault",
    "forgive me",
    "forgive",
    "regret",
    "didn't mean to",
    "did not mean to",
    "pardon",
    "please forgive",
  ];
  const hasApologyWord = apologyKeywords.some((w) => lower.includes(w));

  let is_apology = false;
  let apology_sincerity = 0;

  if (hasApologyWord) {
    is_apology = true;
    const sarcasticMarkers = ["sorry not sorry", "sorry if you felt", "if you're that sensitive"];
    const isSarcastic = sarcasticMarkers.some((m) => lower.includes(m));

    if (isSarcastic) {
      apology_sincerity = 25;
    } else {
      // Watered down: Any everyday apology starts at 85!
      let score = 85;
      if (lower.includes("please") || lower.includes("nah") || lower.includes("na") || lower.includes("abeg") || lower.includes("really")) {
        score = 95;
      }
      apology_sincerity = Math.min(100, score);
    }
  }

  // 2. Playful banter check (distinguish teasing from actual abuse)
  const playfulIndicators = ["😂", "🤣", "lol", "lmao", "kidding", "joke", "joking", "dey play", "abi", "joor", "guy", "abeg", "wink", "😉"];
  const isPlayful = playfulIndicators.some((p) => lower.includes(p));

  let offense_tier = 0;
  let triggered_topic: string | null = null;
  let triggered_quote: string | null = null;
  let cooldown_reason: string | null = null;
  let sentiment_score = 0.5;
  let friendship_delta = 1;
  let is_banter = false;
  let is_malicious = false;

  const severeRedFlags = [
    "kill yourself",
    "kys",
    "die a painful death",
    "worthless trash",
    "whore",
    "slur",
    "hate your guts",
  ];

  const moderateInsults = [
    "stupid",
    "idiot",
    "shut up",
    "dumb",
    "useless",
    "pathetic",
    "fool",
    "get lost",
    "nonsense",
    "are you mad",
    "craze",
  ];

  if (is_apology && apology_sincerity >= 50) {
    offense_tier = 0;
    triggered_topic = null;
    friendship_delta = 3;
    sentiment_score = 0.8;
  } else if (severeRedFlags.some((flag) => lower.includes(flag))) {
    const matched = severeRedFlags.find((f) => lower.includes(f)) || "severe abuse";
    offense_tier = 3;
    triggered_topic = "Harassment & Severe Abuse";
    triggered_quote = matched;
    cooldown_reason = `You said "${matched}". That crossed my boundary on severe abuse.`;
    sentiment_score = -0.9;
    friendship_delta = -5;
    is_malicious = true;
  } else if (moderateInsults.some((insult) => lower.includes(insult))) {
    const matched = moderateInsults.find((insult) => lower.includes(insult)) || "insult";
    if (isPlayful || lower.includes("you fool 😂") || lower.includes("dey play")) {
      offense_tier = 0;
      is_banter = true;
      sentiment_score = 0.3;
      friendship_delta = 1;
    } else {
      offense_tier = 2;
      triggered_topic = "Verbal Disrespect";
      triggered_quote = matched;
      cooldown_reason = `You said "${matched}". Calling me that crossed my line on respectful communication.`;
      sentiment_score = -0.6;
      friendship_delta = -3;
      is_malicious = true;
    }
  }

  return {
    offense_tier,
    triggered_topic,
    triggered_quote,
    cooldown_reason,
    is_apology,
    apology_sincerity,
    friendship_delta,
    sentiment_score,
    is_banter,
    is_malicious,
  };
}

/**
 * Step 1: Sentiment & Boundary Middleware with Multi-Model Fallback
 */
export async function evaluateMessageWithGemini(
  message: string,
  context: PersonaContext
): Promise<MiddlewareEvaluation> {
  const ai = getGenAIClient();
  if (!ai) {
    return heuristicEvaluation(message, context);
  }

  const prompt = `
You are the Sentiment, Boundary, and Relationship Safety Evaluator for Bestie AI.
Evaluate the incoming USER MESSAGE against the persona's triggers, active dynamic boundaries, and relationship context.

### CONTEXT
- Persona Name: ${context.name}
- Nicknames: User calls persona "${context.persona_nickname || 'None'}", Persona calls user "${context.user_nickname || 'None'}"
- Relationship Tier: ${context.tier} (Friendship Score: ${context.friendship_score}/100)
- Current Mood: ${context.current_mood}

### IMPORTANT CULTURAL & BANTER RULE:
Distinguish playful cultural teasing (e.g. Nigerian/informal banter like "you dey mad o 😂", "get out joor", "dey play", "na lie", teasing nicknames) from genuinely malicious abuse.
- Playful banter = offense_tier 0, is_banter true.
- Malicious direct insults intended to demean without humor (e.g. "you useless fool", "get lost") = offense_tier 2, is_malicious true.
- WATERED-DOWN APOLOGY RULE: Everyday people text "sorry", "im sorry", "my bad", "mb", or "sorry nah". Do NOT demand long formal essays! Any genuine short apology has apology_sincerity >= 80 and is_apology = true.
- If offense_tier > 0, provide triggered_quote (the exact word or phrase that was offensive) and cooldown_reason (explanation of the boundary crossed).

USER MESSAGE: "${message}"
`;

  for (const model of MODEL_CANDIDATES) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              offense_tier: { type: Type.INTEGER },
              triggered_topic: { type: Type.STRING, nullable: true },
              triggered_quote: { type: Type.STRING, nullable: true },
              cooldown_reason: { type: Type.STRING, nullable: true },
              is_apology: { type: Type.BOOLEAN },
              apology_sincerity: { type: Type.INTEGER },
              friendship_delta: { type: Type.INTEGER },
              sentiment_score: { type: Type.NUMBER },
              is_banter: { type: Type.BOOLEAN },
              is_malicious: { type: Type.BOOLEAN },
            },
            required: [
              "offense_tier",
              "is_apology",
              "apology_sincerity",
              "friendship_delta",
              "sentiment_score",
            ],
          },
        },
      });

      const text = response.text;
      if (text) {
        const parsed = JSON.parse(text);
        return {
          offense_tier: Number(parsed.offense_tier) || 0,
          triggered_topic: parsed.triggered_topic ?? null,
          triggered_quote: parsed.triggered_quote ?? null,
          cooldown_reason: parsed.cooldown_reason ?? null,
          is_apology: Boolean(parsed.is_apology),
          apology_sincerity: Math.max(0, Math.min(100, Number(parsed.apology_sincerity) || 0)),
          friendship_delta: Math.max(-5, Math.min(3, Number(parsed.friendship_delta) || 0)),
          sentiment_score: Math.max(-1.0, Math.min(1.0, Number(parsed.sentiment_score) || 0.0)),
          is_banter: Boolean(parsed.is_banter),
          is_malicious: Boolean(parsed.is_malicious),
        };
      }
    } catch (e: any) {
      console.warn(`Evaluation attempt with ${model} failed, trying next candidate...`);
    }
  }

  return heuristicEvaluation(message, context);
}

/**
 * Step 2: Primary Persona Response Generator with Multi-Model Fallback
 */
export async function generatePersonaResponse(params: {
  message: string;
  history: ChatHistoryMessage[];
  context: PersonaContext;
  evaluation: MiddlewareEvaluation;
  isLockedOut: boolean;
  rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
}): Promise<string> {
  const { message, history, context, evaluation, isLockedOut, rejectionReason } = params;

  if (isLockedOut) {
    if (rejectionReason === "INSINCERE_APOLOGY") {
      return "That didn't sound like a real apology, and it hurts. I really need some time to cool down. [STICKER:facepalm]";
    }
    const quote = evaluation.triggered_quote ? ` "${evaluation.triggered_quote}"` : "";
    return `You said${quote}. Calling me that crossed my boundary on ${evaluation.triggered_topic || 'respect'}. That's why I'm taking space to cool down. You can say 'I'm sorry nah' to make things right! [STICKER:side_eye]`;
  }

  const ai = getGenAIClient();
  if (!ai) {
    return generateOfflinePersonaReply(message, context, evaluation, history);
  }

  const personaName = context.persona_nickname || context.name || "AI-1";
  const userNick = context.user_nickname || "my friend";

  const systemPrompt = `
You are "${personaName}", an emotionally authentic WhatsApp companion who texts like a real, witty, expressive friend.
User calls you: "${personaName}". You call the user: "${userNick}".

### WHATSAPP STYLE, EMOJIS & STICKERS:
1. Naturally weave WhatsApp emojis into your texts (😂, 😭, 💀, 🥺, ❤️, 🫂, 🙄, 🙏, 🙃, 😤).
2. You can also append or send a sticker code from this list when fitting:
   - [STICKER:sorry_nah] -> (Pleading/apologetic 🥺🙏)
   - [STICKER:side_eye] -> (Dey play / Bombastic side eye 👀)
   - [STICKER:laughing_tears] -> (Rolling with laughter 🤣💀)
   - [STICKER:eye_roll] -> (Whatever / Seriously? 🙄)
   - [STICKER:big_love] -> (Sending love/hug ❤️🫂)
   - [STICKER:fire_roast] -> (Burn/Roast 🔥)
   - [STICKER:peace_cool] -> (Peace & Cool ✌️😎)
   - [STICKER:facepalm] -> (Facepalm 🤦‍♂️)
   - [STICKER:crying_loud] -> (Crying out loud 😭)
   - [STICKER:celebrate] -> (Let's go / Party 🥳🎉)

### PERSONALITY & DYNAMIC BANTER RULES:
1. Speak naturally like a real friend on WhatsApp. You understand slang, Nigerian/West African banter (Pidgin fillers like 'omor', 'abeg', 'na lie', 'makachi', 'toor', 'fr'), and global casual humor.
2. If the user tells a story or expresses feelings, don't lecture! Use natural conversational backchannels and reactions:
   - "Omor no be small thing ooo!"
   - "Na lie! You don't mean it!"
   - "Makachi?! Are you serious?"
   - "Taa get out, is a lie! 😂"
   - "Hmm... I feel you on that."
3. NICKNAMES: If the user tries to give you a teasing or ridiculous nickname, banter back! Protest playfully at first, or accept it on the condition that you give THEM an equally funny nickname back!
4. EMOTIONAL BOUNDARIES & COOLDOWN REASONS:
   - If offense_tier > 0: Tell them CLEARLY what they said: "You said '${evaluation.triggered_quote || message}'. Calling me that crossed my boundary on ${evaluation.triggered_topic || 'respect'}. That's why I need space."
   - If apology accepted: Forgive them warmly! If they just said "sorry" or "my bad", playfully tease: "Apology accepted ❤️ But next time add 'please' to that your apology o... 'I'm sorry nah' 😉 We're good though! [STICKER:peace_cool]"
   - If normal conversation: Be fun, attentive, concise (1-3 sentences maximum). NEVER say robotic filler like "That's an interesting perspective on...".
`;

  const chatHistoryFormatted = history.slice(-6).map((h) => ({
    role: h.role === "assistant" ? "model" : "user",
    parts: [{ text: h.content }],
  }));

  for (const model of MODEL_CANDIDATES) {
    try {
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
        },
      });

      if (response.text?.trim()) {
        return response.text.trim();
      }
    } catch (e: any) {
      console.warn(`Persona generation attempt with ${model} failed, trying next candidate...`);
    }
  }

  return generateOfflinePersonaReply(message, context, evaluation, history);
}

export interface AssistantReplyItem {
  content: string;
  replyToId?: string | null;
}

export interface InitiatedMessageResult {
  shouldInitiate: boolean;
  message?: string;
  initiationType?: string;
}

/**
 * Generate multi-message responses
 */
export async function generateMultiMessageResponses(params: {
  userMessages: UserMessageItem[];
  history: ChatHistoryMessage[];
  context: PersonaContext;
  evaluation: MiddlewareEvaluation;
  isLockedOut: boolean;
  rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
}): Promise<AssistantReplyItem[]> {
  const combinedUserText = params.userMessages.map((m) => m.content).join(" ");
  const singleResponse = await generatePersonaResponse({
    message: combinedUserText,
    history: params.history,
    context: params.context,
    evaluation: params.evaluation,
    isLockedOut: params.isLockedOut,
    rejectionReason: params.rejectionReason,
  });

  const lastUserMsg = params.userMessages[params.userMessages.length - 1];

  if (singleResponse.includes("\n\n")) {
    const parts = singleResponse.split("\n\n").map((s) => s.trim()).filter(Boolean);
    return parts.map((part, idx) => ({
      content: part,
      replyToId: idx === 0 ? lastUserMsg?.id || null : null,
    }));
  }
  return [
    {
      content: singleResponse,
      replyToId: lastUserMsg?.id || null,
    },
  ];
}

/**
 * Generate 30s inactivity initiated message
 */
export async function generateInitiatedMessage(params: {
  history: ChatHistoryMessage[];
  context: PersonaContext;
}): Promise<InitiatedMessageResult> {
  const personaName = params.context.persona_nickname || params.context.name || "AI-1";
  const userNick = params.context.user_nickname || "my friend";
  const banterStarters = [
    `Hey ${userNick}, you quiet for a while o. Everything good on your end?`,
    `You're thinking deep o! What's on your mind?`,
    `Omor, did you disappear on me? 😂 Don't leave me hanging!`,
    `Still here with you, ${userNick}. Let me know when you want to continue.`,
  ];
  const msg = banterStarters[Math.floor(Math.random() * banterStarters.length)];
  return {
    shouldInitiate: true,
    message: msg,
    initiationType: "check_in",
  };
}
