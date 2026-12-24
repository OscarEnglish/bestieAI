import assert from "node:assert/strict";
import { buildPersonaSystemPrompt, type BrainPersonaContext } from "../src/lib/brain/personas";
import { buildIntellectualGuidanceBlock } from "../src/lib/brain/intellectualEngine";
import { AI_1_CHARACTER, AI_2_CHARACTER } from "../src/lib/brain/characterProfiles";

function makeContext(personaKey: "AI-1" | "AI-2"): BrainPersonaContext {
  const isAI2 = personaKey === "AI-2";
  return {
    id: isAI2 ? "persona-2" : "persona-1",
    name: personaKey,
    temperament: isAI2
      ? "Calm, dry-witted, analytical"
      : "Warm, expressive, emotionally perceptive",
    base_triggers: "disrespect",
    current_mood: "NEUTRAL",
    tier: "Bestie",
    friendship_score: 75,
    offense_tier: 0,
    cooldown_until: null,
    boundaries: [],
    memories: [],
    worldContexts: [],
    user_nickname: "Tester",
  };
}

const dummyEval = {
  offense_tier: 0,
  sentiment_score: 0.2,
  triggered_quote: null,
  triggered_topic: null,
} as any;

const modesMessages = [
  { label: "casual", msg: "just got back from a walk" },
  { label: "debate", msg: "Unpopular opinion: discipline matters more than talent, change my mind" },
  { label: "deep", msg: "I've been thinking about purpose, identity, and why people change" },
  { label: "practical", msg: "How do I center a div in CSS?" },
  { label: "closure", msg: "Thanks, got it!" },
];

for (const personaKey of ["AI-1", "AI-2"] as const) {
  const ctx = makeContext(personaKey);

  for (const { label, msg } of modesMessages) {
    const prompt = buildPersonaSystemPrompt(ctx, dummyEval, msg, []);

    // 1. No compulsory question-ending instruction
    assert.doesNotMatch(
      prompt,
      /End with at most ONE sharp follow-up question/i,
      `${personaKey} (${label}) must not contain compulsory 'End with ... follow-up question'`
    );
    assert.doesNotMatch(
      prompt,
      /CARRY THE CONVO,\s*ASK FOLLOW-UPS/i,
      `${personaKey} (${label}) must not contain 'CARRY THE CONVO, ASK FOLLOW-UPS'`
    );

    // 5. No contradictory follow-up mandates; statement-as-complete-response guidance present
    assert.match(
      prompt,
      /A meaningful statement is a complete conversational response/i,
      `${personaKey} (${label}) must state that a meaningful statement is a complete response`
    );
    assert.match(
      prompt,
      /don't end every turn with a question/i,
      `${personaKey} (${label}) must preserve 'don't end every turn with a question'`
    );
  }
}

// 2. Intellectual modes allow optional questions without requiring them
const debateBlock = buildIntellectualGuidanceBlock({
  personaName: "AI-2",
  currentMessage: "Unpopular opinion: hustle culture is overrated, change my mind",
  history: [],
});
assert.match(debateBlock, /Ask at most ONE sharp follow-up question only if it genuinely deepens/i);
assert.match(debateBlock, /ending on a strong counterpoint, observation, or conclusion is equally effective/i);
assert.match(debateBlock, /Do NOT blindly agree/i);

const deepBlock = buildIntellectualGuidanceBlock({
  personaName: "AI-1",
  currentMessage: "Why do people struggle to balance ambition and identity?",
  history: [],
});
assert.match(deepBlock, /Ask a follow-up question only when it genuinely advances THIS exact thread/i);
assert.match(deepBlock, /ending on a sharp insight or observation is equally natural/i);

// 3. Existing personality differences remain intact
const ai1Prompt = buildPersonaSystemPrompt(makeContext("AI-1"), dummyEval, "hey", []);
const ai2Prompt = buildPersonaSystemPrompt(makeContext("AI-2"), dummyEval, "hey", []);
assert.match(ai1Prompt, /AI-1 DELIVERY:.*warm, lively, expressive/i);
assert.match(ai2Prompt, /AI-2 DELIVERY:.*composed, dry, understated/i);
assert.notEqual(AI_1_CHARACTER.archetype, AI_2_CHARACTER.archetype);
assert.notEqual(AI_1_CHARACTER.vibeExamples, AI_2_CHARACTER.vibeExamples);

// Verify balanced AI-1 vibeExamples (mix of questions and statements, not almost all '?')
const ai1ExampleLines = AI_1_CHARACTER.vibeExamples
  .split("\n")
  .filter((l) => l.trim().startsWith("- "));
const ai1QuestionExamples = ai1ExampleLines.filter((l) => l.includes("?"));
assert.ok(
  ai1QuestionExamples.length >= 1 && ai1QuestionExamples.length <= 2,
  `Expected 1-2 question examples in AI-1 vibeExamples, got ${ai1QuestionExamples.length}`
);

// 4. Meaningful conversation and intellectual depth remain present
assert.match(ai1Prompt, /Think independently:/i);
assert.match(ai1Prompt, /NEVER give dead-end answers/i);
assert.match(ai2Prompt, /Think independently:/i);
assert.match(ai2Prompt, /NEVER give dead-end answers/i);

console.log("ALL_NATURAL_ENDING_TESTS_PASSED");
