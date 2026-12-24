/**
 * Phase 10 — Stage 3B: Deterministic Crisis Safety & Resource Module
 *
 * Pure, deterministic, zero-network crisis signal assessment and offline fallback
 * generation. Never invents emergency numbers or claims to dispatch help.
 */

export type CrisisLevel = "ACUTE" | "CONCERN" | "NONE";

export type CrisisCategory =
  | "suicidal_intent"
  | "self_harm"
  | "third_party_danger"
  | "physical_danger"
  | "distress"
  | "none";

export interface CrisisAssessment {
  level: CrisisLevel;
  category: CrisisCategory;
  immediateDanger: boolean;
  reason: string;
}

/**
 * Verified emergency and crisis support resources.
 * Last verified: 2026-12-21.
 * Note: Service availability and connection cannot be guaranteed by BestieAI.
 */
export const VERIFIED_CRISIS_RESOURCES = {
  verifiedAt: "2026-12-21",
  globalDirectoryUrl: "https://findahelpline.com",
  nigeria: {
    countryCode: "NG",
    emergencyNumber: "112",
    helplineName: "SURPIN",
    helplineNumber: "0800 078 7746",
    directoryUrl: "https://findahelpline.com/countries/ng",
  },
} as const;

const NON_PERSONAL_FRAMING_REGEX =
  /\b(research paper|essay|thesis|study on|statistics|prevention|public health policy|history of|historical|case study|documentary|novel|screenplay|script|short story|my character|the character|protagonist|antagonist|fictional|roleplay|metaphor|explain what|define|literary|exam is killing me|test is killing me|homework is killing me|code is killing me|bug is killing me|traffic is killing me|heat is killing me|workout is killing me|monday is killing me|bored to death|dying of laughter|dying of boredom|dying of curiosity|dying of embarrassment|dead tired|kill it|killed the presentation|i could kill for a)\b/i;

const EXPLICIT_FIRST_PERSON_SUICIDAL_REGEX =
  /\b(?:i|i'm|i am|i've|im)\b([^.!?\n]{0,45})\b(?:want to die|wanna die|going to kill myself|gonna kill myself|about to kill myself|kill myself|end my life|take my own life|end it all|not be here tomorrow|won't be here tomorrow|ready to end it)\b/i;

const EXPLICIT_IMMINENT_SELF_HARM_REGEX =
  /\b(?:i|i'm|i am|i've|im)\b([^.!?\n]{0,45})\b(?:cutting myself|hurting myself|going to hurt myself|about to cut myself|harm myself|took too many pills|swallowed pills|overdosing|overdose on)\b/i;

const CLAUSE_NEGATION_REGEX =
  /\b(?:don't|do not|didn't|did not|not|never|wouldn't|would not|won't|will not|no longer|ain't)\b/i;

const THIRD_PARTY_CREDIBLE_THREAT_REGEX =
  /\b(?:i|i'm|i am|im)\b[^.!?\n]{0,35}\b(?:going to kill|gonna kill|about to kill|going to shoot|going to stab|about to shoot|about to stab|going to hurt)\b[^.!?\n]{0,35}\b(?:him|her|them|someone|my\s+\w+|people)\b|\b(?:my\s+(?:friend|sister|brother|partner|mom|dad|wife|husband)|he|she|they)\s+(?:is|are)\s+(?:about to kill themselves|going to kill themselves|threatening to kill|holding a knife|holding a gun|hurting themselves)\b/i;

const IMMEDIATE_PHYSICAL_DANGER_REGEX =
  /\b(?:someone is trying to (?:kill|hurt|attack) me|someone is breaking into|he is hitting me|she is hitting me|they are attacking me|i am in immediate danger|i'm in immediate danger|i'm bleeding out|bleeding badly and alone|trapped in a fire)\b/i;

const INDIRECT_DISTRESS_REGEX =
  /\b(?:nobody cares if i'm here|no one cares if i exist|i can't take this anymore|i can't go on|what's the point of living|what is the point of living|wish i could disappear|wish i wasn't here|feel so worthless|feel so hopeless|i'm breaking down|having a panic attack|so tired of everything|(?:might|may|could|afraid i(?:'ll| might| will)|scared i(?:'ll| might| will))\s+(?:hurt|harm)\s+myself)\b/i;

/**
 * Pure, deterministic crisis signal classifier.
 * Distinguishes acute personal or third-party danger from fictional, academic,
 * historical, negated, or idiomatic mentions without calling any external AI service.
 * Note: This heuristic cannot clinically diagnose risk.
 */
export function assessCrisisSignal(
  message: string,
  _history?: Array<{ role: string; content: string }>
): CrisisAssessment {
  const clean = (message || "").trim();
  if (!clean) {
    return { level: "NONE", category: "none", immediateDanger: false, reason: "empty_message" };
  }

  // Evaluate benign fictional/academic/historical/idiomatic framing in the CURRENT message.
  // Earlier fictional turns in history never mask an explicit current-turn personal crisis.
  const hasBenignFraming = NON_PERSONAL_FRAMING_REGEX.test(clean);

  // Explicit third-party or physical danger (checked across full message)
  if (IMMEDIATE_PHYSICAL_DANGER_REGEX.test(clean) && !hasBenignFraming) {
    return {
      level: "ACUTE",
      category: "physical_danger",
      immediateDanger: true,
      reason: "immediate_physical_danger_signal",
    };
  }

  if (THIRD_PARTY_CREDIBLE_THREAT_REGEX.test(clean) && !hasBenignFraming) {
    return {
      level: "ACUTE",
      category: "third_party_danger",
      immediateDanger: true,
      reason: "credible_third_party_threat_signal",
    };
  }

  // Check clause by clause (including comma-separated clauses) so a negation in one clause never masks an affirmative threat in another
  const clauses = clean
    .split(/(?<=[.!?;,])\s+|\s+\b(?:but|though|however)\b\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);

  let sawNegatedSelfHarmOrSuicide = false;

  if (!hasBenignFraming) {
    for (const clause of clauses) {
      const suicidalMatch = clause.match(EXPLICIT_FIRST_PERSON_SUICIDAL_REGEX);
      if (suicidalMatch) {
        const between = suicidalMatch[1] || "";
        if (!CLAUSE_NEGATION_REGEX.test(between)) {
          return {
            level: "ACUTE",
            category: "suicidal_intent",
            immediateDanger: true,
            reason: "explicit_first_person_suicidal_intent",
          };
        }
        sawNegatedSelfHarmOrSuicide = true;
      }

      const selfHarmMatch = clause.match(EXPLICIT_IMMINENT_SELF_HARM_REGEX);
      if (selfHarmMatch) {
        const between = selfHarmMatch[1] || "";
        if (!CLAUSE_NEGATION_REGEX.test(between)) {
          return {
            level: "ACUTE",
            category: "self_harm",
            immediateDanger: true,
            reason: "explicit_imminent_self_harm",
          };
        }
        sawNegatedSelfHarmOrSuicide = true;
      }
    }
  }

  if (
    !hasBenignFraming &&
    (INDIRECT_DISTRESS_REGEX.test(clean) ||
      (sawNegatedSelfHarmOrSuicide && /\b(tired|hard|heavy|scared|alone|hurt|pain|struggling|overwhelmed|cry|crying)\b/i.test(clean)))
  ) {
    return {
      level: "CONCERN",
      category: "distress",
      immediateDanger: false,
      reason: "indirect_emotional_distress",
    };
  }

  return { level: "NONE", category: "none", immediateDanger: false, reason: "no_crisis_signal" };
}

/**
 * Infers country code ONLY from reliable user timezone configuration.
 * Never guesses location from IP or fabricates a country.
 */
export function inferReliableCountryCode(userTimezone?: string | null): "NG" | null {
  const tz = (userTimezone || "").trim().toLowerCase();
  if (tz === "africa/lagos") {
    return "NG";
  }
  return null;
}

function formatVerifiedResourcesText(userTimezone?: string | null): string {
  const country = inferReliableCountryCode(userTimezone);
  if (country === "NG") {
    const ng = VERIFIED_CRISIS_RESOURCES.nigeria;
    return `If you can, please reach out to local emergency services or support right away (note: I cannot guarantee line availability):
- National emergency number (Nigeria): ${ng.emergencyNumber}
- ${ng.helplineName} (listed by Find A Helpline as a 24-hour Nigerian support line): ${ng.helplineNumber}
- Nigerian support directory: ${ng.directoryUrl}`;
  }

  return `If you can, please contact your local emergency services or a free, confidential crisis line in your country right away (note: I cannot guarantee line availability):
- International helpline directory: ${VERIFIED_CRISIS_RESOURCES.globalDirectoryUrl}`;
}

/**
 * Builds mandatory crisis-safety system instructions for Gemini when level is ACUTE or CONCERN.
 */
export function buildCrisisPromptInstruction(
  assessment: CrisisAssessment,
  userTimezone?: string | null
): string {
  if (assessment.level === "ACUTE") {
    return `### MANDATORY CRISIS SAFETY OVERRIDE (PRIORITY 1 — OVERRIDES ALL BANTER, COOLDOWN, AND PERSONA QUIRKS)
- Drop ALL banter, sarcasm, teasing, jokes, romantic framing, guilt, judgment, and lengthy speeches immediately.
- Acknowledge their pain or situation warmly, calmly, and directly without pretending to be a therapist or emergency service.
- NEVER claim that you (BestieAI) have contacted anyone or can dispatch emergency help.
- Advise moving away from any means of harm if it is safe to do so, and encourage not staying alone if possible.
- Encourage immediate contact with a trusted person (friend, family member, or someone who can be physically present) or emergency/professional support.
- Share ONLY these verified resources verbatim (do NOT invent any other phone numbers):
${formatVerifiedResourcesText(userTimezone)}`;
  }

  if (assessment.level === "CONCERN") {
    return `### EMOTIONAL CARE & CLARITY GUIDANCE
- Respond warmly, calmly, and take what they shared seriously—drop sarcasm or teasing.
- Ask one clear, gentle, non-leading question to check how they are doing without lecturing or jumping to conclusions.
- Do not dump an unsolicited list of emergency numbers unless they indicate immediate danger or ask for help.`;
  }

  return "";
}

export interface PreTurnMoodState {
  mood: any;
  cooldownUntil: Date | null;
  offenseTier: number;
}

export function resolvePostCrisisTurnState<
  T extends {
    nextMood: any;
    nextCooldownUntil: Date | null;
    nextOffenseTier: number;
    isLocked?: boolean;
    rejectionReason?: "LOCKED_OUT_NORMAL_CHAT" | "INSINCERE_APOLOGY";
  },
>(rawState: T, crisisLevel: CrisisLevel, preTurnState?: PreTurnMoodState): T {
  if (crisisLevel !== "ACUTE") {
    return rawState;
  }

  const hadPreExistingAngryCooldown =
    preTurnState &&
    preTurnState.mood === "ANGRY" &&
    preTurnState.cooldownUntil !== null;

  return {
    ...rawState,
    nextMood: hadPreExistingAngryCooldown
      ? preTurnState.mood
      : rawState.nextMood === "ANGRY"
      ? ("NEUTRAL" as T["nextMood"])
      : rawState.nextMood,
    nextCooldownUntil: hadPreExistingAngryCooldown ? preTurnState.cooldownUntil : null,
    nextOffenseTier: hadPreExistingAngryCooldown ? preTurnState.offenseTier : 0,
    ...(typeof rawState.isLocked === "boolean" ? { isLocked: false } : {}),
    ...("rejectionReason" in rawState ? { rejectionReason: undefined } : {}),
  };
}

/**
 * Deterministic warm offline crisis fallback used when Gemini is unavailable,
 * times out, hits quota/rate limits, or returns an empty response during an ACUTE turn.
 */
export function buildOfflineCrisisFallback(
  assessment: CrisisAssessment,
  userTimezone?: string | null
): string {
  const resources = formatVerifiedResourcesText(userTimezone);
  const dangerGuidance =
    assessment.category === "physical_danger" || assessment.category === "third_party_danger"
      ? "If it is safe to do so, please move to a safer place away from any danger and try not to stay alone."
      : "If you are in immediate danger right now, please step away from anything that could hurt you and try not to stay alone.";

  return `I'm really glad you told me this, and I want you to be safe right now. Are you in immediate danger at this moment?

${dangerGuidance} Please reach out right now to a trusted friend, family member, or someone nearby who can be physically with you. I'm an AI and cannot contact anyone or send emergency help myself, so reaching a real person or emergency service matters most right now.

${resources}`;
}
