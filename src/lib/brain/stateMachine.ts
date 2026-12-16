import { Mood, FlagColor } from "@prisma/client";
import { MiddlewareEvaluation } from "./sentiment";

/**
 * Sector 2 — The Brain: State Machine
 * Governs:
 * - Relationship tier math (Stranger → Bestie)
 * - Cooldown duration calculations
 * - Mood shifts (NEUTRAL ↔ ANGRY)
 * - Apology unlock & sincerity logic
 * - Fluid Flag Calibration (RED → ORANGE → YELLOW → GREEN)
 */

export const MAX_DAILY_FRIENDSHIP_XP = 12;

export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Caps positive friendship score gains per UTC day so reaching "Bestie" (81+)
 * takes ~5–7 real days of genuine connection rather than one afternoon.
 * Negative deltas (offenses/decay) are never capped.
 */
export function applyDailyXpCap(params: {
  currentScore: number;
  rawDelta: number;
  dailyXpGain?: number | null;
  dailyXpDate?: string | null;
  now?: Date;
}): {
  nextScore: number;
  nextTier: string;
  nextDailyXpGain: number;
  nextDailyXpDate: string;
} {
  const now = params.now || new Date();
  const todayKey = getUtcDateKey(now);
  const usedToday = params.dailyXpDate === todayKey ? Math.max(0, params.dailyXpGain || 0) : 0;

  let appliedDelta = params.rawDelta;
  let nextDailyXpGain = usedToday;

  if (appliedDelta > 0) {
    const remaining = Math.max(0, MAX_DAILY_FRIENDSHIP_XP - usedToday);
    appliedDelta = Math.min(appliedDelta, remaining);
    nextDailyXpGain = usedToday + appliedDelta;
  }

  const nextScore = Math.max(0, Math.min(100, params.currentScore + appliedDelta));
  return {
    nextScore,
    nextTier: calculateTier(nextScore),
    nextDailyXpGain,
    nextDailyXpDate: todayKey,
  };
}

export interface InactivityDecayResult {
  shouldTrigger: boolean;
  severity: "NONE" | "TEASE" | "ANNOYED" | "HURT";
  hoursAway: number;
  scoreDrop: number;
  nextScore: number;
  previousTier: string;
  nextTier: string;
  revokedBestie: boolean;
  droppedTier: boolean;
  nextMood: Mood;
}

/**
 * Balanced inactivity decay curve:
 * - 10–24h away: playful tease, 0 score drop.
 * - 24–48h away: annoyed callout, -5 score drop.
 * - 48h+ away: hurt/angry callout, -12 score drop (can revoke Bestie → Close Friend).
 */
export function computeInactivityDecay(params: {
  currentScore: number;
  currentTier: string;
  currentMood: Mood;
  lastUserMessageAt: Date | null;
  lastDecayAppliedAt?: Date | null;
  now?: Date;
}): InactivityDecayResult {
  const now = params.now || new Date();
  const base: InactivityDecayResult = {
    shouldTrigger: false,
    severity: "NONE",
    hoursAway: 0,
    scoreDrop: 0,
    nextScore: params.currentScore,
    previousTier: params.currentTier,
    nextTier: params.currentTier,
    revokedBestie: false,
    droppedTier: false,
    nextMood: params.currentMood,
  };

  if (!params.lastUserMessageAt) return base;
  const hoursAway = (now.getTime() - new Date(params.lastUserMessageAt).getTime()) / (1000 * 60 * 60);
  if (hoursAway < 10) return base;

  // Never apply inactivity decay/callout more than once every 18 hours
  if (params.lastDecayAppliedAt) {
    const hoursSinceLastDecay =
      (now.getTime() - new Date(params.lastDecayAppliedAt).getTime()) / (1000 * 60 * 60);
    if (hoursSinceLastDecay < 18) return base;
  }

  let severity: "TEASE" | "ANNOYED" | "HURT" = "TEASE";
  let scoreDrop = 0;
  let nextMood = params.currentMood;

  if (hoursAway >= 48) {
    severity = "HURT";
    scoreDrop = 12;
    nextMood = params.currentMood === Mood.ANGRY ? Mood.ANGRY : Mood.ANNOYED;
  } else if (hoursAway >= 24) {
    severity = "ANNOYED";
    scoreDrop = 5;
    nextMood = params.currentMood === Mood.ANGRY ? Mood.ANGRY : Mood.ANNOYED;
  }

  const nextScore = Math.max(0, params.currentScore - scoreDrop);
  const nextTier = calculateTier(nextScore);
  const droppedTier = nextTier !== params.currentTier && nextScore < params.currentScore;
  const revokedBestie = params.currentTier === "Bestie" && nextTier !== "Bestie";

  return {
    shouldTrigger: true,
    severity,
    hoursAway: Math.round(hoursAway),
    scoreDrop,
    nextScore,
    previousTier: params.currentTier,
    nextTier,
    revokedBestie,
    droppedTier,
    nextMood,
  };
}

export function calculateTier(score: number): string {
  if (score <= 20) return "Stranger";
  if (score <= 40) return "Acquaintance";
  if (score <= 60) return "Casual Friend";
  if (score <= 80) return "Close Friend";
  return "Bestie";
}

export function getCooldownDurationMs(offenseTier: number): number {
  switch (offenseTier) {
    case 1:
      return 15 * 60 * 1000; // 15 mins
    case 2:
      return 60 * 60 * 1000; // 1 hour
    case 3:
      return 120 * 60 * 1000; // 2 hours
    default:
      return 0;
  }
}

export interface StateMachineParams {
  currentMood: Mood;
  currentFriendshipScore: number;
  currentTier: string;
  currentCooldownUntil: Date | null;
  currentOffenseTier: number;
  evaluation: MiddlewareEvaluation;
  now?: Date;
}

export interface StateMachineResult {
  nextMood: Mood;
  nextCooldownUntil: Date | null;
  nextOffenseTier: number;
  nextFriendshipScore: number;
  nextTier: string;
  isLocked: boolean;
  rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
}

/**
 * Computes mood shifts, apology unlock, and cooldown expiration.
 */
export function computeStateTransition(params: StateMachineParams): StateMachineResult {
  const {
    currentMood,
    currentFriendshipScore,
    currentCooldownUntil,
    currentOffenseTier,
    evaluation,
    now = new Date(),
  } = params;

  const isCurrentlyLocked =
    currentMood === Mood.ANGRY &&
    currentCooldownUntil !== null &&
    new Date(currentCooldownUntil) > now;

  let nextMood = currentMood;
  let nextCooldownUntil = currentCooldownUntil;
  let nextOffenseTier = currentOffenseTier;
  let nextFriendshipScore = currentFriendshipScore;
  let isLocked = isCurrentlyLocked;
  let rejectionReason: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY" | undefined = undefined;

  if (isCurrentlyLocked) {
    // Watered-down apology check (sincerity >= 50 clears or softens cooldown)
    if (evaluation.is_apology && evaluation.apology_sincerity >= 50) {
      if (currentOffenseTier === 3) {
        // Halve remaining cooldown for severe offense
        const remaining = new Date(currentCooldownUntil!).getTime() - now.getTime();
        const halvedRemaining = Math.max(0, Math.floor(remaining / 2));
        nextCooldownUntil = new Date(now.getTime() + halvedRemaining);
        nextMood = Mood.NEUTRAL;
        isLocked = false;
      } else {
        nextCooldownUntil = null;
        nextMood = Mood.NEUTRAL;
        nextOffenseTier = 0;
        isLocked = false;
      }

      nextFriendshipScore = Math.max(
        0,
        Math.min(100, currentFriendshipScore + evaluation.friendship_delta)
      );
    } else {
      const isInsincere = evaluation.is_apology && evaluation.apology_sincerity < 50;
      if (isInsincere) {
        nextFriendshipScore = Math.max(
          0,
          Math.min(100, currentFriendshipScore + evaluation.friendship_delta)
        );
      }
      isLocked = true;
      rejectionReason = isInsincere ? "INSINCERE_APOLOGY" : "LOCKED_OUT_NORMAL_CHAT";
    }
  } else {
    // Check if cooldown expired naturally while away
    if (
      currentMood === Mood.ANGRY &&
      currentCooldownUntil !== null &&
      new Date(currentCooldownUntil) <= now
    ) {
      nextMood = Mood.NEUTRAL;
      nextCooldownUntil = null;
      nextOffenseTier = 0;
    }

    if (evaluation.offense_tier > 0) {
      nextMood = Mood.ANGRY;
      nextOffenseTier = evaluation.offense_tier;
      const cooldownMs = getCooldownDurationMs(evaluation.offense_tier);
      nextCooldownUntil = new Date(now.getTime() + cooldownMs);
      isLocked = true;
    } else {
      nextMood = Mood.NEUTRAL;
    }

    nextFriendshipScore = Math.max(
      0,
      Math.min(100, currentFriendshipScore + evaluation.friendship_delta)
    );
  }

  const nextTier = calculateTier(nextFriendshipScore);

  return {
    nextMood,
    nextCooldownUntil,
    nextOffenseTier,
    nextFriendshipScore,
    nextTier,
    isLocked,
    rejectionReason,
  };
}

export interface CalibrationTarget {
  id: string;
  topic: string;
  flag_color: FlagColor;
  interaction_count: number;
  harmless_streak: number;
}

export interface CalibrationResult {
  updatedBoundary?: {
    id: string;
    flag_color: FlagColor;
    interaction_count: number;
    harmless_streak: number;
  };
  notice: string | null;
}

/**
 * Fluid Flag Calibration (RED → ORANGE → YELLOW → GREEN)
 * Automatically softens boundary flags after 3 harmless streaks for Casual Friend or higher.
 */
export function calibrateBoundaryFlag(
  boundaries: CalibrationTarget[],
  evaluation: MiddlewareEvaluation,
  tier: string
): CalibrationResult {
  if (!evaluation.triggered_topic) {
    return { notice: null };
  }

  const isEligibleTier = ["Casual Friend", "Close Friend", "Bestie"].includes(tier);

  const matchingBoundary = boundaries.find(
    (b) =>
      b.topic.toLowerCase().includes(evaluation.triggered_topic!.toLowerCase()) ||
      evaluation.triggered_topic!.toLowerCase().includes(b.topic.toLowerCase())
  );

  if (!matchingBoundary) {
    return { notice: null };
  }

  let streak = matchingBoundary.harmless_streak;
  let count = matchingBoundary.interaction_count + 1;
  let flag = matchingBoundary.flag_color;
  let notice: string | null = null;

  if (!evaluation.is_malicious && evaluation.offense_tier <= 1 && isEligibleTier) {
    streak += 1;
    if (streak >= 3) {
      if (flag === FlagColor.RED) flag = FlagColor.ORANGE;
      else if (flag === FlagColor.ORANGE) flag = FlagColor.YELLOW;
      else if (flag === FlagColor.YELLOW) flag = FlagColor.GREEN;

      streak = 0;
      notice = `Boundary '${matchingBoundary.topic}' calibrated: downgraded to ${flag} after repeated harmless banter.`;
    }
  } else if (evaluation.is_malicious || evaluation.offense_tier >= 2) {
    streak = 0;
  }

  return {
    updatedBoundary: {
      id: matchingBoundary.id,
      flag_color: flag,
      interaction_count: count,
      harmless_streak: streak,
    },
    notice,
  };
}
