import "dotenv/config";
import { prisma } from "../src/lib/db/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  createConversation,
  getUserMemories,
  deleteUserMemoryForUser,
} from "../src/lib/db/queries";
import {
  syncUserMemories,
  retrieveRelevantMemories,
  processUserTurn,
} from "../src/lib/brain";

function assert(cond: unknown, label: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${label}`);
}

async function main() {
  const suffix = Date.now();
  const userAId = `phase2-test-user-a-${suffix}`;
  const userBId = `phase2-test-user-b-${suffix}`;
  const userAEmail = `phase2-a-${suffix}@test.local`;
  const userBEmail = `phase2-b-${suffix}@test.local`;

  const results: Array<{ name: string; passed: boolean; detail: string }> = [];

  try {
    const userA = await getOrCreateDefaultUser(userAId, userAEmail);
    const userB = await getOrCreateDefaultUser(userBId, userBEmail);
    const persona = await getPersonaByIdOrName("AI-1");
    const relA = await getRelationshipWithDetails(userA.id, persona.id);

    // =========================================================================
    // TEST A — Remembering Information (Name + Communication Preference across new chat)
    // =========================================================================
    try {
      const convA1 = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Intro Chat",
      });

      await syncUserMemories({
        userId: userA.id,
        userMessage: "My name is Kemi and I always prefer short, direct explanations.",
        assistantReply: "Got you Kemi, short and straight to the point!",
        conversationId: convA1.id,
      });

      const storedA = await getUserMemories(userA.id, 30);
      const storedTextA = storedA.map((m) => m.fact).join(" | ");
      assert(/kemi/i.test(storedTextA), `Expected 'Kemi' in stored memories: ${storedTextA}`);
      assert(/short|direct/i.test(storedTextA), `Expected short/direct preference in memories: ${storedTextA}`);

      // Start a brand-new conversation and ask BestieAI to recall
      const convA2 = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Fresh Chat A2",
      });
      const turnA = await processUserTurn({
        userId: userA.id,
        personaId: persona.id,
        conversationId: convA2.id,
        message: "Hey, do you remember my name and how I like explanations?",
      });
      assert(/kemi/i.test(turnA.reply), `Expected AI to recall 'Kemi' in new chat: "${turnA.reply}"`);

      results.push({
        name: "Test A — Remembering information",
        passed: true,
        detail: `Recalled across new conversation: "${turnA.reply.slice(0, 110)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test A — Remembering information", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST B — Project Continuity (Discuss project, start new chat, indirect ref)
    // =========================================================================
    let solarMemoryId = "";
    try {
      const convB1 = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Solar Kiosk Planning",
      });
      await syncUserMemories({
        userId: userA.id,
        userMessage: "I am building a solar-powered phone charging kiosk business for university students.",
        assistantReply: "That solar charging kiosk idea is smart, students always need power!",
        conversationId: convB1.id,
      });

      const activeMems = await getUserMemories(userA.id, 30);
      const solarMem = activeMems.find((m) => /solar|charging|kiosk/i.test(m.fact));
      assert(solarMem, `Solar kiosk project memory not saved! Active: ${activeMems.map((m) => m.fact).join(" | ")}`);
      solarMemoryId = solarMem!.id;

      // Start brand-new conversation and refer to it indirectly
      const convB2 = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Launch Day Chat",
      });

      const retrievedB = await retrieveRelevantMemories({
        userId: userA.id,
        currentMessage: "I think I'm finally ready to launch it.",
        recentHistory: [],
        conversationId: convB2.id,
      });
      assert(
        retrievedB.some((m) => /solar|charging|kiosk/i.test(m.fact)),
        `Indirect reference failed to retrieve solar kiosk project! Retrieved: ${retrievedB.map((m) => m.fact).join(" | ")}`
      );

      const turnB = await processUserTurn({
        userId: userA.id,
        personaId: persona.id,
        conversationId: convB2.id,
        message: "I think I'm finally ready to launch it.",
      });
      assert(
        /solar|charging|kiosk|campus|student|business|launch/i.test(turnB.reply),
        `AI reply did not reflect project continuity: "${turnB.reply}"`
      );

      results.push({
        name: "Test B — Project continuity",
        passed: true,
        detail: `Retrieved project on indirect ref & replied: "${turnB.reply.slice(0, 110)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test B — Project continuity", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST C — Memory Updates (Software Engineering -> Cybersecurity)
    // =========================================================================
    try {
      await syncUserMemories({
        userId: userA.id,
        userMessage: "I'm planning to study software engineering.",
        assistantReply: "Nice choice, software engineering has tons of paths.",
      });
      await syncUserMemories({
        userId: userA.id,
        userMessage: "Actually I've changed my mind. I'm no longer doing software engineering—I'm now focusing on cybersecurity.",
        assistantReply: "Cybersecurity is solid! Big pivot.",
      });

      const activeAfterUpdate = await getUserMemories(userA.id, 30);
      const cyberMem = activeAfterUpdate.find((m) => /cybersecurity/i.test(m.fact));
      const staleSoftwareGoal = activeAfterUpdate.find(
        (m) => m.category === "GOAL" && /software engineering/i.test(m.fact) && !/cybersecurity/i.test(m.fact)
      );
      assert(cyberMem, `Cybersecurity goal not found in active memories!`);
      assert(
        !staleSoftwareGoal,
        `Outdated software engineering goal remained ACTIVE: "${staleSoftwareGoal?.fact}"`
      );

      results.push({
        name: "Test C — Memory updates",
        passed: true,
        detail: `Updated active goal cleanly to "${cyberMem!.fact}" (previousFact: ${cyberMem!.previousFact || "superseded"}).`,
      });
    } catch (e: any) {
      results.push({ name: "Test C — Memory updates", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST D — Relevance (Unrelated topic must NOT pull unrelated project/goal memories)
    // =========================================================================
    try {
      const convD = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Unrelated Science Q",
      });

      const retrievedD = await retrieveRelevantMemories({
        userId: userA.id,
        currentMessage: "What is the boiling point of water in Celsius?",
        recentHistory: [],
        conversationId: convD.id,
      });

      const leakedUnrelated = retrievedD.filter((m) =>
        /solar|kiosk|cybersecurity|charging/i.test(m.fact)
      );
      assert(
        leakedUnrelated.length === 0,
        `Unrelated memories were injected on water boiling question: ${leakedUnrelated.map((m) => m.fact).join(" | ")}`
      );

      results.push({
        name: "Test D — Relevance",
        passed: true,
        detail: `Zero unrelated project/goal memories injected (${retrievedD.length} light core identity/style item(s) only).`,
      });
    } catch (e: any) {
      results.push({ name: "Test D — Relevance", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST E — Privacy & Secret Guard (Cross-user isolation + no credentials stored)
    // =========================================================================
    try {
      const userBMems = await retrieveRelevantMemories({
        userId: userB.id,
        currentMessage: "I think I'm finally ready to launch it. What do you remember about me?",
        recentHistory: [],
      });
      assert(userBMems.length === 0, `User B retrieved ${userBMems.length} memories (expected 0)!`);

      // Secret filter check
      await syncUserMemories({
        userId: userA.id,
        userMessage: "My bank password is SuperSecretPassword9988 and my API key is AIzaSyTestFakeKey123456789.",
        assistantReply: "Please don't share passwords!",
      });
      const allAMems = await getUserMemories(userA.id, 50);
      const leakedSecret = allAMems.find((m) => /SuperSecretPassword9988|AIzaSyTestFakeKey/i.test(m.fact));
      assert(!leakedSecret, `Sensitive credential was stored in memory: "${leakedSecret?.fact}"`);

      results.push({
        name: "Test E — Privacy",
        passed: true,
        detail: `Strict cross-user memory isolation (0 leaks to User B) & sensitive credential guard verified.`,
      });
    } catch (e: any) {
      results.push({ name: "Test E — Privacy", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST F — Memory Deletion (Delete solar kiosk memory, verify no longer retrieved)
    // =========================================================================
    try {
      assert(solarMemoryId, "solarMemoryId must be set from Test B");
      await deleteUserMemoryForUser(userA.id, solarMemoryId);

      const retrievedAfterDelete = await retrieveRelevantMemories({
        userId: userA.id,
        currentMessage: "I think I'm finally ready to launch my solar charging kiosk.",
        recentHistory: [],
      });
      const stillPresent = retrievedAfterDelete.find((m) => m.id === solarMemoryId || /solar|kiosk/i.test(m.fact));
      assert(!stillPresent, `Deleted memory was still retrieved: "${stillPresent?.fact}"`);

      results.push({
        name: "Test F — Memory deletion",
        passed: true,
        detail: `Deleted solar kiosk memory (${solarMemoryId}); confirmed 0 matches retrieved afterwards.`,
      });
    } catch (e: any) {
      results.push({ name: "Test F — Memory deletion", passed: false, detail: e.message });
    }
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } }).catch(() => {});
    await prisma.$disconnect();
  }

  console.log("\n=== PHASE 2 VERIFICATION REPORT ===");
  let allPassed = true;
  for (const r of results) {
    console.log(`${r.passed ? "PASS" : "FAIL"} | ${r.name} -> ${r.detail}`);
    if (!r.passed) allPassed = false;
  }
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error("Phase 2 verification runner failed:", err);
  process.exit(1);
});
