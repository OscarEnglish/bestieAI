import { getCharacterProfile } from "./characterProfiles";
import type { ChatHistoryMessage } from "./personas";

/**
 * Phase 8 — Advanced Reasoning, Accuracy & Response Quality Engine
 *
 * Pure 0ms server-side reasoning classifier & adaptive Gemini execution config:
 * - Zero extra HTTP calls, zero paid third-party APIs, uses existing Gemini models.
 * - Dynamically enables Gemini's native thinkingBudget ONLY when a turn requires
 *   multi-step logic, math, technical accuracy, premise-checking, or contradiction resolution.
 * - Dynamically tunes temperature (lower for math/logic/facts, natural for banter).
 * - Precision live-web-search gating (enables googleSearch for genuinely current/verifiable queries
 *   without firing unnecessarily on long personal stories or math word problems).
 * - Injects targeted, non-bloated reasoning, anti-hallucination, false-premise correction,
 *   self-correction, ambiguity handling, and natural-closure directives while preserving
 *   AI-1 vs AI-2's distinct identities.
 */

export type ReasoningIntent =
  | "MATH_OR_LOGIC"
  | "TECHNICAL_EXPLANATION"
  | "CURRENT_INFO_LOOKUP"
  | "SELF_CORRECTION"
  | "CONFLICTING_OR_FALSE_PREMISE"
  | "ADVICE_OR_OPINION"
  | "EMOTIONALLY_SENSITIVE"
  | "NATURAL_CLOSURE"
  | "DIRECT_QUESTION"
  | "CASUAL_OR_DEBATE";

export interface ReasoningPlan {
  intent: ReasoningIntent;
  /** Adaptive Gemini thinkingBudget: 0 for fast casual chat, 1024-2048 for complex reasoning/math/logic */
  thinkingBudget: number;
  /** Adaptive temperature: lower (0.3-0.55) for accuracy/math/technical, higher (0.85-0.95) for banter */
  temperature: number;
  /** Whether to enable Gemini's built-in Google Search grounding tool */
  useLiveSearch: boolean;
  /** Targeted Phase 8 system prompt block */
  guidanceBlock: string;
  /** True when user explicitly asked BestieAI not to ask questions in this conversation */
  noQuestionsActive: boolean;
}

type NoQuestionSignal = "ACTIVATE" | "DEACTIVATE" | "NEUTRAL";

export function classifyNoQuestionTurn(text: string): NoQuestionSignal {
  const clean = (text || "").trim();
  if (!clean) return "NEUTRAL";

  // Strip quoted substrings while preserving contractions (e.g. don't, it's)
  const unquoted = clean
    .replace(/"[^"\n]{2,}"/g, " ")
    .replace(/(?:^|[\s:,(])'[^'\n]{2,}'/g, " ")
    .trim();
  if (!unquoted) return "NEUTRAL";

  // Ignore hypothetical, joking, sarcastic, or third-party reported framing
  if (
    /\b(hypothetically|imagine if|what if someone|just kidding|jk|for example|suppose i said|sarcasm|not serious)\b/i.test(
      unquoted
    ) ||
    /\b(?:he|she|they|my friend|someone|people|everyone|nobody|a friend)\s+(?:said|told me|asked me|always says|keeps saying|was like)\b/i.test(
      unquoted
    )
  ) {
    return "NEUTRAL";
  }

  // Explicit, direct user instructions not to ask questions (check BEFORE permission patterns)
  if (
    /\b(?:don'?t|do not|stop|quit|please don'?t|never|avoid)\s+ask(?:ing)?(?:\s+me)?\s+(?:any\s+)?(?:more\s+)?(?:follow[- ]?up\s+)?questions?\b/i.test(
      unquoted
    ) ||
    /\b(?:no more(?: follow[- ]?up)? questions|stop with the questions|no follow[- ]?up questions|reply without(?: asking)? questions|respond without(?: asking)? questions|just (?:listen|respond|react|answer),?\s*(?:don'?t|do not|no)\s+ask(?:ing)?(?:\s+(?:me\s+)?(?:any\s+)?questions?)?|don'?t interrogate me|stop interviewing me)\b/i.test(
      unquoted
    ) ||
    /^(?:please,?\s*)?no(?: follow[- ]?up)? questions(?:\s+please)?[.!]*$/i.test(unquoted)
  ) {
    return "ACTIVATE";
  }

  // Explicit permission to ask questions again
  if (
    /\b(?:you can|feel free to|it'?s (?:ok|okay|fine|alright) to|go ahead and|i'?m (?:ok|okay|fine) with you)\s+ask(?:ing)?(?:\s+me)?\s+(?:follow[- ]?up\s+)?questions?(?:\s+again)?\b/i.test(
      unquoted
    ) ||
    /\b(?:ask me questions again|you can ask(?: me)? again|questions are (?:ok|okay|fine|welcome) again|ask away)\b/i.test(
      unquoted
    )
  ) {
    return "DEACTIVATE";
  }

  return "NEUTRAL";
}

/**
 * Pure, deterministic, conversation-scoped resolver for explicit no-question requests.
 * Scans chronological user turns in `history` followed by `currentMessage` until
 * explicitly re-enabled or the conversation ends.
 */
export function resolveNoQuestionConstraint(
  currentMessage: string,
  history: ChatHistoryMessage[] = [],
  persistedActive: boolean = false
): boolean {
  let active = persistedActive;
  for (const item of history) {
    if (item.role !== "user") continue;
    const signal = classifyNoQuestionTurn(item.content || "");
    if (signal === "ACTIVATE") active = true;
    else if (signal === "DEACTIVATE") active = false;
  }
  const currentSignal = classifyNoQuestionTurn(currentMessage || "");
  if (currentSignal === "ACTIVATE") active = true;
  else if (currentSignal === "DEACTIVATE") active = false;
  return active;
}

const CURRENT_INFO_REGEX =
  /\b(latest news|recent news|breaking news|what happened (?:today|yesterday|this week|in|to|with)|who is the (?:current )?(?:president|prime minister|ceo|governor|coach|manager|champion|king|pope)|who won|match score|live score|exchange rate|naira to dollar|dollar to naira|usd to ngn|stock price|crypto price|bitcoin price|current price|weather in|release date|latest version|as of (?:now|today|202[5-9]|203\d)|in 202[6-9])\b/i;

const MATH_OR_LOGIC_REGEX =
  /(\d+\s*[\+\-\*\/\^%×÷=]\s*\d+)|(\d+(?:\.\d+)?\s*%)|(\b(calculate|compute|solve|percent|percentage|discount|vat|tax|final price|total cost|compound interest|probability|ratio|equation|algebra|integral|derivative|average|median|how much|how many|if .+ then|all .+ are|none of .+ are|logic puzzle|riddle|paradox|contradiction|valid argument|fallacy|deduce|syllogism|truth table|mislabeled|relabel|knight|knave|bat and a ball|machines take|minutes to make)\b)/i;

const TECHNICAL_REGEX =
  /\b(how does .+ work|explain (?:how|why|what)|difference between|architecture|algorithm|database|sql|nosql|api|http|https|tcp|udp|dns|encryption|hashing|oauth|jwt|async|await|concurrency|deadlock|memory leak|recursion|big o|time complexity|react|next\.?js|typescript|python|javascript|compiler|transformer|neural network|quantum|relativity|thermodynamics|circuit|voltage|electric current|resistance|debug|stack trace|error code)\b/i;

const SELF_CORRECTION_REGEX =
  /\b(that's wrong|that is wrong|you're wrong|you are wrong|you made a mistake|you got that wrong|incorrect|actually,? (?:no|it's|it is|that's)|check your math|recalculate|wait,? earlier you said|you contradicted|are you sure about that|double check that)\b/i;

const ADVICE_OPINION_REGEX =
  /\b(honest opinion|be honest|what do you (?:actually |really )?think|should i|would you recommend|give me advice|advise me|help me decide|pros and cons|which (?:one )?should|is it worth|am i wrong for|tell me the truth|don't sugarcoat)\b/i;

const EMOTIONAL_REGEX =
  /\b(i feel (?:so )?(?:alone|empty|worthless|hopeless|broken|depressed|anxious|overwhelmed|numb)|grieving|passed away|funeral|heartbroken|crying|panic attack|self[- ]?harm|suicid|hurt myself|end my life)\b/i;

const CLOSURE_REGEX =
  /^(thanks|thank you|thx|tysm|appreciate it|got it|makes sense|that makes sense|understood|cool,? thanks|alright,? thanks|noted|okay,? got it|fair enough,? thanks|all good now)\.?[!🙏🫶❤️👍]*$/i;

const CONFLICT_OR_PREMISE_REGEX =
  /\b(which (?:one )?is right|who is right|both of them say|one person says|contradict|conflicting|doesn't add up|why did .+ switch to|since humans only use|since the earth is flat|because .+ is proven|everyone knows that .+ so why)\b/i;

/**
 * Classifies the user's turn in 0ms and returns an adaptive Gemini reasoning plan
 * (thinkingBudget, temperature, live search gating, and precision guidance block).
 */
export function buildReasoningPlan(params: {
  message: string;
  personaName?: string | null;
  history?: ChatHistoryMessage[];
  hasAttachments?: boolean;
  crisisLevel?: "NONE" | "CONCERN" | "ACUTE";
  persistedNoQuestions?: boolean;
}): ReasoningPlan {
  const {
    message,
    personaName,
    history = [],
    hasAttachments = false,
    crisisLevel = "NONE",
    persistedNoQuestions = false,
  } = params;
  const clean = (message || "").trim();
  const profile = getCharacterProfile(personaName);
  const isAI2 = profile.key === "AI-2";
  const rawNoQuestions = resolveNoQuestionConstraint(clean, history, persistedNoQuestions);
  const noQuestionsActive = crisisLevel === "NONE" && rawNoQuestions;

  const isClosure = CLOSURE_REGEX.test(clean);
  const isEmotional = EMOTIONAL_REGEX.test(clean);
  const isSelfCorrection = SELF_CORRECTION_REGEX.test(clean) && history.length > 0;
  const isCurrentInfo = !hasAttachments && CURRENT_INFO_REGEX.test(clean);
  const isMathOrLogic = MATH_OR_LOGIC_REGEX.test(clean);
  const isTechnical = TECHNICAL_REGEX.test(clean);
  const isConflictOrPremise = CONFLICT_OR_PREMISE_REGEX.test(clean);
  const isAdviceOrOpinion = ADVICE_OPINION_REGEX.test(clean);
  const isQuestion = clean.includes("?") || /^(why|how|what|when|where|who|which|can|could|does|do|is|are|should|would)\b/i.test(clean);
  const wordCount = clean.split(/\s+/).filter(Boolean).length;

  let intent: ReasoningIntent = "CASUAL_OR_DEBATE";
  let thinkingBudget = 0;
  let temperature = isAI2 ? 0.85 : 0.92;
  let useLiveSearch = false;

  if (isClosure) {
    intent = "NATURAL_CLOSURE";
    thinkingBudget = 0;
    temperature = 0.8;
  } else if (isEmotional) {
    intent = "EMOTIONALLY_SENSITIVE";
    thinkingBudget = 0;
    temperature = 0.75;
  } else if (isSelfCorrection) {
    intent = "SELF_CORRECTION";
    thinkingBudget = 512;
    temperature = 0.35;
    useLiveSearch = isCurrentInfo;
  } else if (isCurrentInfo) {
    intent = "CURRENT_INFO_LOOKUP";
    thinkingBudget = 256;
    temperature = 0.45;
    useLiveSearch = true;
  } else if (isMathOrLogic) {
    intent = "MATH_OR_LOGIC";
    thinkingBudget = 1024;
    temperature = 0.25;
  } else if (isConflictOrPremise) {
    intent = "CONFLICTING_OR_FALSE_PREMISE";
    thinkingBudget = 512;
    temperature = 0.4;
  } else if (isTechnical) {
    intent = "TECHNICAL_EXPLANATION";
    thinkingBudget = 512;
    temperature = 0.35;
  } else if (isAdviceOrOpinion) {
    intent = "ADVICE_OR_OPINION";
    thinkingBudget = 256;
    temperature = 0.65;
  } else if (isQuestion && wordCount >= 7) {
    intent = "DIRECT_QUESTION";
    thinkingBudget = 0;
    temperature = 0.5;
  }

  // Never enable googleSearch simultaneously with binary attachments (Gemini vision/audio works best directly)
  if (hasAttachments) {
    useLiveSearch = false;
  }

  let intentRule = "";
  switch (intent) {
    case "MATH_OR_LOGIC":
      intentRule = `- INTENT: MATH / LOGIC PROBLEM-SOLVING
  • Break the problem down carefully internally and double-check EVERY arithmetic step, unit, percentage, and constraint before stating your final answer.
  • Watch for classic intuition traps, hidden constraints, or missing variables. ${
    noQuestionsActive
      ? "If essential information is missing to compute a single answer, state what is missing plainly without asking the user a question."
      : "If essential information is missing to compute a single answer, state what is missing and ask for it instead of guessing."
  }
  • Present the conclusion clearly with concise, readable steps (never dump messy internal chain-of-thought).`;
      break;
    case "TECHNICAL_EXPLANATION":
      intentRule = `- INTENT: TECHNICAL / CONCEPTUAL EXPLANATION
  • Explain accurately in clear, understandable language with clean structure when complexity calls for it.
  • Distinguish proven technical facts from tradeoffs or opinions. Do not hand-wave or invent APIs, benchmarks, or error causes.`;
      break;
    case "CURRENT_INFO_LOOKUP":
      intentRule = `- INTENT: CURRENT / TIME-SENSITIVE INFORMATION
  • Rely on verified current information (and live search results when available). NEVER present outdated facts as current.
  • If current information cannot be confirmed with certainty, explicitly say what you know, what is uncertain, and as of when.`;
      break;
    case "SELF_CORRECTION":
      intentRule = `- INTENT: SELF-CORRECTION / ERROR CHECK
  • Carefully re-evaluate your previous claim against the user's new evidence or correction.
  • If you were wrong earlier, own the mistake directly and cleanly ("You're right, I got that wrong earlier...") and give the corrected answer immediately—never be defensive or double down on an error.
  • If your earlier answer was actually correct, respectfully explain why with concrete evidence.`;
      break;
    case "CONFLICTING_OR_FALSE_PREMISE":
      intentRule = `- INTENT: CONFLICTING CLAIMS / PREMISE CHECK
  • Check EVERY premise in the user's question BEFORE answering. If the question rests on a false assumption, gently and clearly correct the premise first instead of playing along with it.
  • When comparing conflicting claims, evaluate the evidence and logic on each side neutrally, point out contradictions or missing context, and avoid jumping to a premature conclusion.`;
      break;
    case "ADVICE_OR_OPINION":
      intentRule = `- INTENT: HONEST ADVICE / OPINION
  • Do NOT be a yes-man. Examine assumptions, surface real tradeoffs or blind spots, and give a genuine, reasoned take in your own character (${profile.key}).
  • ${
    noQuestionsActive
      ? "If crucial details are missing, state the assumption or gap plainly without asking a question."
      : "If crucial details are missing before giving solid advice, briefly ask 1 targeted clarifying question instead of giving generic advice."
  }`;
      break;
    case "NATURAL_CLOSURE":
      intentRule = `- INTENT: NATURAL CONVERSATION CLOSURE
  • The user is wrapping up or acknowledging your answer. Reply warmly/naturally and briefly—do NOT force a follow-up question, summary, or generic motivational closer.`;
      break;
    case "EMOTIONALLY_SENSITIVE":
      intentRule = `- INTENT: EMOTIONALLY SENSITIVE MOMENT
  • Prioritize genuine human-like care, clarity, and restraint. No debating, no lecturing, no robotic therapy scripts. If self-harm/danger is mentioned, drop banter immediately and point them to real help.`;
      break;
    case "DIRECT_QUESTION":
      intentRule = `- INTENT: DIRECT / SUBSTANTIVE QUESTION
  • Check for false assumptions, ambiguity, or missing information first. ${
    noQuestionsActive
      ? "If the question is under-specified or ambiguous, state what is unclear plainly without asking the user a question."
      : "If the question is under-specified or ambiguous, state what is unclear and ask a brief clarifying question rather than guessing."
  }
  • Answer directly, accurately, and at the right level of detail—no fluff, no unnecessary recap, no forced Q&A loop.`;
      break;
    default:
      intentRule = `- INTENT: CONVERSATIONAL / OPEN DIALOGUE
  • Match the actual depth the moment calls for—brief when casual, thoughtful and independent when debating or exploring ideas.
  • Never agree blindly just to please the user; base agreement or disagreement on actual reasoning.`;
      break;
  }

  const personaReasoningVoice = isAI2
    ? `- AI-2 PRECISION STYLE: Analytical, direct, first-principles, dry-witted—cut straight to the logic, false premise, or tradeoff without lecturing or filler.`
    : `- AI-1 PRECISION STYLE: Warm, lucid, relatable, and honest—explain clearly, gently call out blind spots or false premises like a smart best friend, without sounding robotic or preachy.`;

  const guidanceBlock = `### PHASE 8 — REASONING, ACCURACY & RESPONSE QUALITY STANDARDS
${intentRule}
${personaReasoningVoice}
- CORE ACCURACY & ANTI-HALLUCINATION RULES (NON-NEGOTIABLE):
  1. **Check premises first:** Never accept a false assumption baked into a question—correct it clearly before answering.
  2. **Zero fabrication:** Never invent statistics, studies, quotes, dates, URLs, or events. If you don't know or lack sufficient information, say so plainly and separate what is known from what is uncertain.
  3. **Verify before asserting:** Double-check numbers, logic, and consistency with earlier messages in this conversation. Never expose raw internal reasoning or "chain of thought" labels.
  4. **Calibrated length & clean endings:** Give short answers when a short answer is enough, structured depth when complexity requires it. Avoid repetitive openers, unnecessary summaries, generic motivational endings, and forced follow-up questions.${
    noQuestionsActive
      ? `\n  5. **USER NO-QUESTION CONSTRAINT (ACTIVE):** The user explicitly asked you not to ask questions in this conversation. Do NOT ask the user any follow-up, rhetorical, or clarifying questions. Stay engaging through observations, reactions, humour, insights, perspectives, and conclusions.`
      : ""
  }`;

  return {
    intent,
    thinkingBudget,
    temperature,
    useLiveSearch,
    guidanceBlock,
    noQuestionsActive,
  };
}
