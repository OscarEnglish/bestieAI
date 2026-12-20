import { GoogleGenAI, Type } from "@google/genai";

/**
 * Sector 2 — The Brain: Sentiment & Boundary Middleware
 * Evaluates incoming user messages via Gemini Structured Outputs or heuristic fallbacks.
 * Accurately detects:
 * - Offense tier (0=none, 1=playful/minor, 2=moderate hurt/insult, 3=severe abuse)
 * - Playful cultural banter vs genuine malice
 * - Watered-down apologies (accepts "sorry", "my bad", "sorry nah", etc. with >= 80 sincerity)
 * - Specific triggered quotes and explicit cooldown reasons
 */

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

export interface SentimentPersonaContext {
  name: string;
  temperament: string;
  base_triggers: string;
  current_mood: string;
  tier: string;
  friendship_score: number;
  offense_tier: number;
  boundaries: Array<{ topic: string; flag_color: string; notes?: string | null }>;
  user_nickname?: string | null;
  persona_nickname?: string | null;
}

export const CANDIDATE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

// In-memory cooldown for exhausted/hanging (model + keyIdx) pairs so we rotate cleanly across all keys
const slotCooldownUntil = new Map<string, { until: number; reason: "quota" | "timeout" }>();

export function isModelKeyCoolingDown(model: string, keyIdx: number): boolean {
  const entry = slotCooldownUntil.get(`${model}:${keyIdx}`);
  return Boolean(entry && Date.now() < entry.until);
}

export function getModelKeyCooldown(
  model: string,
  keyIdx: number
): { until: number; reason: "quota" | "timeout" } | null {
  const entry = slotCooldownUntil.get(`${model}:${keyIdx}`);
  if (!entry || Date.now() >= entry.until) return null;
  return entry;
}

export function markModelKeyCooldown(
  model: string,
  keyIdx: number,
  ms: number = 60_000,
  reason: "quota" | "timeout" = "timeout"
): void {
  slotCooldownUntil.set(`${model}:${keyIdx}`, { until: Date.now() + ms, reason });
}

export class QuotaExhaustedError extends Error {
  renewAt: string;
  constructor(renewAt?: Date) {
    super("FREE_TIER_QUOTA_EXHAUSTED");
    this.name = "QuotaExhaustedError";
    this.renewAt = (renewAt ?? new Date(Date.now() + 60 * 60 * 1000)).toISOString();
  }
}

export function isQuotaError(err: any): boolean {
  const status = err?.status || err?.code;
  const msg = String(err?.message || "");
  return status === 429 || /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
}

export function extractRetryDelayMs(err: any): number | null {
  const msg = String(err?.message || "");
  const match = msg.match(/retry(?:Delay| in)\s*[:"]?\s*(\d+(?:\.\d+)?)\s*s/i);
  if (match && match[1]) {
    const secs = Math.ceil(Number(match[1]));
    if (secs > 0) return secs * 1000;
  }
  return null;
}

export function getGeminiApiKeys(): string[] {
  const rawSources: string[] = [];
  if (process.env.GEMINI_API_KEYS) rawSources.push(process.env.GEMINI_API_KEYS);
  if (process.env.GEMINI_API_KEY) rawSources.push(process.env.GEMINI_API_KEY);
  if (process.env.GOOGLE_API_KEY) rawSources.push(process.env.GOOGLE_API_KEY);
  for (let i = 1; i <= 10; i++) {
    const k = process.env[`GEMINI_API_KEY_${i}`];
    if (k) rawSources.push(k);
  }

  const combined = rawSources.join("\n");
  // First extract any genuine Google AI Studio keys (`AIza...`) cleanly, ignoring stray labels/notes
  const aizaMatches = combined.match(/AIza[0-9A-Za-z_-]{30,}/g) || [];
  const rawList =
    aizaMatches.length > 0 ? aizaMatches : combined.split(/[,;\r\n\s]+/);

  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of rawList) {
    const k = raw.trim().replace(/^["']|["']$/g, "");
    if (!k || k === "your-gemini-api-key-here" || seen.has(k)) continue;
    seen.add(k);
    valid.push(k);
  }
  return valid;
}

export function getGenAIClients(): GoogleGenAI[] {
  const keys = getGeminiApiKeys();
  const clients: GoogleGenAI[] = [];
  for (const key of keys) {
    try {
      clients.push(new GoogleGenAI({ apiKey: key }));
    } catch (err) {
      console.error("Failed to initialize GoogleGenAI client:", err);
    }
  }
  return clients;
}

export function getGenAIClient(): GoogleGenAI | null {
  return getGenAIClients()[0] ?? null;
}

export function hasGeminiApiKey(): boolean {
  return getGeminiApiKeys().length > 0;
}

/**
 * Heuristic boundary & sentiment evaluation with cultural banter & watered-down apology awareness.
 */
export function heuristicSentimentEvaluation(
  message: string,
  context: SentimentPersonaContext
): MiddlewareEvaluation {
  const lower = message.toLowerCase().trim();

  // 1. Watered-Down Apology Detection (Forgiving for everyday casual texting)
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
    "didn't mean it",
    "did not mean it",
    "pardon",
    "please forgive",
  ];
  // Also allow sincere banter/misunderstanding clarifications to clear a cooldown
  const deescalationClarifiers = [
    "just banter",
    "a banter",
    "it's banter",
    "its banter",
    "nothing serious",
    "not serious",
    "joking",
    "jokingly",
    "jokly",
    "just playing",
    "was playing",
    "just kidding",
    "was kidding",
    "meant it as a joke",
    "it was a joke",
    "just a joke",
    "no offense",
  ];
  const hasApologyWord = apologyKeywords.some((w) => lower.includes(w));
  const hasDeescalationClarifier =
    context.current_mood === "ANGRY" && deescalationClarifiers.some((w) => lower.includes(w));

  let is_apology = false;
  let apology_sincerity = 0;

  if (hasApologyWord || hasDeescalationClarifier) {
    is_apology = true;
    const sarcasticMarkers = ["sorry not sorry", "sorry if you felt", "if you're that sensitive"];
    const isSarcastic = sarcasticMarkers.some((m) => lower.includes(m));

    if (isSarcastic) {
      apology_sincerity = 25;
    } else {
      let score = hasApologyWord ? 85 : 80;
      if (
        lower.includes("please") ||
        lower.includes("nah") ||
        lower.includes("na") ||
        lower.includes("abeg") ||
        lower.includes("really")
      ) {
        score = 95;
      }
      apology_sincerity = Math.min(100, score);
    }
  }

  // 2. Playful banter check (distinguish cultural/friendly teasing from actual abuse)
  const isAI2 = (context.name || "").toUpperCase().includes("AI-2");
  const playfulIndicators = [
    "😂", "🤣", "lol", "lmao", "kidding", "joke", "joking", "jokly", "jokingly",
    "banter", "dey play", "abi", "joor", "guy", "abeg", "wink", "😉", "friend",
    "i'm great", "im great", "i'm good", "im good", "haha", "hehe", "nothing serious",
  ];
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

  // Genuine hostile insults (removed everyday casual banter words like "fool", "nonsense", "craze", "are you mad")
  const hostileInsults = [
    "you are stupid",
    "you're stupid",
    "so stupid",
    "you are an idiot",
    "you're an idiot",
    "shut up",
    "you're useless",
    "you are useless",
    "you're pathetic",
    "you are pathetic",
    "get lost",
    "dumbass",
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
  } else if (hostileInsults.some((insult) => lower.includes(insult))) {
    const matched = hostileInsults.find((insult) => lower.includes(insult)) || "insult";
    // AI-2 is thick-skinned and loves roasts/banter — never locks out on casual insults
    if (isAI2 || isPlayful) {
      offense_tier = 0;
      is_banter = true;
      sentiment_score = 0.3;
      friendship_delta = 1;
    } else {
      offense_tier = 1;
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
 * Primary Sentiment & Boundary Evaluation using Gemini Structured Outputs with Candidate Model Fallback.
 */
export async function evaluateSentimentWithGemini(
  message: string,
  context: SentimentPersonaContext
): Promise<MiddlewareEvaluation> {
  const clients = getGenAIClients();
  if (clients.length === 0) {
    return heuristicSentimentEvaluation(message, context);
  }

  // Fast-path obvious short, harmless casual messages when NEUTRAL (saves ~1-2s per text)
  const cleanMsg = message.trim();
  if (context.current_mood === "NEUTRAL" && cleanMsg.length <= 45) {
    const heuristic = heuristicSentimentEvaluation(cleanMsg, context);
    const maybeSensitive =
      /\b(hate|fuck|bitch|stupid|idiot|fool|mad|crazy|trash|useless|shut up|get lost|sorry|my bad|sry|apolog|lie|lying|fake)\b/i.test(
        cleanMsg
      );
    if (heuristic.offense_tier === 0 && !heuristic.is_apology && !maybeSensitive) {
      return heuristic;
    }
  }

  const prompt = `
You are the Sentiment, Boundary, and Relationship Safety Evaluator for Bestie AI.
Evaluate the incoming USER MESSAGE against the persona's triggers, active dynamic boundaries, and relationship context.

### CONTEXT
- Persona Name: ${context.name}
- Nicknames: User calls persona "${context.persona_nickname || "None"}", Persona calls user "${context.user_nickname || "None"}"
- Relationship Tier: ${context.tier} (Friendship Score: ${context.friendship_score}/100)
- Current Mood: ${context.current_mood}

### IMPORTANT CULTURAL, FEEDBACK & BANTER RULES:
- CONSTRUCTIVE FEEDBACK, OPINIONS & FRUSTRATION:
  - Opinions about your name, style, or conversation (e.g., "AI-1, pretty lame", "that's kinda boring", "what's with you?") are NOT personal abuse. Set offense_tier = 0.
  - General swearing/exclamations of frustration NOT aimed as a personal attack (e.g., "fuck. like i said...", "damn that's crazy") are NOT boundary violations. Set offense_tier = 0.
  - Honest feedback or questions about how you talk ("what do you think, maybe an upgrade", "not act like a bot") are NEVER an offense. Set offense_tier = 0 and is_malicious = false.
- Distinguish playful cultural teasing (e.g. Nigerian/informal banter like "I'm great fool", "you dey mad o", "get out joor", "dey play", "na lie", teasing nicknames) from genuinely malicious abuse.
- Playful banter = offense_tier 0, is_banter true.
- PERSONA-SPECIFIC RULE FOR AI-2: If Persona Name is "AI-2", remember AI-2 is thick-skinned and enjoys roasts/banter. Casual teasing words ("fool", "idiot", "dumb", "nonsense") are NEVER an offense for AI-2 (offense_tier = 0, is_banter = true). Only severe hate/harassment or dishonesty/manipulation triggers AI-2.
- DE-ESCALATION & CLARIFICATION: If Current Mood is ANGRY and the user apologizes OR sincerely explains it was a joke/banter/nothing serious (e.g. "it's just banter nothing serious", "I was joking", "didn't mean it like that"), set is_apology = true, apology_sincerity = 85, offense_tier = 0 so the cooldown deactivates immediately.
- Only set offense_tier >= 2 for genuine, unambiguous malicious personal attacks or hate/harassment directed AT you.
- WATERED-DOWN APOLOGY RULE vs QUOTED APOLOGIES:
  - Everyday people text "sorry", "im sorry", "my bad", "mb", or "sorry nah". A genuine short apology has apology_sincerity >= 80 and is_apology = true.
  - HOWEVER, if the user is merely QUOTING or questioning the word "sorry" (e.g., "till i say 'i'm sorry'?", "why do I have to say sorry?"), that is NOT an apology — set is_apology = false and apology_sincerity = 0.
- If offense_tier > 0, provide triggered_quote (the exact word or phrase that was offensive) and cooldown_reason (explanation of the boundary crossed).

USER MESSAGE: "${message}"
`;

  for (const model of CANDIDATE_MODELS) {
    for (let keyIdx = 0; keyIdx < clients.length; keyIdx++) {
      const ai = clients[keyIdx];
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
      } catch {
        console.warn(`Evaluation attempt with ${model} (key #${keyIdx + 1}) failed, rotating...`);
      }
    }
  }

  return heuristicSentimentEvaluation(message, context);
}

export const evaluateMessageWithGemini = evaluateSentimentWithGemini;

