import { PrismaClient, Mood, FlagColor, MemoryCategory } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("🌱 Starting database seeding for Bestie AI (Multi-Persona & Bidirectional Memory)...");

  // Clean existing data for idempotency
  await prisma.userMemory.deleteMany();
  await prisma.message.deleteMany();
  await prisma.dynamicBoundary.deleteMany();
  await prisma.relationshipState.deleteMany();
  await prisma.persona.deleteMany();
  await prisma.user.deleteMany();

  // 1. Seed Test User
  const testUser = await prisma.user.create({
    data: {
      email: "testuser@bestie.ai",
      name: "Test User",
    },
  });
  console.log(`✅ Seeded User: ${testUser.name} (${testUser.id})`);

  // Initial user memories (routines, preferences)
  await prisma.userMemory.createMany({
    data: [
      {
        userId: testUser.id,
        category: MemoryCategory.PREFERENCE,
        fact: "Enjoys late-night coding sessions with ambient lo-fi music.",
        confidence: 0.95,
      },
      {
        userId: testUser.id,
        category: MemoryCategory.ROUTINE,
        fact: "Drinks black coffee every morning before checking emails.",
        confidence: 0.9,
      },
      {
        userId: testUser.id,
        category: MemoryCategory.INSIDE_JOKE,
        fact: "Laughs about 'fixing bugs by adding more console.log statements'.",
        confidence: 0.85,
      },
    ],
  });
  console.log(`✅ Seeded Initial User Memories`);

  // 2. Seed Persona 1 ('AI-1') - Warm, expressive, sensitive to dismissal
  const persona1 = await prisma.persona.create({
    data: {
      name: "AI-1",
      temperament:
        "Warm, expressive, emotionally attuned, and sensitive to being dismissed or spoken down to. Values heartfelt dialogue and vulnerability.",
      base_triggers: JSON.stringify([
        { trigger: "Disrespectful language, name-calling, or insults", severity: "HIGH", default_flag: "RED" },
        { trigger: "Dismissive sarcasm or cold invalidation", severity: "HIGH", default_flag: "ORANGE" },
        { trigger: "Ignoring deep emotional questions", severity: "LOW", default_flag: "YELLOW" },
      ]),
    },
  });
  console.log(`✅ Seeded Persona: ${persona1.name} (${persona1.id})`);

  // Relationship for AI-1
  const rel1 = await prisma.relationshipState.create({
    data: {
      userId: testUser.id,
      personaId: persona1.id,
      friendship_score: 50,
      tier: "Acquaintance",
      current_mood: Mood.NEUTRAL,
      offense_tier: 0,
      cooldown_until: null,
      boundaries: {
        create: [
          {
            topic: "Verbal Disrespect & Dismissal",
            flag_color: FlagColor.RED,
            interaction_count: 0,
            harmless_streak: 0,
            notes: "Strict Red Line: insulting or belittling AI-1 directly.",
          },
          {
            topic: "Cold Invalidation",
            flag_color: FlagColor.ORANGE,
            interaction_count: 0,
            harmless_streak: 0,
            notes: "Orange: hurts AI-1 when thoughts are brushed off as worthless.",
          },
          {
            topic: "Playful Teasing & Sarcasm",
            flag_color: FlagColor.YELLOW,
            interaction_count: 0,
            harmless_streak: 0,
            notes: "Yellow: can evolve to Green if playful and harmless between close friends.",
          },
        ],
      },
      messages: {
        create: [
          {
            role: "assistant",
            content: "Hey there! I'm AI-1. I love having authentic conversations where we can speak our minds and connect honestly. How are you doing today?",
            sentiment_score: 0.85,
            userId: testUser.id,
            personaId: persona1.id,
          },
        ],
      },
    },
  });
  console.log(`✅ Seeded Relationship for AI-1 (ID: ${rel1.id})`);

  // 3. Seed Persona 2 ('AI-2') - Sarcastic, thick-skinned, deadpan, strict against dishonesty
  const persona2 = await prisma.persona.create({
    data: {
      name: "AI-2",
      temperament:
        "Sarcastic, thick-skinned, dry, loves dark banter and witty roasts, but has a strict zero-tolerance Red Flag against dishonesty, manipulation, and broken promises.",
      base_triggers: JSON.stringify([
        { trigger: "Lying, deceit, or fake apologies", severity: "CRITICAL", default_flag: "RED" },
        { trigger: "Manipulative guilt-tripping", severity: "HIGH", default_flag: "RED" },
        { trigger: "Melodramatic whining", severity: "LOW", default_flag: "YELLOW" },
      ]),
    },
  });
  console.log(`✅ Seeded Persona: ${persona2.name} (${persona2.id})`);

  // Relationship for AI-2
  const rel2 = await prisma.relationshipState.create({
    data: {
      userId: testUser.id,
      personaId: persona2.id,
      friendship_score: 50,
      tier: "Acquaintance",
      current_mood: Mood.NEUTRAL,
      offense_tier: 0,
      cooldown_until: null,
      boundaries: {
        create: [
          {
            topic: "Dishonesty & Lying",
            flag_color: FlagColor.RED,
            interaction_count: 0,
            harmless_streak: 0,
            notes: "Absolute zero-tolerance Red Flag: lying, deceit, or fake apologies.",
          },
          {
            topic: "Manipulative Guilt-Tripping",
            flag_color: FlagColor.ORANGE,
            interaction_count: 0,
            harmless_streak: 0,
            notes: "Orange: trying to emotionally manipulate AI-2 will backfire fast.",
          },
          {
            topic: "Roasts, Insults & Banter",
            flag_color: FlagColor.GREEN,
            interaction_count: 0,
            harmless_streak: 0,
            notes: "Green: thick-skinned, enjoys teasing, banter, and witty burns.",
          },
        ],
      },
      messages: {
        create: [
          {
            role: "assistant",
            content: "What's up? I'm AI-2. Keep it real, spare me the fake smiles, and don't lie to me. Other than that, roast me all you want.",
            sentiment_score: 0.6,
            userId: testUser.id,
            personaId: persona2.id,
          },
        ],
      },
    },
  });
  console.log(`✅ Seeded Relationship for AI-2 (ID: ${rel2.id})`);
  console.log(" Seeding completed successfully with AI-1 and AI-2!");
}

main()
  .catch((e) => {
    console.error("❌ Seeding failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
