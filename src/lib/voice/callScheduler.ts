export interface ScheduledCallPlan {
  id: string;
  triggerAt: number;
  reason: string;
}

const STORAGE_KEY = "bestie_scheduled_call_v1";

function parseClockTime(text: string, nowMs: number): { triggerAt: number; label: string } | null {
  const match = text.match(/\b(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?\b/i) ||
    text.match(/\b(?:at\s+)(\d{1,2})\s*(am|pm)\b/i);
  if (!match) return null;

  let hour = parseInt(match[1], 10);
  const hasColon = match[0].includes(":");
  const minute = hasColon ? parseInt(match[2], 10) : 0;
  const meridiem = (hasColon ? match[3] : match[2])?.toLowerCase();

  if (Number.isNaN(hour) || Number.isNaN(minute) || hour > 23 || minute > 59) return null;
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;

  const target = new Date(nowMs);
  target.setHours(hour, minute, 0, 0);

  if (!meridiem && target.getTime() <= nowMs && hour <= 12) {
    const plus12 = new Date(target.getTime() + 12 * 60 * 60 * 1000);
    if (plus12.getTime() > nowMs) {
      return { triggerAt: plus12.getTime(), label: match[0].replace(/^at\s+/i, "").trim() };
    }
  }
  if (target.getTime() <= nowMs) {
    // If within 60 seconds of current minute (e.g. "2:09am is fine" at 2:09:15), ring right away!
    if (nowMs - target.getTime() <= 60 * 1000) {
      return { triggerAt: nowMs + 1500, label: match[0].replace(/^at\s+/i, "").trim() };
    }
    target.setDate(target.getDate() + 1);
  }
  return { triggerAt: target.getTime(), label: match[0].replace(/^at\s+/i, "").trim() };
}

/**
 * Unlimited call scheduler & trigger detector:
 * 1) Relative time: "call me in 5 mins" / "in 30 secs"
 * 2) Clock time in user's own timezone: "2:09am is fine", "call me at 11:05am"
 * 3) Immediate call ONLY when AI explicitly says it's calling/ringing right now
 *    OR user explicitly says "call now / call me / call again" and AI agrees.
 *    Does NOT call immediately if user only asked "free for a call?" and AI asks when.
 */
export function detectScheduledCallFromTurn(
  userText: string,
  aiReply: string,
  nowMs = Date.now()
): ScheduledCallPlan | null {
  const u = userText.toLowerCase();
  const a = aiReply.toLowerCase();
  const makeId = () => `call-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;

  // If AI explicitly declined or asked "when / now or later?", wait for user confirmation
  if (/\b(can't call|cannot call|not now|maybe later|busy right now|not in the mood)\b/.test(a)) {
    return null;
  }

  // 1) Relative delay in user message ("in 5 mins", "in 30 secs")
  const relMatch = u.match(/\bin\s+(\d{1,3})\s*(sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours)\b/);
  if (relMatch && /\b(call|ring|talk)\b/.test(`${u} ${a}`)) {
    const amount = Math.max(1, parseInt(relMatch[1], 10));
    const unit = relMatch[2];
    const mult = unit.startsWith("sec") ? 1000 : unit.startsWith("min") ? 60 * 1000 : 60 * 60 * 1000;
    const delayMs = Math.min(amount * mult, 12 * 60 * 60 * 1000);
    return {
      id: makeId(),
      triggerAt: nowMs + delayMs,
      reason: `Scheduled call (${amount} ${unit})`,
    };
  }

  // 2) Specific clock time (e.g. "2:09am is fine" or "call me at 11:05am")
  const isAskingCurrentTime = /\b(what'?s the time|what time is it|time zone|timezone)\b/.test(u);
  if (!isAskingCurrentTime) {
    const callContext = /\b(call|ring|lock(?:ing|ed)? it in|fine|works|good|okay|ok|bet|say less)\b/.test(`${u} ${a}`);
    if (callContext) {
      const clock = parseClockTime(u, nowMs);
      if (clock) {
        return {
          id: makeId(),
          triggerAt: clock.triggerAt,
          reason: `Scheduled call for ${clock.label}`,
        };
      }
    }
  }

  // 3) AI explicitly says it's calling/ringing right now (works unlimited times, e.g. "oya call again" -> "bet, ringing you right now!")
  const aiCallingNow =
    /\b(calling you|ringing you|calling right now|ringing right now|calling now|ringing now|pick up the phone|answer your phone)\b/.test(
      a
    );
  if (aiCallingNow) {
    return {
      id: makeId(),
      triggerAt: nowMs + 1400,
      reason: "Bestie AI is calling you now",
    };
  }

  // 4) User explicitly commanded an immediate call ("call me", "call now", "call again") and AI agreed without asking when
  const explicitImmediateAsk =
    /\b(call me now|call now|call me nah|call again|ring me now|ring again|yes call|yeah call|call me right now)\b/.test(
      u
    );
  const aiAskedWhen = /\b(now or later|what time|when should|when do you want)\b/.test(a);
  const aiAgreed = /\b(yes|yess+|yeah|yh|sure|alright|bet|okay|ok|say less|on it|let'?s go)\b/.test(a);
  if (explicitImmediateAsk && aiAgreed && !aiAskedWhen) {
    return {
      id: makeId(),
      triggerAt: nowMs + 1400,
      reason: "Bestie AI is calling you now",
    };
  }

  return null;
}

export function saveScheduledCall(plan: ScheduledCallPlan | null): void {
  try {
    if (!plan) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    }
  } catch {}
}

export function loadScheduledCall(): ScheduledCallPlan | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.triggerAt === "number") {
      return {
        id: typeof parsed.id === "string" ? parsed.id : `call-${parsed.triggerAt}`,
        triggerAt: parsed.triggerAt,
        reason: typeof parsed.reason === "string" ? parsed.reason : "Scheduled call",
      };
    }
  } catch {}
  return null;
}
