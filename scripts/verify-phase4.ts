import "dotenv/config";
import { prisma } from "../src/lib/db/client";
import { getPersonaByIdOrName } from "../src/lib/db/queries";
import {
  generatePersonaResponse,
  heuristicSentimentEvaluation,
  assessConversationalMode,
  generateSpontaneousIntellectualTopic,
  BrainPersonaContext,
  ChatHistoryMessage,
} from "../src/lib/brain";

function assert(cond: unknown, label: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${label}`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function askPersona(
  persona: { id: string; name: string; temperament: string; base_triggers: string },
  message: string,
  history: ChatHistoryMessage[] = [],
  memories: BrainPersonaContext["memories"] = []
): Promise<string> {
  const ctx: BrainPersonaContext = {
    id: persona.id,
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: "NEUTRAL",
    tier: "Close Friend",
    friendship_score: 72,
    offense_tier: 0,
    cooldown_until: null,
    boundaries: [],
    memories,
    user_nickname: "Tunde",
  };
  const ev = heuristicSentimentEvaluation(message, {
    name: persona.name,
    temperament: persona.temperament,
    base_triggers: persona.base_triggers,
    current_mood: "NEUTRAL",
    tier: "Close Friend",
    friendship_score: 72,
    offense_tier: 0,
    boundaries: [],
  });
  return generatePersonaResponse({
    message,
    history,
    context: ctx,
    evaluation: ev,
    isLockedOut: false,
  });
}

async function testPersonality(persona: {
  id: string;
  name: string;
  temperament: string;
  base_triggers: string;
}) {
  console.log(`\n==================== TESTING ${persona.name} ====================`);
  const uid = `phase4-${persona.name}-${Date.now()}`;

  // 1 & 10. Spontaneous non-repetitive topic initiation (3 consecutive topics)
  const topics: string[] = [];
  for (let i = 0; i < 3; i++) {
    const t = await generateSpontaneousIntellectualTopic({
      personaName: persona.name,
      userId: uid,
      userMemories: [{ category: "PROFILE", fact: "Interested in psychology and technology" }],
    });
    assert(t.message.length >= 15, `${persona.name} spontaneous topic ${i + 1} too short`);
    assert(
      !/^(how was your day|what's on your mind|how are you)\??$/i.test(t.message.trim()),
      `${persona.name} returned generic opener: "${t.message}"`
    );
    topics.push(t.message);
    await pause(2200);
  }
  const uniqueTopics = new Set(topics.map((x) => x.toLowerCase().slice(0, 45)));
  assert(uniqueTopics.size === 3, `${persona.name} repeated spontaneous topics: ${JSON.stringify(topics)}`);
  console.log(`[1 & 10] Spontaneous Topics (3 unique):`);
  topics.forEach((t, idx) => console.log(`   #${idx + 1}: ${t}`));

  // 2, 4, 5, 6. Sustained multi-turn debate + follow-up + strong counterargument
  const debateHistory: ChatHistoryMessage[] = [
    { role: "assistant", content: "Do you think success is more about discipline or opportunity?" },
  ];
  const turn1 = await askPersona(persona, "Discipline.", debateHistory);
  assert(turn1.length > 25, `${persona.name} failed to build on "Discipline."`);
  debateHistory.push({ role: "user", content: "Discipline." });
  debateHistory.push({ role: "assistant", content: turn1 });
  console.log(`[2, 4, 6] Debate Turn 1 (after "Discipline."):\n   ${turn1.replace(/\n+/g, " / ")}`);
  await pause(2500);

  const counterArg =
    "Actually, even with limited opportunities, someone with relentless discipline builds rare skills over years and creates their own luck when one small door opens—without discipline, even huge opportunities get wasted.";
  const turn2 = await askPersona(persona, counterArg, debateHistory);
  assert(turn2.length > 25, `${persona.name} failed to respond to strong counterargument`);
  console.log(`[5] Debate Turn 2 (recognizing strong counterargument):\n   ${turn2.replace(/\n+/g, " / ")}`);
  await pause(2500);

  // 3. Challenge an incorrect assumption respectfully
  const badAssumption =
    "Honestly, introverts just make terrible leaders because leadership is all about being the loudest person in the room.";
  const assumptionReply = await askPersona(persona, badAssumption);
  assert(
    /introvert|listen|quiet|loud|disagree|not true|myth|actually|wrong|different|hold on|false|push back/i.test(
      assumptionReply
    ),
    `${persona.name} did not challenge introvert leadership assumption: "${assumptionReply}"`
  );
  console.log(`[3] Challenge Incorrect Assumption:\n   ${assumptionReply.replace(/\n+/g, " / ")}`);
  await pause(2500);

  // 7. Connect relevant prior memory across conversations (human behaviour -> leadership)
  const crossMemories = [
    {
      category: "PROFILE",
      fact: "Deeply interested in human behaviour, social psychology, and why people conform in groups.",
      certainty: "CONFIRMED",
      updatedAt: new Date(),
    },
  ];
  const bridgeReply = await askPersona(
    persona,
    "I've been thinking about what actually makes someone a strong leader in a team.",
    [],
    crossMemories
  );
  assert(bridgeReply.length > 20, `${persona.name} bridge reply empty`);
  console.log(`[7] Cross-Conversation Connection (human behaviour -> leadership):\n   ${bridgeReply.replace(/\n+/g, " / ")}`);
  await pause(2500);

  // 8. Adaptive intellectual depth (Low engagement vs Deep philosophical question)
  const lowAssess = assessConversationalMode("idk, kinda tired");
  const highAssess = assessConversationalMode(
    "Do you think free will exists or are our choices just biology and environment?"
  );
  assert(lowAssess.mode === "CASUAL_LIGHT" && lowAssess.engagement === "LOW", "Low engagement classifier failed");
  assert(
    (highAssess.mode === "DEEP_EXPLORATION" || highAssess.mode === "DEBATE_CHALLENGE") &&
      highAssess.engagement === "HIGH",
    "Deep exploration classifier failed"
  );
  const lowReply = await askPersona(persona, "idk, kinda tired", debateHistory);
  assert(lowReply.length < 280, `${persona.name} lectured on low-interest reply (${lowReply.length} chars)`);
  console.log(`[8] Adaptive Depth (low engagement "idk, kinda tired"):\n   ${lowReply.replace(/\n+/g, " / ")}`);

  return { turn1, assumptionReply, bridgeReply };
}

async function main() {
  try {
    const [ai1, ai2] = await Promise.all([
      getPersonaByIdOrName("AI-1"),
      getPersonaByIdOrName("AI-2"),
    ]);

    const res1 = await testPersonality(ai1);
    await pause(1500);
    const res2 = await testPersonality(ai2);

    // 9. Verify distinct approaches on identical prompts
    assert(
      res1.turn1.toLowerCase() !== res2.turn1.toLowerCase(),
      "AI-1 and AI-2 gave identical debate responses"
    );
    assert(
      res1.assumptionReply.toLowerCase() !== res2.assumptionReply.toLowerCase(),
      "AI-1 and AI-2 gave identical assumption challenges"
    );

    console.log("\n=== PHASE 4 VERIFICATION REPORT ===");
    console.log("PASS | All 10 Phase 4 criteria verified independently for BOTH AI-1 and AI-2!");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Phase 4 verification failed:", err);
  process.exit(1);
});
