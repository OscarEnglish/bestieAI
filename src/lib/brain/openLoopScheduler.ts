export interface OpenLoopPlan {
  id: string;
  topic: string;
  userMessage: string;
  triggerAt: number;
  personaId?: string;
  conversationId?: string | null;
}

const STORAGE_KEY = "bestie_open_loop_v1";

const EVENT_RULES: Array<{ pattern: RegExp; label: string; defaultDelayMin: number }> = [
  { pattern: /\b(interview|pitch|presentation|viva|defense)\b/i, label: "interview/pitch", defaultDelayMin: 50 },
  { pattern: /\b(exam|test|quiz|midterm)\b/i, label: "test/exam", defaultDelayMin: 55 },
  { pattern: /\b(date|link up|meeting (him|her|them)|talk to (him|her|them|my crush|my ex|my boss))\b/i, label: "hangout/talk", defaultDelayMin: 50 },
  { pattern: /\b(cook|cooking|making food|indomie|frying|baking)\b/i, label: "cooking", defaultDelayMin: 30 },
  { pattern: /\b(nap|power nap|quick sleep)\b/i, label: "nap", defaultDelayMin: 40 },
  { pattern: /\b(gym|workout|run|training)\b/i, label: "workout", defaultDelayMin: 55 },
  { pattern: /\b(class|lecture|meeting|appointment|errand)\b/i, label: "meeting/class", defaultDelayMin: 50 },
];

const UPCOMING_CUE =
  /\b(about to|going to|gonna|heading to|entering|starting|wish me luck|in \d+|right now|brb|be back)\b/i;

/**
 * Detects when the user mentions an upcoming real-life activity ("about to write a test",
 * "going to cook", "entering an interview in 20 mins") so Bestie AI can follow up naturally
 * right after it finishes — instead of spamming blindly every 30 minutes.
 */
export function detectOpenLoopFromMessage(
  userText: string,
  params?: { personaId?: string; conversationId?: string | null; nowMs?: number }
): OpenLoopPlan | null {
  const text = (userText || "").trim();
  if (!text || text.length < 6) return null;

  const matchedRule = EVENT_RULES.find((r) => r.pattern.test(text));
  if (!matchedRule) return null;
  if (!UPCOMING_CUE.test(text)) return null;

  const nowMs = params?.nowMs ?? Date.now();
  let delayMin = matchedRule.defaultDelayMin;

  // If user gave a time ("in 20 mins", "in 1 hour"), follow up AFTER it ends
  const rel = text.toLowerCase().match(/\bin\s+(\d{1,2})\s*(min|mins|minute|minutes|hr|hrs|hour|hours)\b/);
  if (rel) {
    const val = Math.max(1, parseInt(rel[1], 10));
    const baseMin = rel[2].startsWith("hr") || rel[2].startsWith("hour") ? val * 60 : val;
    delayMin = Math.min(180, baseMin + 25);
  }

  return {
    id: `loop-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
    topic: matchedRule.label,
    userMessage: text.slice(0, 220),
    triggerAt: nowMs + delayMin * 60 * 1000,
    personaId: params?.personaId,
    conversationId: params?.conversationId,
  };
}

export function saveOpenLoop(plan: OpenLoopPlan | null): void {
  try {
    if (!plan) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
  } catch {}
}

export function loadOpenLoop(): OpenLoopPlan | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.triggerAt === "number" && typeof parsed?.userMessage === "string") {
      return parsed as OpenLoopPlan;
    }
  } catch {}
  return null;
}
