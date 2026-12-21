export interface ScheduledCallPlan {
  triggerAt: number;
  reason: string;
}

const STORAGE_KEY = "bestie_scheduled_call_v1";

/**
 * Parses a user + AI chat exchange to detect if a live call was agreed or scheduled:
 * - "call me in 5 mins" / "call me in 30 seconds"
 * - "call me at 11:05" / "call me at 11:05am"
 * - "can we call now" / "are you free for a call" (when AI agrees)
 */
export function detectScheduledCallFromTurn(
  userText: string,
  aiReply: string,
  nowMs = Date.now()
): ScheduledCallPlan | null {
  const u = userText.toLowerCase();
  const a = aiReply.toLowerCase();

  // If the AI explicitly refused or said it can't call right now, don't schedule
  if (/\b(can't call|cannot call|not now|maybe later|busy right now|not in the mood)\b/.test(a)) {
    return null;
  }

  const mentionsCall =
    /\b(call me|give me a call|ring me|hop on a call|free for a call|up for a call|ready for a call|wanna call|want to call|can we call|voice call|let'?s call|call now|talk on the phone)\b/.test(
      u
    );
  if (!mentionsCall) return null;

  // 1) Relative delay: "in 5 mins", "in 2 minutes", "in 30 secs"
  const relMatch = u.match(/\bin\s+(\d{1,3})\s*(sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours)\b/);
  if (relMatch) {
    const amount = Math.max(1, parseInt(relMatch[1], 10));
    const unit = relMatch[2];
    const mult = unit.startsWith("sec")
      ? 1000
      : unit.startsWith("min")
      ? 60 * 1000
      : 60 * 60 * 1000;
    const delayMs = Math.min(amount * mult, 12 * 60 * 60 * 1000);
    return {
      triggerAt: nowMs + delayMs,
      reason: `You asked me to call you in ${amount} ${unit}`,
    };
  }

  // 2) Clock time: "at 11:05", "at 11:05am", "at 2:30 pm"
  const timeMatch = u.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
  if (timeMatch) {
    let hour = parseInt(timeMatch[1], 10);
    const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const meridiem = timeMatch[3];
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      if (meridiem === "pm" && hour < 12) hour += 12;
      if (meridiem === "am" && hour === 12) hour = 0;

      const target = new Date(nowMs);
      target.setHours(hour, minute, 0, 0);
      // If user omitted am/pm and the time already passed by < 12h, try +12h or tomorrow
      if (!meridiem && target.getTime() <= nowMs && hour <= 12) {
        const plus12 = new Date(target.getTime() + 12 * 60 * 60 * 1000);
        if (plus12.getTime() > nowMs) {
          return { triggerAt: plus12.getTime(), reason: `Scheduled call for ${timeMatch[0].replace(/^at\s+/, "")}` };
        }
      }
      if (target.getTime() <= nowMs) {
        target.setDate(target.getDate() + 1);
      }
      return {
        triggerAt: target.getTime(),
        reason: `Scheduled call for ${timeMatch[0].replace(/^at\s+/, "")}`,
      };
    }
  }

  // 3) Immediate call request ("call me now", "you up for a call?") when AI agrees
  const aiAgreed =
    /\b(yes|yess+|yeah|yh|sure|alright|bet|okay|ok|i'?m free|always free|i'?m down|down for|let'?s do it|for sure|calling|ringing|pick up|answer|let'?s go|say less|on it)\b/.test(
      a
    );
  if (aiAgreed) {
    return {
      triggerAt: nowMs + 1800,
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
        triggerAt: parsed.triggerAt,
        reason: typeof parsed.reason === "string" ? parsed.reason : "Scheduled call",
      };
    }
  } catch {}
  return null;
}
