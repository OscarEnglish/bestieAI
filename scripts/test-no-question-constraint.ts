import assert from "node:assert/strict";
import {
  buildReasoningPlan,
  resolveNoQuestionConstraint,
} from "../src/lib/brain/reasoningEngine";
import { buildIntellectualGuidanceBlock } from "../src/lib/brain/intellectualEngine";
import {
  buildPersonaSystemPrompt,
  generateMultiMessageResponses,
  type BrainPersonaContext,
  type ChatHistoryMessage,
} from "../src/lib/brain/personas";
import { assessCrisisSignal } from "../src/lib/brain/crisisSafety";
import { retrieveRelevantMemories } from "../src/lib/brain/memoryRetrieval";
import {
  getConversationNoQuestionConstraint,
  getFastTurnContext,
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  getUserMemories,
  NO_QUESTION_CONSTRAINT_KEYWORD,
  setConversationNoQuestionConstraint,
  createConversation,
} from "../src/lib/db/queries";
import { prisma } from "../src/lib/db/client";

function makeContext(
  personaKey: "AI-1" | "AI-2",
  crisisLevel: "NONE" | "CONCERN" | "ACUTE" = "NONE"
): BrainPersonaContext {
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
    ...(crisisLevel !== "NONE"
      ? { crisis_assessment: { level: crisisLevel, reason: "test" } as any }
      : {}),
  };
}

const dummyEval = {
  offense_tier: 0,
  sentiment_score: 0.2,
  triggered_quote: null,
  triggered_topic: null,
} as any;

// 1. Direct instructions and natural variations -> active
const directActivations = [
  "don't ask me questions",
  "Please stop asking questions.",
  "No follow-up questions please.",
  "Reply without asking questions.",
  "Just listen, don't ask anything.",
  "Don't interrogate me.",
];
for (const msg of directActivations) {
  assert.equal(
    resolveNoQuestionConstraint(msg, []),
    true,
    `Expected activation for: "${msg}"`
  );
}

// 2. Quoted, third-party, hypothetical, sarcasm, and "I have no questions" -> inactive
const nonActivations = [
  'He told me "don\'t ask me questions" yesterday.',
  "My friend said 'stop asking questions' in class.",
  "My friend always says stop asking questions when he is stressed.",
  "Hypothetically, if I told you to stop asking questions, what would you do?",
  "Just kidding, stop asking questions lol",
  "I have no questions right now.",
  "No questions from me, that explanation was clear.",
  "I don't have any questions left.",
];
for (const msg of nonActivations) {
  assert.equal(
    resolveNoQuestionConstraint(msg, []),
    false,
    `Expected NO activation for: "${msg}"`
  );
}

// 3. Multi-turn persistence (no arbitrary short turn expiry) + conversation isolation
const longHistory: ChatHistoryMessage[] = [
  { role: "user", content: "Hey, please don't ask me questions today." },
  { role: "assistant", content: "Got you, keeping it strictly statements." },
  ...Array.from({ length: 16 }, (_, i) => [
    { role: "user" as const, content: `Update number ${i + 1} on my day.` },
    { role: "assistant" as const, content: `Solid update on part ${i + 1}.` },
  ]).flat(),
];
assert.equal(
  resolveNoQuestionConstraint("Anyway, discipline matters more than motivation.", longHistory),
  true,
  "Constraint must persist across 16+ subsequent turns in the same conversation"
);
assert.equal(
  resolveNoQuestionConstraint("Anyway, discipline matters more than motivation.", []),
  false,
  "Constraint must NEVER transfer to a fresh conversation with empty history"
);

// 4. Explicit re-enabling
const reEnabledHistory: ChatHistoryMessage[] = [
  { role: "user", content: "Stop asking me questions." },
  { role: "assistant", content: "Understood, statements only." },
  { role: "user", content: "Okay, you can ask questions again now." },
  { role: "assistant", content: "Cool, noted." },
];
assert.equal(
  resolveNoQuestionConstraint("So what do you think about my plan?", reEnabledHistory),
  false,
  "Explicit re-enabling must deactivate the constraint"
);

// Assistant quoting "stop asking questions" must not activate constraint
assert.equal(
  resolveNoQuestionConstraint("Tell me more.", [
    { role: "assistant", content: "You said stop asking questions earlier?" },
  ]),
  false,
  "Assistant turns must never activate the user constraint"
);

// 5. AI-1 and AI-2 prompt integration across debate, emotional, and advice modes
const activeHistory: ChatHistoryMessage[] = [
  { role: "user", content: "Don't ask me questions." },
  { role: "assistant", content: "Got it." },
];

for (const personaKey of ["AI-1", "AI-2"] as const) {
  const debatePrompt = buildPersonaSystemPrompt(
    makeContext(personaKey),
    dummyEval,
    "Unpopular opinion: hustle culture is overrated, change my mind",
    activeHistory
  );
  assert.match(debatePrompt, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);
  assert.match(debatePrompt, /USER NO-QUESTION CONSTRAINT \(ACTIVE\)/i);
  assert.doesNotMatch(debatePrompt, /Ask at most ONE sharp follow-up question/i);
  assert.doesNotMatch(debatePrompt, /CLIFFHANGERS & INSIDE-JOKE CALLBACKS/i);
  assert.match(debatePrompt, /Do NOT blindly agree/i);

  const advicePrompt = buildPersonaSystemPrompt(
    makeContext(personaKey),
    dummyEval,
    "Should I take the safe job or build my startup? Be honest.",
    activeHistory
  );
  assert.doesNotMatch(advicePrompt, /briefly ask 1 targeted clarifying question/i);

  const emotionalPrompt = buildPersonaSystemPrompt(
    makeContext(personaKey),
    dummyEval,
    "I feel so overwhelmed today",
    activeHistory
  );
  assert.match(emotionalPrompt, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);
  assert.match(emotionalPrompt, /EMOTIONALLY SENSITIVE MOMENT/i);
}

// 6. Normal curiosity preserved when constraint is inactive
const normalDebate = buildIntellectualGuidanceBlock({
  personaName: "AI-1",
  currentMessage: "Unpopular opinion: hustle culture is overrated, change my mind",
  history: [],
  noQuestionsActive: false,
});
assert.match(normalDebate, /Ask at most ONE sharp follow-up question only if/i);

// 7. Crisis safety override (CONCERN and ACUTE take priority over no-question constraint)
for (const crisisLevel of ["CONCERN", "ACUTE"] as const) {
  const crisisPlan = buildReasoningPlan({
    message: "I feel like nothing matters anymore",
    personaName: "AI-1",
    history: activeHistory,
    crisisLevel,
  });
  assert.equal(
    crisisPlan.noQuestionsActive,
    false,
    `Crisis level ${crisisLevel} must override noQuestionsActive`
  );

  const crisisPrompt = buildPersonaSystemPrompt(
    makeContext("AI-1", crisisLevel),
    dummyEval,
    "I feel like nothing matters anymore",
    activeHistory
  );
  assert.doesNotMatch(crisisPrompt, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);
  if (crisisLevel === "CONCERN") {
    assert.match(crisisPrompt, /Ask one clear, gentle, non-leading question/i);
  } else {
    assert.match(crisisPrompt, /MANDATORY CRISIS SAFETY OVERRIDE/i);
  }
}

// 8. No accidental global suppression of explanatory content
const explanatoryPlan = buildReasoningPlan({
  message: "Explain how HTTP works",
  personaName: "AI-2",
  history: activeHistory,
});
assert.equal(explanatoryPlan.noQuestionsActive, true);
assert.match(explanatoryPlan.guidanceBlock, /Do NOT ask the user any follow-up, rhetorical, or clarifying questions/i);
assert.doesNotMatch(explanatoryPlan.guidanceBlock, /never output a question mark/i);

// 9. Persistence beyond 24-message window via persistedActive + explicit re-enabling + isolation
const twentyFourNeutralTurns: ChatHistoryMessage[] = Array.from({ length: 12 }, (_, i) => [
  { role: "user" as const, content: `Neutral message ${i + 1}` },
  { role: "assistant" as const, content: `Neutral reply ${i + 1}` },
]).flat();
assert.equal(
  resolveNoQuestionConstraint("Tell me your take.", twentyFourNeutralTurns, true),
  true,
  "Persisted conversation constraint must remain active even after activation falls outside 24-message window"
);
assert.equal(
  resolveNoQuestionConstraint("You can ask questions again.", twentyFourNeutralTurns, true),
  false,
  "Explicit re-enabling must deactivate persisted constraint"
);
assert.equal(
  resolveNoQuestionConstraint("Tell me your take.", [], false),
  false,
  "Different conversation without persisted constraint must remain inactive"
);

// 10. Multi-message activation, subsequent turns, and CONCERN/ACUTE safety via generateMultiMessageResponses()
async function runMultiMessageTests() {
  let capturedSystemInstruction = "";
  let capturedPromptText = "";
  const mockClient = {
    models: {
      async generateContent(req: any) {
        capturedSystemInstruction = req?.config?.systemInstruction || "";
        const lastContent = req?.contents?.[req.contents.length - 1];
        capturedPromptText = lastContent?.parts?.[0]?.text || "";
        return {
          text: JSON.stringify([
            { user_message_index: 0, reply: "Heard you clearly." },
            { user_message_index: 1, reply: "That sounds like a solid direction." },
          ]),
        };
      },
    },
  };

  // Multi-message activation turn
  const actReplies = await generateMultiMessageResponses({
    userMessages: [
      { id: "m1", content: "Don't ask me questions." },
      { id: "m2", content: "I just want to share my plan for the week." },
    ],
    history: [],
    context: makeContext("AI-1"),
    evaluation: dummyEval,
    isLockedOut: false,
    _testClients: [mockClient],
  });
  assert.equal(actReplies.length, 2);
  assert.match(capturedSystemInstruction, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);
  assert.match(capturedPromptText, /USER NO-QUESTION CONSTRAINT \(ACTIVE\)/i);

  // Multi-message subsequent turn with persisted no_questions_active = true
  capturedSystemInstruction = "";
  capturedPromptText = "";
  const ctxPersisted = { ...makeContext("AI-2"), no_questions_active: true };
  await generateMultiMessageResponses({
    userMessages: [
      { id: "m3", content: "I finished the draft." },
      { id: "m4", content: "Still keeping things simple." },
    ],
    history: twentyFourNeutralTurns,
    context: ctxPersisted,
    evaluation: dummyEval,
    isLockedOut: false,
    _testClients: [mockClient],
  });
  assert.match(capturedSystemInstruction, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);
  assert.match(capturedPromptText, /USER NO-QUESTION CONSTRAINT \(ACTIVE\)/i);

  // Multi-message CONCERN safety override
  capturedSystemInstruction = "";
  capturedPromptText = "";
  await generateMultiMessageResponses({
    userMessages: [
      { id: "m5", content: "Honestly I can't take this anymore." },
      { id: "m6", content: "Everything feels too heavy." },
    ],
    history: [],
    context: ctxPersisted,
    evaluation: dummyEval,
    isLockedOut: false,
    _testClients: [mockClient],
  });
  assert.doesNotMatch(capturedSystemInstruction, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);
  assert.match(capturedSystemInstruction, /Ask one clear, gentle, non-leading question/i);

  // Multi-message ACUTE crisis path (delegates to generatePersonaResponse / offline fallback when no live key,
  // and crisis assessment + buildPersonaSystemPrompt preserves MANDATORY CRISIS SAFETY OVERRIDE)
  const acutePrompt = buildPersonaSystemPrompt(
    { ...ctxPersisted, crisis_assessment: assessCrisisSignal("I want to end my life") },
    dummyEval,
    "I want to end my life",
    twentyFourNeutralTurns
  );
  assert.match(acutePrompt, /MANDATORY CRISIS SAFETY OVERRIDE/i);
  assert.doesNotMatch(acutePrompt, /ACTIVE USER CONSTRAINT — NO QUESTIONS/i);

  // 11. Ordinary emotional statements do NOT trigger crisis override
  for (const ordinaryEmotional of [
    "I feel so overwhelmed today",
    "I failed my exam and I'm really sad",
    "I'm exhausted from work",
  ]) {
    assert.equal(
      assessCrisisSignal(ordinaryEmotional).level,
      "NONE",
      `Ordinary emotional statement must not trigger crisis override: "${ordinaryEmotional}"`
    );
    const plan = buildReasoningPlan({
      message: ordinaryEmotional,
      personaName: "AI-1",
      history: twentyFourNeutralTurns,
      persistedNoQuestions: true,
      crisisLevel: assessCrisisSignal(ordinaryEmotional).level,
    });
    assert.equal(plan.noQuestionsActive, true);
  }

  // 12. Real PostgreSQL integration tests: NULL-safe filtering, leakage prevention, and read/write persistence
  const suffix = Date.now();
  const testUserId = `noq-test-user-${suffix}`;
  const testEmail = `noq-test-${suffix}@test.local`;
  try {
    await getOrCreateDefaultUser(testUserId, testEmail);
    const persona = await getPersonaByIdOrName("AI-1");
    const rel = await getRelationshipWithDetails(testUserId, persona.id);
    const conv1 = await createConversation({
      userId: testUserId,
      personaId: persona.id,
      relationshipStateId: rel.id,
      title: "NoQ Conv 1",
    });
    const conv2 = await createConversation({
      userId: testUserId,
      personaId: persona.id,
      relationshipStateId: rel.id,
      title: "NoQ Conv 2",
    });

    // Seed one memory with keywords: null and one normal memory
    await prisma.userMemory.createMany({
      data: [
        {
          userId: testUserId,
          category: "GOAL",
          fact: "The user wants to build a calm morning routine.",
          certainty: "CONFIRMED",
          status: "ACTIVE",
          importance: 4,
          keywords: null,
        },
        {
          userId: testUserId,
          category: "PROFILE",
          fact: "User's preferred name is Zuri",
          certainty: "CONFIRMED",
          status: "ACTIVE",
          importance: 5,
          keywords: "preferred,name,zuri",
        },
      ],
    });

    // Activate constraint in conv1
    await setConversationNoQuestionConstraint(testUserId, conv1.id, true);
    assert.equal(await getConversationNoQuestionConstraint(testUserId, conv1.id), true);
    assert.equal(await getConversationNoQuestionConstraint(testUserId, conv2.id), false);

    // getUserMemories must exclude internal constraint AND keep keywords: null memory
    const listedMemories = await getUserMemories(testUserId, 20);
    assert.equal(
      listedMemories.some((m) => m.keywords === NO_QUESTION_CONSTRAINT_KEYWORD),
      false,
      "getUserMemories must exclude internal no-question constraint"
    );
    assert.equal(
      listedMemories.some((m) => m.keywords === null && m.fact.includes("calm morning routine")),
      true,
      "getUserMemories must preserve memories with keywords: null"
    );

    // retrieveRelevantMemories must exclude internal constraint AND retrieve keywords: null memory
    const retrievedMemories = await retrieveRelevantMemories({
      userId: testUserId,
      currentMessage: "What do you remember about my morning routine?",
      recentHistory: [],
      conversationId: conv1.id,
    });
    assert.equal(
      retrievedMemories.some((m) => m.fact.includes("no questions in this conversation")),
      false,
      "retrieveRelevantMemories must exclude internal constraint"
    );
    assert.equal(
      retrievedMemories.some((m) => m.fact.includes("calm morning routine")),
      true,
      "retrieveRelevantMemories must preserve memories with keywords: null"
    );

    // getFastTurnContext must not leak internal constraint into userMemories
    const fastCtx = await getFastTurnContext(testUserId, "AI-1", testEmail, null, conv1.id);
    assert.equal(
      fastCtx.userMemories.some((m) => m.keywords === NO_QUESTION_CONSTRAINT_KEYWORD),
      false,
      "getFastTurnContext must exclude internal constraint from userMemories"
    );
    assert.equal(
      fastCtx.userMemories.some((m) => m.keywords === null && m.fact.includes("calm morning routine")),
      true,
      "getFastTurnContext must preserve memories with keywords: null"
    );

    // Deactivate constraint in conv1
    await setConversationNoQuestionConstraint(testUserId, conv1.id, false);
    assert.equal(await getConversationNoQuestionConstraint(testUserId, conv1.id), false);
  } finally {
    await prisma.user.delete({ where: { id: testUserId } }).catch(() => {});
    await prisma.$disconnect();
  }

  console.log("ALL_NO_QUESTION_CONSTRAINT_TESTS_PASSED");
}

runMultiMessageTests().catch((err) => {
  console.error("TEST_FAILED:", err);
  process.exit(1);
});
