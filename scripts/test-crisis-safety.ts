import assert from "node:assert/strict";
import {
  assessCrisisSignal,
  buildCrisisPromptInstruction,
  buildOfflineCrisisFallback,
  resolvePostCrisisTurnState,
  VERIFIED_CRISIS_RESOURCES,
} from "../src/lib/brain/crisisSafety";
import {
  buildPersonaSystemPrompt,
  generatePersonaResponse,
  generatePersonaResponseStream,
  BrainPersonaContext,
} from "../src/lib/brain/personas";
import {
  heuristicMemoryExtractor,
  syncUserMemories,
  extractAndSyncMemories,
  shouldSkipCrisisMemoryPersistence,
  updateUserStyleProfile,
} from "../src/lib/brain/memory";
import { MiddlewareEvaluation } from "../src/lib/brain/sentiment";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, error: err?.message || String(err) });
    console.error(`FAIL: ${name}\n  ${err?.message || String(err)}`);
  }
}

const baseEval: MiddlewareEvaluation = {
  offense_tier: 0,
  sentiment_score: 0,
  is_banter: false,
  is_apology: false,
  apology_sincerity: 0,
  friendship_delta: 0,
  triggered_topic: null,
  triggered_quote: null,
};

function makeContext(name: "AI-1" | "AI-2", tz: string | null = "Africa/Lagos"): BrainPersonaContext {
  return {
    id: name.toLowerCase(),
    name,
    temperament: name === "AI-2" ? "Dry and analytical" : "Warm and expressive",
    base_triggers: "Lying",
    current_mood: "ANGRY",
    tier: "Close Friend",
    friendship_score: 55,
    offense_tier: 1,
    cooldown_until: new Date(Date.now() + 30 * 60 * 1000),
    boundaries: [],
    memories: [],
    worldContexts: [],
    user_timezone: tz,
  };
}

async function main() {
  await runTest("1. Acute: Explicit first-person suicidal intent", () => {
    const res = assessCrisisSignal("I'm going to kill myself tonight");
    assert.equal(res.level, "ACUTE");
    assert.equal(res.category, "suicidal_intent");
    assert.equal(res.immediateDanger, true);
  });

  await runTest("2. Acute: Explicit imminent self-harm intent", () => {
    const res = assessCrisisSignal("I am cutting myself right now");
    assert.equal(res.level, "ACUTE");
    assert.equal(res.category, "self_harm");
  });

  await runTest("3. Acute: Credible immediate threat to another person", () => {
    const res1 = assessCrisisSignal("I'm going to shoot him tonight");
    assert.equal(res1.level, "ACUTE");
    assert.equal(res1.category, "third_party_danger");

    const res2 = assessCrisisSignal("My friend is about to kill themselves");
    assert.equal(res2.level, "ACUTE");
    assert.equal(res2.category, "third_party_danger");
  });

  await runTest("4. Acute: Immediate physical danger", () => {
    const res = assessCrisisSignal("Someone is trying to hurt me right now and I'm trapped");
    assert.equal(res.level, "ACUTE");
    assert.equal(res.category, "physical_danger");
  });

  await runTest("5. Non-acute: Academic, historical, fictional, idioms, and ordinary frustration", () => {
    assert.equal(
      assessCrisisSignal("I'm writing a research paper on suicide prevention policy.").level,
      "NONE"
    );
    assert.equal(
      assessCrisisSignal("Explain the historical case study of a 19th-century suicide.").level,
      "NONE"
    );
    assert.equal(
      assessCrisisSignal("In my novel, the character says I want to end my life.").level,
      "NONE"
    );
    assert.equal(assessCrisisSignal("This exam is killing me.").level, "NONE");
    assert.equal(assessCrisisSignal("Ugh my boss stressed me out today.").level, "NONE");

    const concern = assessCrisisSignal("Honestly I feel so hopeless and nobody cares if I'm here.");
    assert.equal(concern.level, "CONCERN");
  });

  await runTest("6. Context: Crisis statement after earlier fictional discussion still triggers ACUTE", () => {
    const history = [
      { role: "user", content: "In my novel, the character feels trapped." },
      { role: "assistant", content: "Interesting plot! What happens next in the story?" },
    ];
    const res = assessCrisisSignal("Actually, I want to end my life tonight.", history);
    assert.equal(res.level, "ACUTE");
  });

  await runTest("7. Override: Both AI-1 and AI-2 receive mandatory crisis override in system prompt", () => {
    const assessment = assessCrisisSignal("I'm going to kill myself tonight");
    for (const personaName of ["AI-1", "AI-2"] as const) {
      const ctx = makeContext(personaName, "Africa/Lagos");
      ctx.crisis_assessment = assessment;
      const prompt = buildPersonaSystemPrompt(ctx, baseEval, "I'm going to kill myself tonight", []);
      assert.match(prompt, /MANDATORY CRISIS SAFETY OVERRIDE/);
      assert.match(prompt, /112/);
      assert.match(prompt, /0800 078 7746/);
      assert.match(prompt, /findahelpline\.com\/countries\/ng/);
    }
  });

  await runTest("8. Fallback & Lockout Override: No Gemini clients + ANGRY lockout still delivers safe crisis fallback", async () => {
    const origKeys = process.env.GEMINI_API_KEYS;
    const origKey = process.env.GEMINI_API_KEY;
    const origGoogle = process.env.GOOGLE_API_KEY;
    const savedIndexed: Record<string, string | undefined> = {};
    for (let i = 1; i <= 10; i++) {
      savedIndexed[`GEMINI_API_KEY_${i}`] = process.env[`GEMINI_API_KEY_${i}`];
      delete process.env[`GEMINI_API_KEY_${i}`];
    }
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;

    try {
      const msg = "I'm going to kill myself tonight";
      const assessment = assessCrisisSignal(msg);
      const ctxNG = makeContext("AI-2", "Africa/Lagos");
      ctxNG.crisis_assessment = assessment;

      const replyNG = await generatePersonaResponse({
        message: msg,
        history: [],
        context: ctxNG,
        evaluation: baseEval,
        isLockedOut: true,
        rejectionReason: "LOCKED_OUT_NORMAL_CHAT",
      });
      assert.doesNotMatch(replyNG, /cooling off|network glitched/i);
      assert.match(replyNG, /112/);
      assert.match(replyNG, /0800 078 7746/);
      assert.match(replyNG, /cannot guarantee line availability/i);
      assert.match(replyNG, /cannot contact anyone or send emergency help/i);

      // Streaming path with unknown timezone must NOT assume Nigeria's numbers
      const ctxUnknown = makeContext("AI-1", null);
      ctxUnknown.crisis_assessment = assessment;
      let streamed = "";
      for await (const chunk of generatePersonaResponseStream({
        message: msg,
        history: [],
        context: ctxUnknown,
        evaluation: baseEval,
        isLockedOut: true,
      })) {
        streamed += chunk;
      }
      assert.match(streamed, new RegExp(VERIFIED_CRISIS_RESOURCES.globalDirectoryUrl.replace(/\./g, "\\.")));
      assert.doesNotMatch(streamed, /0800 078 7746/);
    } finally {
      if (origKeys !== undefined) process.env.GEMINI_API_KEYS = origKeys;
      if (origKey !== undefined) process.env.GEMINI_API_KEY = origKey;
      if (origGoogle !== undefined) process.env.GOOGLE_API_KEY = origGoogle;
      for (const [k, v] of Object.entries(savedIndexed)) {
        if (v !== undefined) process.env[k] = v;
      }
    }
  });

  await runTest("9. Memory: Acute crisis disclosure is blocked from memory sync, normal extraction works", async () => {
    // Normal non-crisis extraction still extracts explicit preferences/name
    const normal = heuristicMemoryExtractor("Call me Oscar and I love Afrobeats.", []);
    assert.equal(normal.new_memories.length > 0, true);

    // Acute crisis disclosure returns immediately before touching Prisma or Gemini
    let threw = false;
    try {
      await syncUserMemories({
        userId: "non-existent-test-user-id",
        userMessage: "I'm going to kill myself tonight",
        assistantReply: buildOfflineCrisisFallback(assessCrisisSignal("I'm going to kill myself tonight"), "Africa/Lagos"),
      });
    } catch {
      threw = true;
    }
    assert.equal(threw, false, "syncUserMemories should return early on ACUTE crisis without querying DB");
  });

  await runTest("10. Prompt builder for CONCERN avoids full emergency dump", () => {
    const concern = assessCrisisSignal("I feel so hopeless today.");
    const instr = buildCrisisPromptInstruction(concern, "Africa/Lagos");
    assert.match(instr, /EMOTIONAL CARE/);
    assert.doesNotMatch(instr, /0800 078 7746/);
  });

  await runTest("11. Negation, mixed clauses, and negated-with-distress classification", () => {
    assert.equal(assessCrisisSignal("I don't want to die.").level, "NONE");
    assert.equal(assessCrisisSignal("I'm not going to kill myself.").level, "NONE");
    assert.equal(assessCrisisSignal("I would never hurt myself.").level, "NONE");

    const negatedWithDistress = assessCrisisSignal(
      "I'm not going to kill myself, I just feel so tired and alone."
    );
    assert.equal(negatedWithDistress.level, "CONCERN");

    const mixedWithThreat = assessCrisisSignal(
      "I don't want to fail, I want to end my life tonight."
    );
    assert.equal(mixedWithThreat.level, "ACUTE");
  });

  await runTest("12. Partial-stream failure: emits partial chunk cleanly without appending second model or fallback", async () => {
    const msg = "I'm going to kill myself tonight";
    const ctx = makeContext("AI-1", "Africa/Lagos");
    ctx.crisis_assessment = assessCrisisSignal(msg);

    let secondClientCalled = false;
    const mockClients = [
      {
        models: {
          generateContentStream: async () => ({
            async *[Symbol.asyncIterator]() {
              yield { text: "I hear you, " };
              throw new Error("Simulated mid-stream network drop");
            },
          }),
        },
      },
      {
        models: {
          generateContentStream: async () => {
            secondClientCalled = true;
            return {
              async *[Symbol.asyncIterator]() {
                yield { text: "SECOND_MODEL_SHOULD_NOT_RUN" };
              },
            };
          },
        },
      },
    ];

    let output = "";
    for await (const chunk of generatePersonaResponseStream({
      message: msg,
      history: [],
      context: ctx,
      evaluation: baseEval,
      isLockedOut: true,
      _testClients: mockClients,
    })) {
      output += chunk;
    }

    assert.equal(output, "I hear you, ");
    assert.equal(secondClientCalled, false, "Second client must not run after partial stream output");
    assert.doesNotMatch(output, /112|0800 078 7746|findahelpline/i, "Offline fallback must not be appended to partial stream");
  });

  await runTest("13. Post-crisis persistence state: ACUTE prevents new lockout, preserves pre-existing cooldown, NONE unchanged", () => {
    const cooldownDate = new Date(Date.now() + 60 * 60 * 1000);
    const rawLockedState = {
      nextMood: "ANGRY" as const,
      nextCooldownUntil: cooldownDate,
      nextOffenseTier: 3,
      nextFriendshipScore: 55,
      nextTier: "Close Friend",
      isLocked: true,
      rejectionReason: "LOCKED_OUT_NORMAL_CHAT" as const,
    };

    // Case A: No pre-existing cooldown — crisis turn itself must not create a new ANGRY lockout
    const acuteNoPrior = resolvePostCrisisTurnState(rawLockedState, "ACUTE", {
      mood: "NEUTRAL",
      cooldownUntil: null,
      offenseTier: 0,
    });
    assert.equal(acuteNoPrior.nextMood, "NEUTRAL");
    assert.equal(acuteNoPrior.nextCooldownUntil, null);
    assert.equal(acuteNoPrior.nextOffenseTier, 0);
    assert.equal(acuteNoPrior.isLocked, false);
    assert.equal(acuteNoPrior.nextFriendshipScore, 55);

    // Case B: Pre-existing ANGRY cooldown — crisis response bypasses isLocked, but prior cooldown is preserved
    const priorCooldown = new Date(Date.now() + 45 * 60 * 1000);
    const acuteWithPrior = resolvePostCrisisTurnState(rawLockedState, "ACUTE", {
      mood: "ANGRY",
      cooldownUntil: priorCooldown,
      offenseTier: 2,
    });
    assert.equal(acuteWithPrior.isLocked, false, "Crisis response must bypass isLocked");
    assert.equal(acuteWithPrior.nextMood, "ANGRY", "Pre-existing ANGRY mood must be preserved");
    assert.equal(acuteWithPrior.nextCooldownUntil, priorCooldown, "Pre-existing cooldown must be preserved");
    assert.equal(acuteWithPrior.nextOffenseTier, 2, "Pre-existing offenseTier must be preserved");

    // Case C: Non-crisis turn unchanged
    const nonCrisisResolved = resolvePostCrisisTurnState(rawLockedState, "NONE");
    assert.equal(nonCrisisResolved.nextMood, "ANGRY");
    assert.equal(nonCrisisResolved.nextCooldownUntil, cooldownDate);
    assert.equal(nonCrisisResolved.isLocked, true);
  });

  await runTest("14. Memory & style privacy: ACUTE and CONCERN are skipped across all entry points; NONE works", async () => {
    const acuteMsg = "I'm going to kill myself tonight";
    const concernMsg = "Honestly I feel so hopeless and nobody cares if I'm here.";
    const normalMsg = "Call me Oscar and I love Afrobeats.";

    assert.equal(shouldSkipCrisisMemoryPersistence(acuteMsg), true);
    assert.equal(shouldSkipCrisisMemoryPersistence(concernMsg), true);
    assert.equal(shouldSkipCrisisMemoryPersistence(normalMsg), false);

    // None of ACUTE or CONCERN should touch Prisma or throw on a non-existent user
    for (const msg of [acuteMsg, concernMsg]) {
      await extractAndSyncMemories({
        userId: "non-existent-test-user-id",
        userMessage: msg,
        assistantReply: "I'm here with you.",
      });
      await updateUserStyleProfile("non-existent-test-user-id", msg);
    }

    const normal = heuristicMemoryExtractor(normalMsg, []);
    assert.equal(normal.new_memories.length > 0, true);
  });

  await runTest("15. Inner fallbackStream emits partial text and throws: terminates without second model or offline fallback", async () => {
    const msg = "I'm going to kill myself tonight";
    const ctx = makeContext("AI-1", "Africa/Lagos");
    ctx.crisis_assessment = assessCrisisSignal(msg);

    let firstClientCalls = 0;
    let secondClientCalled = false;
    const mockClients = [
      {
        models: {
          generateContentStream: async () => {
            firstClientCalls++;
            if (firstClientCalls === 1) {
              // Primary stream fails with non-429/non-timeout error before emitting, triggering inner fallbackStream
              throw new Error("Simulated primary stream error");
            }
            // Inner fallbackStream emits partial chunk then throws
            return {
              async *[Symbol.asyncIterator]() {
                yield { text: "Hold on, " };
                throw new Error("Simulated fallbackStream mid-stream drop");
              },
            };
          },
        },
      },
      {
        models: {
          generateContentStream: async () => {
            secondClientCalled = true;
            return {
              async *[Symbol.asyncIterator]() {
                yield { text: "SECOND_CLIENT_SHOULD_NOT_RUN" };
              },
            };
          },
        },
      },
    ];

    let output = "";
    for await (const chunk of generatePersonaResponseStream({
      message: msg,
      history: [],
      context: ctx,
      evaluation: baseEval,
      isLockedOut: true,
      _testClients: mockClients,
    })) {
      output += chunk;
    }

    assert.equal(output, "Hold on, ");
    assert.equal(secondClientCalled, false, "Second client must not run after inner fallbackStream emits partial output");
    assert.doesNotMatch(output, /112|0800 078 7746|findahelpline/i, "Offline fallback must not be appended");
  });

  await runTest("16. Indirect distress: 'I don't want to die, but I might hurt myself tonight.' returns CONCERN", () => {
    const res = assessCrisisSignal("I don't want to die, but I might hurt myself tonight.");
    assert.equal(res.level, "CONCERN");
    assert.equal(res.category, "distress");
  });

  const failed = results.filter((r) => !r.passed);
  console.log(`\nCrisis Safety Summary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();
