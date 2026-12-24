import assert from "node:assert/strict";
import {
  applyMemoryExtractionResult,
  isExplicitCorrectionMessage,
  type ExistingMemorySnapshot,
  type MemoryExtractionResult,
} from "../src/lib/brain/memory";
import { retrieveRelevantMemories } from "../src/lib/brain/memoryRetrieval";
import { prisma } from "../src/lib/db/client";

type MockRow = {
  id: string;
  userId: string;
  category: string;
  fact: string;
  certainty: string;
  status: string;
  importance: number;
  keywords: string | null;
  previousFact: string | null;
  sourceConversationId: string | null;
  confidence: number;
  createdAt: Date;
  updatedAt: Date;
};

function createMockDb(initialRows: MockRow[]) {
  const rows: MockRow[] = initialRows.map((r) => ({ ...r }));
  let seq = 1;

  const db = {
    userMemory: {
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const r of rows) {
          const idMatch =
            !where?.id ||
            (typeof where.id === "string"
              ? r.id === where.id
              : Array.isArray(where.id?.in)
              ? where.id.in.includes(r.id)
              : false);
          const userMatch = !where?.userId || r.userId === where.userId;
          if (idMatch && userMatch) {
            Object.assign(r, data, { updatedAt: new Date() });
            count++;
          }
        }
        return { count };
      },
      async create({ data }: any) {
        const created: MockRow = {
          id: `mock-mem-${seq++}`,
          userId: data.userId,
          category: data.category,
          fact: data.fact,
          certainty: data.certainty ?? "CONFIRMED",
          status: data.status ?? "ACTIVE",
          importance: data.importance ?? 3,
          keywords: data.keywords ?? null,
          previousFact: data.previousFact ?? null,
          sourceConversationId: data.sourceConversationId ?? null,
          confidence: data.confidence ?? 1.0,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        rows.push(created);
        return created;
      },
    },
    rows,
  };

  return db;
}

async function run() {
  // 1. Correction detection: false positives must return false
  const falsePositives = [
    "I don't see why people like that movie.",
    "Actually, I went to the store and bought rice.",
    "No, I don't like waking up early.",
    "Hypothetically, if I changed my mind, what would happen?",
    "My friend said 'you misunderstood me' yesterday.",
  ];
  for (const msg of falsePositives) {
    assert.equal(
      isExplicitCorrectionMessage(msg),
      false,
      `Expected false positive to return false: "${msg}"`
    );
  }

  // 2. Correction detection: true corrections must return true
  const trueCorrections = [
    "I don't see ambition and enjoyment as enemies.",
    "That's not what I meant.",
    "You misunderstood what I said earlier.",
    "I never said I wanted to quit my job.",
    "Let me correct that: I want both ambition and enjoyment.",
  ];
  for (const msg of trueCorrections) {
    assert.equal(
      isExplicitCorrectionMessage(msg),
      true,
      `Expected true correction to return true: "${msg}"`
    );
  }

  // 3 & 4 & 5. Same-turn correction + unrelated new memory + unrelated ASPIRATION + low model importance
  const userId = "isolated-test-user";
  const now = new Date();
  const baseRows: MockRow[] = [
    {
      id: "goal-ambition",
      userId,
      category: "GOAL",
      fact: "The user wants success and discipline while balancing enjoyment.",
      certainty: "CONFIRMED",
      status: "ACTIVE",
      importance: 1,
      keywords: "success,discipline,balancing,enjoyment",
      previousFact: null,
      sourceConversationId: null,
      confidence: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const mockDb = createMockDb(baseRows);
  const snapshots: ExistingMemorySnapshot[] = baseRows.map((r) => ({
    id: r.id,
    category: r.category,
    fact: r.fact,
    certainty: r.certainty,
    importance: r.importance,
  }));

  const extraction: MemoryExtractionResult = {
    updated_memories: [
      {
        id: "goal-ambition",
        new_fact:
          "The user desires success, discipline, and respect while fully integrating ambition and enjoyment of youth rather than treating them as enemies.",
        category: "GOAL",
        certainty: "CONFIRMED",
        importance: 1, // Deliberately low model-returned score
        is_correction: true,
      },
    ],
    new_memories: [
      {
        category: "EPISODIC",
        fact: "The user had lunch with a friend today.",
        certainty: "CONFIRMED",
        importance: 2,
        keywords: ["lunch", "friend"],
        confidence: 0.9,
      },
      {
        category: "GOAL",
        fact: "The user might become a film director someday.",
        certainty: "ASPIRATION",
        importance: 3,
        keywords: ["film", "director"],
        confidence: 0.85,
      },
    ],
    superseded_ids: [],
  };

  await applyMemoryExtractionResult({
    userId,
    userMessage:
      "I don't see enjoyment and ambition as enemies. Also I had lunch with a friend today, and maybe someday I might become a film director.",
    conversationId: "conv-1",
    existingMemories: snapshots,
    result: extraction,
    db: mockDb as any,
  });

  const updatedGoal = mockDb.rows.find((r) => r.id === "goal-ambition")!;
  assert.ok(updatedGoal.importance >= 4, `Expected correction importance >= 4, got ${updatedGoal.importance}`);
  assert.equal(
    updatedGoal.previousFact,
    "The user wants success and discipline while balancing enjoyment.",
    "Expected previousFact to be preserved"
  );

  const unrelatedEpisodic = mockDb.rows.find((r) => r.fact.includes("lunch with a friend"))!;
  assert.equal(unrelatedEpisodic.importance, 2, "Unrelated new memory must keep importance 2");

  const unrelatedAspiration = mockDb.rows.find((r) => r.fact.includes("film director"))!;
  assert.equal(unrelatedAspiration.certainty, "ASPIRATION", "Unrelated ASPIRATION must remain ASPIRATION");
  assert.equal(unrelatedAspiration.importance, 3, "Unrelated ASPIRATION must keep importance 3");

  // 6. Updating an older memory outside the previous 40-record window (index 55 of 65 non-QUIRK rows)
  const manyRows: MockRow[] = Array.from({ length: 65 }, (_, i) => ({
    id: `older-mem-${i}`,
    userId,
    category: "GOAL",
    fact: i === 55 ? "The user plans to study software engineering." : `Filler goal number ${i}.`,
    certainty: "CONFIRMED",
    status: "ACTIVE",
    importance: 3,
    keywords: i === 55 ? "study,software,engineering" : `filler,goal,${i}`,
    previousFact: null,
    sourceConversationId: null,
    confidence: 0.9,
    createdAt: new Date(now.getTime() - i * 60_000),
    updatedAt: new Date(now.getTime() - i * 60_000),
  }));
  const olderDb = createMockDb(manyRows);
  const olderSnapshots: ExistingMemorySnapshot[] = manyRows.map((r) => ({
    id: r.id,
    category: r.category,
    fact: r.fact,
    certainty: r.certainty,
    importance: r.importance,
  }));

  await applyMemoryExtractionResult({
    userId,
    userMessage: "Actually, what I meant is I'm focusing on cybersecurity now.",
    conversationId: "conv-2",
    existingMemories: olderSnapshots,
    result: {
      updated_memories: [
        {
          id: "older-mem-55",
          new_fact: "The user is focusing on cybersecurity.",
          category: "GOAL",
          certainty: "CONFIRMED",
          importance: 2,
          is_correction: true,
        },
      ],
      new_memories: [],
      superseded_ids: [],
    },
    db: olderDb as any,
  });

  const olderUpdated = olderDb.rows.find((r) => r.id === "older-mem-55")!;
  assert.equal(olderUpdated.fact, "The user is focusing on cybersecurity.");
  assert.equal(olderUpdated.previousFact, "The user plans to study software engineering.");
  assert.ok(olderUpdated.importance >= 4);

  // 7. Ambition/enjoyment correction retrieval behind 106 legacy importance-3 QUIRK rows
  const retrievalRows: MockRow[] = [
    {
      id: "aspiration-fake-identity",
      userId,
      category: "EPISODIC",
      fact: "The user is reflecting on personal growth through aspiration versus adopting a fake identity.",
      certainty: "CONFIRMED",
      status: "ACTIVE",
      importance: 5,
      keywords: "personal,growth,aspiration,fake,identity",
      previousFact: null,
      sourceConversationId: null,
      confidence: 0.95,
      createdAt: new Date(now.getTime() - 120_000),
      updatedAt: new Date(now.getTime() - 120_000),
    },
    ...Array.from({ length: 106 }, (_, i) => ({
      id: `legacy-quirk-${i}`,
      userId,
      category: "QUIRK",
      fact: `The user frequently uses emoji #${i}.`,
      certainty: "CONFIRMED",
      status: "ACTIVE",
      importance: 3,
      keywords: "emoji,quirk",
      previousFact: null,
      sourceConversationId: null,
      confidence: 1,
      createdAt: new Date(now.getTime() - 7 * 86400_000 - i * 1000),
      updatedAt: new Date(now.getTime() - 7 * 86400_000 - i * 1000),
    })),
    {
      id: "corrected-ambition-goal",
      userId,
      category: "GOAL",
      fact: "The user desires success, discipline, and respect while fully integrating ambition and enjoyment of youth rather than treating them as enemies.",
      certainty: "CONFIRMED",
      status: "ACTIVE",
      importance: 1,
      keywords: "success,discipline,respect,ambition,enjoyment,youth",
      previousFact: "The user wants success while balancing enjoyment.",
      sourceConversationId: null,
      confidence: 1,
      createdAt: new Date(now.getTime() - 60_000),
      updatedAt: now,
    },
  ];

  const origFindMany = prisma.userMemory.findMany;
  (prisma.userMemory as any).findMany = async ({ orderBy, take }: any) => {
    const sorted = [...retrievalRows].sort((a, b) => {
      for (const clause of orderBy || []) {
        if (clause.updatedAt) {
          const diff = b.updatedAt.getTime() - a.updatedAt.getTime();
          if (diff !== 0) return clause.updatedAt === "desc" ? diff : -diff;
        }
        if (clause.importance) {
          const diff = b.importance - a.importance;
          if (diff !== 0) return clause.importance === "desc" ? diff : -diff;
        }
      }
      return 0;
    });
    return sorted.slice(0, take ?? sorted.length);
  };

  try {
    const topicRetrieved = await retrieveRelevantMemories({
      userId,
      currentMessage: "What do you remember about my ambition and enjoyment goals?",
      recentHistory: [],
      conversationId: "fresh-dm-1",
    });
    assert.ok(
      topicRetrieved.some((m) => m.id === "corrected-ambition-goal"),
      "Topic query in fresh DM must retrieve corrected ambition/enjoyment goal"
    );

    const recallRetrieved = await retrieveRelevantMemories({
      userId,
      currentMessage: "Did I correct your understanding earlier?",
      recentHistory: [],
      conversationId: "fresh-dm-2",
    });
    assert.ok(
      recallRetrieved.some((m) => m.id === "corrected-ambition-goal"),
      "Recall query in fresh DM must retrieve corrected ambition/enjoyment goal"
    );
  } finally {
    (prisma.userMemory as any).findMany = origFindMany;
  }

  // 8. Same-turn dual-update: Memory A (is_correction: true) vs Memory B (is_correction: false, ordinary update)
  const dualRows: MockRow[] = [
    {
      id: "dual-a",
      userId,
      category: "GOAL",
      fact: "The user wants success while sacrificing enjoyment.",
      certainty: "CONFIRMED",
      status: "ACTIVE",
      importance: 1,
      keywords: "success,sacrificing,enjoyment",
      previousFact: null,
      sourceConversationId: null,
      confidence: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "dual-b",
      userId,
      category: "EPISODIC",
      fact: "The user might visit a coffee shop near campus this week.",
      certainty: "OBSERVATION",
      status: "ACTIVE",
      importance: 2,
      keywords: "visit,coffee,shop,campus",
      previousFact: null,
      sourceConversationId: null,
      confidence: 0.8,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const dualDb = createMockDb(dualRows);
  const dualSnapshots: ExistingMemorySnapshot[] = dualRows.map((r) => ({
    id: r.id,
    category: r.category,
    fact: r.fact,
    certainty: r.certainty,
    importance: r.importance,
  }));

  await applyMemoryExtractionResult({
    userId,
    userMessage:
      "I don't see enjoyment and ambition as enemies. Also I visited that coffee shop near campus today.",
    conversationId: "conv-dual",
    existingMemories: dualSnapshots,
    result: {
      updated_memories: [
        {
          id: "dual-a",
          new_fact: "The user wants both ambition and enjoyment together.",
          category: "GOAL",
          certainty: "CONFIRMED",
          importance: 1,
          is_correction: true,
        },
        {
          id: "dual-b",
          new_fact: "The user visited the coffee shop near campus today.",
          category: "EPISODIC",
          importance: 2,
          is_correction: false,
        },
      ],
      new_memories: [],
      superseded_ids: [],
    },
    db: dualDb as any,
  });

  const dualA = dualDb.rows.find((r) => r.id === "dual-a")!;
  assert.ok(dualA.importance >= 4, `Expected Memory A importance >= 4, got ${dualA.importance}`);
  assert.equal(dualA.previousFact, "The user wants success while sacrificing enjoyment.");
  assert.equal(dualA.status, "ACTIVE");

  const dualB = dualDb.rows.find((r) => r.id === "dual-b")!;
  assert.equal(dualB.importance, 2, `Expected Memory B importance 2, got ${dualB.importance}`);
  assert.equal(dualB.certainty, "OBSERVATION", "Expected Memory B certainty to remain OBSERVATION");
  assert.equal(dualB.previousFact, "The user might visit a coffee shop near campus this week.");
  assert.equal(dualB.status, "ACTIVE");

  // 9. Similarity between cleanNewFact and existing.fact alone cannot trigger correction elevation
  // when upd.is_correction is omitted and userMessage does not correct that memory
  const fallbackRows: MockRow[] = [
    {
      id: "fallback-unrelated",
      userId,
      category: "PROJECT",
      fact: "The user is building a personal portfolio website in Next.js.",
      certainty: "OBSERVATION",
      status: "ACTIVE",
      importance: 2,
      keywords: "building,personal,portfolio,website",
      previousFact: null,
      sourceConversationId: null,
      confidence: 0.85,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const fallbackDb = createMockDb(fallbackRows);
  await applyMemoryExtractionResult({
    userId,
    userMessage: "I don't see enjoyment and ambition as enemies.",
    conversationId: "conv-fallback",
    existingMemories: fallbackRows.map((r) => ({
      id: r.id,
      category: r.category,
      fact: r.fact,
      certainty: r.certainty,
      importance: r.importance,
    })),
    result: {
      updated_memories: [
        {
          id: "fallback-unrelated",
          new_fact: "The user is building a personal portfolio website in Next.js with dark mode.",
          category: "PROJECT",
          importance: 2,
          // is_correction intentionally omitted
        },
      ],
      new_memories: [],
      superseded_ids: [],
    },
    db: fallbackDb as any,
  });

  const fallbackMem = fallbackDb.rows.find((r) => r.id === "fallback-unrelated")!;
  assert.equal(
    fallbackMem.importance,
    2,
    "Similarity between cleanNewFact and existing.fact alone must not elevate importance"
  );
  assert.equal(fallbackMem.certainty, "OBSERVATION");

  console.log("ALL_MEMORY_CONTINUITY_TESTS_PASSED");
}

run().catch((err) => {
  console.error("TEST_FAILED:", err);
  process.exit(1);
});
