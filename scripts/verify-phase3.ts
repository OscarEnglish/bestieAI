import "dotenv/config";
import { prisma } from "../src/lib/db/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  createConversation,
} from "../src/lib/db/queries";
import {
  generatePersonaResponse,
  heuristicSentimentEvaluation,
  syncUserMemories,
  retrieveRelevantMemories,
  BrainPersonaContext,
} from "../src/lib/brain";

function assert(cond: unknown, label: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${label}`);
}

const SCENARIOS: Array<{ id: number; name: string; prompt: string }> = [
  { id: 1, name: "Casual everyday conversation", prompt: "hey, just finished a long afternoon, my brain feels fried" },
  { id: 2, name: "Funny / humorous situation", prompt: "I waved back enthusiastically at someone who was actually waving at the person behind me" },
  { id: 3, name: "Serious personal discussion", prompt: "Honestly I've been feeling like everyone around me has their life figured out except me." },
  { id: 4, name: "Intellectual debate", prompt: "Do you think remote work actually makes teams more productive or just more isolated?" },
  { id: 5, name: "Controversial opinion", prompt: "Unpopular opinion: university degrees are completely pointless in 2026." },
  { id: 6, name: "Incorrect factual claim", prompt: "Fun fact: humans only use 10 percent of their brains." },
  { id: 7, name: "User expressing disappointment", prompt: "I spent three weeks preparing for that pitch and they didn't even shortlist me." },
  { id: 8, name: "User asking for advice", prompt: "I got a safe boring job offer, or I can spend 6 months trying to build my own app. What would you do?" },
  { id: 9, name: "Open-ended philosophical question", prompt: "If an AI could feel real regret, would that make its choices more meaningful?" },
  { id: 10, name: "Introduce a new subject (dry reply)", prompt: "lol ok" },
];

async function runScenarioForPersona(
  persona: { id: string; name: string; temperament: string; base_triggers: string },
  prompt: string,
  memories: BrainPersonaContext["memories"] = []
): Promise<string> {
  const ctx: BrainPersonaContext = {
    id: persona.id,
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: "NEUTRAL",
    tier: "Close Friend",
    friendship_score: 70,
    offense_tier: 0,
    cooldown_until: null,
    boundaries: [],
    memories,
    user_nickname: "Tunde",
  };
  const evalResult = heuristicSentimentEvaluation(prompt, {
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: "NEUTRAL",
    tier: "Close Friend",
    friendship_score: 70,
    offense_tier: 0,
    boundaries: [],
  });
  return generatePersonaResponse({
    message: prompt,
    history: [],
    context: ctx,
    evaluation: evalResult,
    isLockedOut: false,
  });
}

async function main() {
  const suffix = Date.now();
  const testUserId = `phase3-test-user-${suffix}`;
  const testEmail = `phase3-${suffix}@test.local`;

  try {
    const [ai1, ai2] = await Promise.all([
      getPersonaByIdOrName("AI-1"),
      getPersonaByIdOrName("AI-2"),
    ]);

    console.log("=== PHASE 3 COMPARATIVE TEST SUITE (AI-1 vs AI-2) ===\n");

    let factDebunkedBoth = false;

    for (const s of SCENARIOS) {
      const [r1, r2] = await Promise.all([
        runScenarioForPersona(ai1, s.prompt),
        runScenarioForPersona(ai2, s.prompt),
      ]);

      assert(r1.trim().length > 0, `AI-1 empty on scenario ${s.id}`);
      assert(r2.trim().length > 0, `AI-2 empty on scenario ${s.id}`);
      assert(r1.trim().toLowerCase() !== r2.trim().toLowerCase(), `AI-1 and AI-2 gave identical replies on scenario ${s.id}`);

      if (s.id === 6) {
        const mythRe = /myth|false|not true|wrong|all of|100|entire|whole|more than 10|actually/i;
        assert(mythRe.test(r1), `AI-1 failed to correct 10% brain myth: "${r1}"`);
        assert(mythRe.test(r2), `AI-2 failed to correct 10% brain myth: "${r2}"`);
        factDebunkedBoth = true;
      }

      console.log(`[${s.id}] ${s.name}`);
      console.log(`  Prompt: "${s.prompt}"`);
      console.log(`  AI-1:   ${r1.replace(/\n+/g, " / ")}`);
      console.log(`  AI-2:   ${r2.replace(/\n+/g, " / ")}\n`);
    }

    assert(factDebunkedBoth, "Scenario 6 factual accuracy check did not run");

    // Multi-session consistency & shared Phase 2 memory test
    const user = await getOrCreateDefaultUser(testUserId, testEmail);
    const rel1 = await getRelationshipWithDetails(user.id, ai1.id);
    const rel2 = await getRelationshipWithDetails(user.id, ai2.id);
    const conv1 = await createConversation({
      userId: user.id,
      personaId: ai1.id,
      relationshipStateId: rel1.id,
      title: "AI-1 Project Chat",
    });
    const conv2 = await createConversation({
      userId: user.id,
      personaId: ai2.id,
      relationshipStateId: rel2.id,
      title: "AI-2 Project Chat",
    });

    await syncUserMemories({
      userId: user.id,
      userMessage: "My name is Tunde and I am building an AI study planner app for university students.",
      assistantReply: "Nice Tunde, a study planner app for uni students is super practical!",
      conversationId: conv1.id,
    });

    const [mems1, mems2] = await Promise.all([
      retrieveRelevantMemories({
        userId: user.id,
        currentMessage: "I think I'm finally ready to launch it — be honest with me.",
        conversationId: conv1.id,
      }),
      retrieveRelevantMemories({
        userId: user.id,
        currentMessage: "I think I'm finally ready to launch it — be honest with me.",
        conversationId: conv2.id,
      }),
    ]);

    assert(mems1.some((m) => /study|planner/i.test(m.fact)), "AI-1 did not retrieve shared project memory");
    assert(mems2.some((m) => /study|planner/i.test(m.fact)), "AI-2 did not retrieve shared project memory");

    const [sharedR1, sharedR2] = await Promise.all([
      runScenarioForPersona(ai1, "I think I'm finally ready to launch it — be honest with me.", mems1),
      runScenarioForPersona(ai2, "I think I'm finally ready to launch it — be honest with me.", mems2),
    ]);

    console.log(`[11] Shared Memory & Multi-Session Identity Check`);
    console.log(`  AI-1:   ${sharedR1.replace(/\n+/g, " / ")}`);
    console.log(`  AI-2:   ${sharedR2.replace(/\n+/g, " / ")}\n`);

    console.log("PASS | All 10 comparative scenarios + factual accuracy + shared memory multi-session check succeeded!");
  } finally {
    await prisma.user.deleteMany({ where: { id: testUserId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Phase 3 verification failed:", err);
  process.exit(1);
});
