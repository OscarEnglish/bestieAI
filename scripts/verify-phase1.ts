import "dotenv/config";
import { prisma } from "../src/lib/db/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  createConversation,
  getOrCreateActiveConversation,
  getConversationMessages,
  getOlderMessagesForConversation,
  saveMessage,
} from "../src/lib/db/queries";
import {
  prepareStreamingTurn,
  finalizeStreamingMessages,
  processUserTurn,
  buildGeminiContextWindow,
  maybeUpdateConversationSummary,
} from "../src/lib/brain";

function assert(cond: unknown, label: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${label}`);
}

async function main() {
  const suffix = Date.now();
  const userAId = `phase1-test-user-a-${suffix}`;
  const userBId = `phase1-test-user-b-${suffix}`;
  const userAEmail = `phase1-a-${suffix}@test.local`;
  const userBEmail = `phase1-b-${suffix}@test.local`;

  const results: Array<{ name: string; passed: boolean; detail: string }> = [];

  try {
    const userA = await getOrCreateDefaultUser(userAId, userAEmail);
    const userB = await getOrCreateDefaultUser(userBId, userBEmail);
    const persona = await getPersonaByIdOrName("AI-1");
    const relA = await getRelationshipWithDetails(userA.id, persona.id);
    const relB = await getRelationshipWithDetails(userB.id, persona.id);

    // =========================================================================
    // TEST A — Message Persistence (Streaming Path: User + AI saved BEFORE done)
    // =========================================================================
    try {
      const convA = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Test A Chat",
      });

      const prepared = await prepareStreamingTurn({
        userId: userA.id,
        email: userAEmail,
        personaId: persona.id,
        conversationId: convA.id,
        message: "Hey Bestie, testing persistence right now!",
      });

      let streamedText = "";
      for await (const chunk of prepared.tokenStream) {
        streamedText += chunk;
      }
      const finalized = await finalizeStreamingMessages({
        prepared,
        fullReplyText: streamedText,
      });

      assert(finalized.savedUserMessageId, "savedUserMessageId must exist");
      assert(finalized.savedAssistantMessageId, "savedAssistantMessageId must exist");

      // Simulate browser refresh by reading fresh from Postgres
      const reloaded = await getConversationMessages(convA.id, userA.id, 50);
      assert(reloaded.length === 2, `Expected 2 messages after refresh, got ${reloaded.length}`);
      assert(reloaded[0].role === "user", "First message must be user");
      assert(reloaded[1].role === "assistant", "Second message must be assistant");
      assert(reloaded[0].id === finalized.savedUserMessageId, "User ID must match persisted DB ID");
      assert(reloaded[1].id === finalized.savedAssistantMessageId, "Assistant ID must match persisted DB ID");

      results.push({
        name: "Test A — Message persistence",
        passed: true,
        detail: `User & assistant messages persisted before SSE done (${reloaded.length} msgs reloaded cleanly).`,
      });
    } catch (e: any) {
      results.push({ name: "Test A — Message persistence", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST B — Previous Conversations (Create 2, switch away & return)
    // =========================================================================
    const conv1 = await createConversation({
      userId: userA.id,
      personaId: persona.id,
      relationshipStateId: relA.id,
      title: "Business Idea Thread",
    });
    const conv2 = await createConversation({
      userId: userA.id,
      personaId: persona.id,
      relationshipStateId: relA.id,
      title: "Cooking Thread",
    });

    try {
      const baseTs = Date.now() - 60_000;
      await saveMessage({
        conversationId: conv1.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "user",
        content: "I have been thinking about starting a business.",
        timestamp: new Date(baseTs),
      });
      await saveMessage({
        conversationId: conv1.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "assistant",
        content: "What kind of business are you considering?",
        timestamp: new Date(baseTs + 1000),
      });
      await saveMessage({
        conversationId: conv1.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "user",
        content: "Something around technology.",
        timestamp: new Date(baseTs + 2000),
      });
      await saveMessage({
        conversationId: conv1.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "assistant",
        content: "Interesting. What area of technology?",
        timestamp: new Date(baseTs + 3000),
      });
      await saveMessage({
        conversationId: conv1.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "user",
        content: "Maybe software development.",
        timestamp: new Date(baseTs + 4000),
      });

      // Exchange messages in Conv 2
      await saveMessage({
        conversationId: conv2.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "user",
        content: "I am baking Nigerian meat pies for a weekend party.",
        timestamp: new Date(baseTs + 5000),
      });
      await saveMessage({
        conversationId: conv2.id,
        relationshipStateId: relA.id,
        userId: userA.id,
        personaId: persona.id,
        role: "assistant",
        content: "Ooh meat pies! Save me two.",
        timestamp: new Date(baseTs + 6000),
      });

      // Switch to Conv 2, then back to Conv 1
      const loadedConv2 = await getConversationMessages(conv2.id, userA.id, 50);
      const loadedConv1 = await getConversationMessages(conv1.id, userA.id, 50);

      assert(loadedConv2.length === 2, `Conv 2 expected 2 msgs, got ${loadedConv2.length}`);
      assert(loadedConv1.length === 5, `Conv 1 expected 5 msgs, got ${loadedConv1.length}`);
      assert(loadedConv1[0].content.includes("starting a business"), "Conv 1 order mismatch at index 0");
      assert(loadedConv1[4].content.includes("software development"), "Conv 1 order mismatch at index 4");

      results.push({
        name: "Test B — Previous conversations",
        passed: true,
        detail: `Switched Conv 1 (5 msgs) -> Conv 2 (2 msgs) -> Conv 1 (5 msgs in exact chronological order).`,
      });
    } catch (e: any) {
      results.push({ name: "Test B — Previous conversations", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST C — Conversation Continuity (Follow-up on software business in Conv 1)
    // =========================================================================
    try {
      const followUp1 = await processUserTurn({
        userId: userA.id,
        personaId: persona.id,
        conversationId: conv1.id,
        message: "I have finally decided what I want to do.",
      });
      assert(followUp1.conversationId === conv1.id, "Reply 1 must stay in Conv 1");
      assert(followUp1.reply.length > 0, "Reply 1 must be non-empty");

      // Direct recall probe proving Gemini received and understood earlier Conv 1 turns
      const followUp2 = await processUserTurn({
        userId: userA.id,
        personaId: persona.id,
        conversationId: conv1.id,
        message: "Wait, remind me what exact area of technology I said I was considering for my business?",
      });
      const recallLower = followUp2.reply.toLowerCase();
      assert(
        /software|dev/i.test(recallLower),
        `AI failed to recall earlier software development context: "${followUp2.reply}"`
      );

      results.push({
        name: "Test C — Conversation continuity",
        passed: true,
        detail: `Follow-up: "${followUp1.reply.slice(0, 70)}" | Recall probe: "${followUp2.reply.slice(0, 90)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test C — Conversation continuity", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST D — Conversation Isolation (Cross-conversation & Cross-user)
    // =========================================================================
    try {
      const ctx1 = await buildGeminiContextWindow({ conversationId: conv1.id, userId: userA.id });
      const ctx2 = await buildGeminiContextWindow({ conversationId: conv2.id, userId: userA.id });

      const text1 = ctx1.history.map((m) => m.content).join(" ").toLowerCase();
      const text2 = ctx2.history.map((m) => m.content).join(" ").toLowerCase();

      assert(!text1.includes("meat pies"), "Conv 1 leaked Conv 2 content!");
      assert(!text2.includes("software development"), "Conv 2 leaked Conv 1 content!");

      // Cross-user isolation: User B attempting to access User A's conv1 must get 0 messages & never conv1.id
      const stolenMsgs = await getConversationMessages(conv1.id, userB.id, 50);
      assert(stolenMsgs.length === 0, "User B must see 0 messages from User A's conversation");

      const resolvedForB = await getOrCreateActiveConversation({
        userId: userB.id,
        personaId: persona.id,
        relationshipStateId: relB.id,
        conversationId: conv1.id,
      });
      assert(resolvedForB.id !== conv1.id, "User B must NEVER resolve User A's conversationId");

      results.push({
        name: "Test D — Conversation isolation",
        passed: true,
        detail: `Zero cross-conversation contamination & strict cross-user isolation verified.`,
      });
    } catch (e: any) {
      results.push({ name: "Test D — Conversation isolation", passed: false, detail: e.message });
    }

    // =========================================================================
    // TEST E — Long Conversations (36 messages: Pagination + Rolling Summary)
    // =========================================================================
    try {
      const convLong = await createConversation({
        userId: userA.id,
        personaId: persona.id,
        relationshipStateId: relA.id,
        title: "Long Thread",
      });

      const startTs = Date.now() - 3600_000;
      const seedPairs = [
        ["I am moving to Lagos next month to launch a fintech startup.", "Lagos fintech? Big move, what problem are you solving?"],
        ["Cross-border student tuition payments with instant Naira conversion.", "That's actually huge, students struggle with that daily."],
      ];
      for (let i = 0; i < 16; i++) {
        seedPairs.push([
          `Follow-up update #${i + 1}: still working through logistics and daily routines.`,
          `Got it, taking step ${i + 1} one day at a time.`,
        ]);
      }

      let seq = 0;
      const bulkRows = [];
      for (const [uText, aText] of seedPairs) {
        bulkRows.push({
          conversationId: convLong.id,
          relationshipStateId: relA.id,
          userId: userA.id,
          personaId: persona.id,
          role: "user",
          content: uText,
          timestamp: new Date(startTs + seq++ * 1000),
        });
        bulkRows.push({
          conversationId: convLong.id,
          relationshipStateId: relA.id,
          userId: userA.id,
          personaId: persona.id,
          role: "assistant",
          content: aText,
          timestamp: new Date(startTs + seq++ * 1000),
        });
      }
      await prisma.message.createMany({ data: bulkRows });

      // Verify full pagination from newest -> oldest with zero duplicates
      const firstPage = await getConversationMessages(convLong.id, userA.id, 15);
      const allLoaded = [...firstPage];
      let hasMore = true;
      let guard = 0;
      while (hasMore && guard < 10) {
        guard++;
        const oldestId = allLoaded[0].id;
        const page = await getOlderMessagesForConversation(convLong.id, userA.id, oldestId, 15);
        allLoaded.unshift(...page.messages);
        hasMore = page.hasMore;
      }

      const uniqueIds = new Set(allLoaded.map((m) => m.id));
      assert(allLoaded.length === 36, `Expected 36 paginated messages, got ${allLoaded.length}`);
      assert(uniqueIds.size === 36, `Duplicate messages found in pagination (${uniqueIds.size}/36 unique)`);
      assert(allLoaded[0].content.includes("fintech startup"), "Oldest message not retrieved accurately");

      // Trigger rolling conversation summary for older turns
      const summarized = await maybeUpdateConversationSummary({
        conversationId: convLong.id,
        userId: userA.id,
        personaName: "AI-1",
      });
      assert(summarized, "maybeUpdateConversationSummary should have summarized older turns");

      const longCtx = await buildGeminiContextWindow({
        conversationId: convLong.id,
        userId: userA.id,
      });
      assert(longCtx.history.length <= 24, `Context window must stay bounded (got ${longCtx.history.length})`);
      assert(
        Boolean(longCtx.conversationSummary && /lagos|fintech|tuition/i.test(longCtx.conversationSummary)),
        `Rolling summary did not preserve early Lagos/fintech context: "${longCtx.conversationSummary}"`
      );

      results.push({
        name: "Test E — Long conversations",
        passed: true,
        detail: `Paginated all 36/36 unique messages cleanly; bounded context (${longCtx.history.length} recent) + rolling summary preserved early Lagos/fintech context.`,
      });
    } catch (e: any) {
      results.push({ name: "Test E — Long conversations", passed: false, detail: e.message });
    }
  } finally {
    // Clean up ONLY synthetic Phase 1 test users (cascades to their test conversations/messages)
    await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } }).catch(() => {});
    await prisma.$disconnect();
  }

  console.log("\n=== PHASE 1 VERIFICATION REPORT ===");
  let allPassed = true;
  for (const r of results) {
    console.log(`${r.passed ? "PASS" : "FAIL"} | ${r.name} -> ${r.detail}`);
    if (!r.passed) allPassed = false;
  }
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error("Verification runner failed:", err);
  process.exit(1);
});
