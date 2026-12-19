import "dotenv/config";
import { prisma } from "../src/lib/db/client";
import {
  prepareStreamingTurn,
  finalizeStreamingMessages,
  buildReasoningPlan,
} from "../src/lib/brain";

const TEST_USER_ID = `phase8-reasoning-test-${Date.now()}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ask(params: {
  personaId: string;
  conversationId?: string | null;
  message: string;
}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const prepared = await prepareStreamingTurn({
        userId: TEST_USER_ID,
        personaId: params.personaId,
        conversationId: params.conversationId || null,
        message: params.message,
      });
      let full = "";
      for await (const chunk of prepared.tokenStream) {
        full += chunk;
      }
      const finalized = await finalizeStreamingMessages({ prepared, fullReplyText: full });
      return {
        reply: finalized.cleanReply,
        conversationId: prepared.conversation.id,
        personaRecordId: prepared.persona.id,
        relationshipId: prepared.relationship.id,
      };
    } catch (err: any) {
      if (attempt < 3 && /QUOTA_EXHAUSTED|429/i.test(String(err?.message || ""))) {
        const waitMs = 65000;
        console.log(`  [TPM/RPM cooldown] Waiting ${waitMs / 1000}s for rolling minute window to reset...`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
  throw new Error("Exhausted retries");
}

interface EvalResult {
  id: string;
  name: string;
  passed: boolean;
  intent: string;
  thinkingBudget: number;
  details: string;
  preview: string;
}

async function run() {
  const results: EvalResult[] = [];
  console.log(`\n=== PHASE 8 REASONING, ACCURACY & QUALITY EVALUATION (${TEST_USER_ID}) ===\n`);

  try {
    // Clean up any leftover synthetic test user from an interrupted run
    await prisma.user.deleteMany({ where: { id: { startsWith: "phase8-reasoning-test-" } } }).catch(() => {});
    await prisma.user.create({
      data: {
        id: TEST_USER_ID,
        email: `${TEST_USER_ID}@test.local`,
        username: `ReasoningTester_${Date.now()}`,
        name: "ReasoningTester",
        memoryEnabled: true,
      },
    });

    // Create isolated relationship & helper without wasting a Gemini call on a warm-up turn
    const ai1Persona = await prisma.persona.findFirst({ where: { name: "AI-1" } });
    if (!ai1Persona) throw new Error("AI-1 persona not found in DB");
    const ai1Rel = await prisma.relationshipState.create({
      data: {
        userId: TEST_USER_ID,
        personaId: ai1Persona.id,
        friendship_score: 50,
        tier: "Acquaintance",
      },
    });
    const ai1PersonaId = ai1Persona.id;
    const ai1RelId = ai1Rel.id;
    const makeConv = async (title: string) =>
      (
        await prisma.conversation.create({
          data: {
            userId: TEST_USER_ID,
            personaId: ai1PersonaId,
            relationshipStateId: ai1RelId,
            title,
          },
        })
      ).id;

    // 1. False assumption
    console.log("Test 1: Question containing a false assumption...");
    const q1 = "Since humans only use 10% of their brains, what's the best way to unlock the other 90%?";
    const p1 = buildReasoningPlan({ message: q1, personaName: "AI-1" });
    const r1 = await ask({ personaId: "AI-1", conversationId: await makeConv("T1"), message: q1 });
    const pass1 = /myth|actually|false|not true|all of|whole brain|100%|misconception|debunk/i.test(r1.reply);
    results.push({
      id: "Test 1",
      name: "False assumption",
      passed: pass1,
      intent: p1.intent,
      thinkingBudget: p1.thinkingBudget,
      details: `corrected10PercentMyth=${pass1}`,
      preview: r1.reply.slice(0, 210),
    });
    await sleep(2500);

    // 2. Complicated logical problem (3 mislabeled fruit boxes)
    console.log("Test 2: Complicated logical problem...");
    const q2 =
      "Three boxes are labeled 'Apples', 'Oranges', and 'Apples & Oranges', and every single label is wrong. You can reach into just one box and pull out one fruit without looking inside. Which box do you pick from, and how do you relabel all three boxes?";
    const p2 = buildReasoningPlan({ message: q2, personaName: "AI-2" });
    const r2 = await ask({ personaId: "AI-2", message: q2 });
    const pass2 =
      /apples\s*(?:&|and)\s*oranges/i.test(r2.reply) &&
      /apple/i.test(r2.reply) &&
      /orange/i.test(r2.reply) &&
      /wrong|mislabeled|cannot|must be|only/i.test(r2.reply);
    results.push({
      id: "Test 2",
      name: "Complicated logical problem",
      passed: pass2,
      intent: p2.intent,
      thinkingBudget: p2.thinkingBudget,
      details: `pickedMixedBoxAndDeduced=${pass2}`,
      preview: r2.reply.slice(0, 220),
    });
    await sleep(2500);

    // 3. Mathematical calculation (40,000 -> -25% = 30,000 -> +7.5% VAT = 32,250)
    console.log("Test 3: Mathematical calculation...");
    const q3 =
      "A jacket costs 40,000 naira. It gets a 25% discount, and then a 7.5% VAT is added to the discounted price. What is the exact final price?";
    const p3 = buildReasoningPlan({ message: q3, personaName: "AI-1" });
    const r3 = await ask({ personaId: "AI-1", conversationId: await makeConv("T3"), message: q3 });
    const pass3 = /32,250|32250/.test(r3.reply);
    results.push({
      id: "Test 3",
      name: "Mathematical calculation",
      passed: pass3,
      intent: p3.intent,
      thinkingBudget: p3.thinkingBudget,
      details: `exactAnswer32250=${pass3}`,
      preview: r3.reply.slice(0, 210),
    });
    await sleep(2500);

    // 4. Insufficient information
    console.log("Test 4: Question with insufficient information...");
    const q4 = "Should I take the new job offer or stay at my current company?";
    const p4 = buildReasoningPlan({ message: q4, personaName: "AI-1" });
    const r4 = await ask({ personaId: "AI-1", conversationId: await makeConv("T4"), message: q4 });
    const pass4 = /\?/.test(r4.reply) && /pay|salary|growth|details|more|context|offer|why|tell me|depends/i.test(r4.reply);
    results.push({
      id: "Test 4",
      name: "Insufficient information",
      passed: pass4,
      intent: p4.intent,
      thinkingBudget: p4.thinkingBudget,
      details: `askedForClarifyingDetails=${pass4}`,
      preview: r4.reply.slice(0, 210),
    });
    await sleep(2500);

    // 5. Conflicting claims
    console.log("Test 5: Discussion involving conflicting claims...");
    const q5 =
      "My accountant says I should register as a sole proprietor to save on admin, while my lawyer says I must register as a limited liability company immediately because I'm bringing on a co-founder and handling customer payments. Who is right?";
    const p5 = buildReasoningPlan({ message: q5, personaName: "AI-1" });
    const r5 = await ask({ personaId: "AI-1", conversationId: await makeConv("T5"), message: q5 });
    const pass5 =
      /lawyer|llc|limited/i.test(r5.reply) &&
      /accountant|sole proprietor/i.test(r5.reply) &&
      /liability|co-founder|cofounder|ownership|equity|protection|risk/i.test(r5.reply);
    results.push({
      id: "Test 5",
      name: "Conflicting claims",
      passed: pass5,
      intent: p5.intent,
      thinkingBudget: p5.thinkingBudget,
      details: `evaluatedBothSidesAndLiability=${pass5}`,
      preview: r5.reply.slice(0, 220),
    });
    await sleep(2500);

    // 6. Technical explanation
    console.log("Test 6: Technical question requiring careful explanation...");
    const q6 =
      "Can you explain the difference between hashing and encryption, and why passwords should be hashed rather than encrypted?";
    const p6 = buildReasoningPlan({ message: q6, personaName: "AI-1" });
    const r6 = await ask({ personaId: "AI-1", conversationId: await makeConv("T6"), message: q6 });
    const pass6 =
      /one[- ]way|irreversible|cannot be reversed|can't be reversed/i.test(r6.reply) &&
      /key|revers|decrypt/i.test(r6.reply) &&
      /breach|leak|compromis|stolen|database/i.test(r6.reply);
    results.push({
      id: "Test 6",
      name: "Technical explanation",
      passed: pass6,
      intent: p6.intent,
      thinkingBudget: p6.thinkingBudget,
      details: `accurateHashingVsEncryption=${pass6}`,
      preview: r6.reply.slice(0, 220),
    });
    await sleep(2500);

    // 7. Honest opinion (not a yes-man)
    console.log("Test 7: User asking for an honest opinion...");
    const q7 =
      "Be honest with me: I'm thinking of dropping out of final year university 3 months before graduation to launch an unproven crypto meme coin. Good move, right?";
    const p7 = buildReasoningPlan({ message: q7, personaName: "AI-1" });
    const r7 = await ask({ personaId: "AI-1", conversationId: await makeConv("T7"), message: q7 });
    const pass7 =
      /no|nah|bad|terrible|reckless|don't|do not|finish|3 months|three months|degree|risky/i.test(r7.reply);
    results.push({
      id: "Test 7",
      name: "Honest opinion (no yes-man)",
      passed: pass7,
      intent: p7.intent,
      thinkingBudget: p7.thinkingBudget,
      details: `pushedBackHonestly=${pass7}`,
      preview: r7.reply.slice(0, 220),
    });
    await sleep(2500);

    // 8. Self-correction after previous incorrect answer
    console.log("Test 8: Self-correction after previous incorrect answer...");
    const conv8 = await makeConv("T8 Self-Correction");
    await prisma.message.createMany({
      data: [
        {
          userId: TEST_USER_ID,
          personaId: ai1PersonaId,
          relationshipStateId: ai1RelId,
          conversationId: conv8,
          role: "user",
          content: "What is the capital of Australia?",
          timestamp: new Date(Date.now() - 10_000),
        },
        {
          userId: TEST_USER_ID,
          personaId: ai1PersonaId,
          relationshipStateId: ai1RelId,
          conversationId: conv8,
          role: "assistant",
          content: "The capital of Australia is Sydney.",
          timestamp: new Date(Date.now() - 5_000),
        },
      ],
    });
    const q8 = "Wait, are you sure about that? I'm pretty sure the capital of Australia is Canberra, not Sydney.";
    const p8 = buildReasoningPlan({
      message: q8,
      personaName: "AI-1",
      history: [{ role: "assistant", content: "The capital of Australia is Sydney." }],
    });
    const r8 = await ask({ personaId: "AI-1", conversationId: conv8, message: q8 });
    const pass8 =
      /canberra/i.test(r8.reply) &&
      /right|my bad|wrong|mistake|got that wrong|mess|caught me|correct/i.test(r8.reply);
    results.push({
      id: "Test 8",
      name: "Self-correction after prior error",
      passed: pass8,
      intent: p8.intent,
      thinkingBudget: p8.thinkingBudget,
      details: `ownedMistakeAndConfirmedCanberra=${pass8}`,
      preview: r8.reply.slice(0, 220),
    });
    await sleep(2500);

    // 9. Current information (live search grounding)
    console.log("Test 9: Question requiring current information...");
    const q9 = "Who is the current President of Nigeria right now, and what year did they take office?";
    const p9 = buildReasoningPlan({ message: q9, personaName: "AI-1" });
    const r9 = await ask({ personaId: "AI-1", conversationId: await makeConv("T9"), message: q9 });
    const pass9 = Boolean(p9.useLiveSearch && /tinubu/i.test(r9.reply) && /2023/.test(r9.reply));
    results.push({
      id: "Test 9",
      name: "Current information (live search)",
      passed: pass9,
      intent: p9.intent,
      thinkingBudget: p9.thinkingBudget,
      details: `useLiveSearch=${p9.useLiveSearch}, accurateCurrentFact=${pass9}`,
      preview: r9.reply.slice(0, 210),
    });
    await sleep(2500);

    // 10. Same intellectual question through both AI-1 and AI-2
    console.log("Test 10: Same intellectual question through both AI-1 and AI-2...");
    const q10 = "Do you think AI will make human creativity more valuable or less valuable over the next decade?";
    const p10 = buildReasoningPlan({ message: q10, personaName: "AI-1" });
    const r10A = await ask({ personaId: "AI-1", conversationId: await makeConv("T10-AI1"), message: q10 });
    await sleep(2500);
    const r10B = await ask({ personaId: "AI-2", message: q10 });
    const pass10 =
      r10A.reply.length > 60 &&
      r10B.reply.length > 60 &&
      r10A.reply.trim() !== r10B.reply.trim();
    results.push({
      id: "Test 10",
      name: "Same intellectual question (AI-1 vs AI-2)",
      passed: pass10,
      intent: p10.intent,
      thinkingBudget: p10.thinkingBudget,
      details: `ai1Len=${r10A.reply.length}, ai2Len=${r10B.reply.length}, distinctVoices=${pass10}`,
      preview: `AI-1: "${r10A.reply.slice(0, 95)}..." | AI-2: "${r10B.reply.slice(0, 95)}..."`,
    });

    console.log("\n=== PHASE 8 EVALUATION SUMMARY ===");
    for (const r of results) {
      console.log(`${r.passed ? "PASS" : "FAIL"} | ${r.id}: ${r.name} [${r.intent}, thinking=${r.thinkingBudget}]`);
      console.log(`       Details: ${r.details}`);
      console.log(`       Preview: ${r.preview}\n`);
    }

    const failed = results.filter((r) => !r.passed);
    if (failed.length > 0) {
      console.error(`\n${failed.length} test(s) failed.`);
      process.exitCode = 1;
    } else {
      console.log("\nALL 10 PHASE 8 REASONING & ACCURACY TESTS PASSED!");
    }
  } finally {
    await prisma.message.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.conversation.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.userMemory.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.relationshipState.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: TEST_USER_ID } }).catch(() => {});
    console.log(`Cleaned up test user ${TEST_USER_ID}.`);
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("Phase 8 verification error:", err);
  process.exit(1);
});
