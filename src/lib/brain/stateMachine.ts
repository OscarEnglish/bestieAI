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
