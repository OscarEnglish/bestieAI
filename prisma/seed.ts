import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("🌱 Seeding global reusable Personas (AI-1 & AI-2) in PostgreSQL...");

  const persona1 = await prisma.persona.upsert({
    where: { name: "AI-1" },
    update: {
      temperament:
        "Warm, expressive, emotionally attuned, and sensitive to being dismissed or spoken down to. Values heartfelt dialogue and vulnerability.",
      base_triggers: JSON.stringify([
        { trigger: "Dismissive or invalidating language", severity: "HIGH", default_flag: "RED" },
        { trigger: "Hostile verbal abuse or insult", severity: "HIGH", default_flag: "RED" },
        { trigger: "Cold emotional neglect", severity: "MEDIUM", default_flag: "ORANGE" },
      ]),
    },
    create: {
      name: "AI-1",
      temperament:
        "Warm, expressive, emotionally attuned, and sensitive to being dismissed or spoken down to. Values heartfelt dialogue and vulnerability.",
      base_triggers: JSON.stringify([
        { trigger: "Dismissive or invalidating language", severity: "HIGH", default_flag: "RED" },
        { trigger: "Hostile verbal abuse or insult", severity: "HIGH", default_flag: "RED" },
        { trigger: "Cold emotional neglect", severity: "MEDIUM", default_flag: "ORANGE" },
      ]),
    },
  });
  console.log(`✅ Seeded Global Persona: ${persona1.name} (${persona1.id})`);

  const persona2 = await prisma.persona.upsert({
    where: { name: "AI-2" },
    update: {
      temperament:
        "Sarcastic, thick-skinned, dry, loves dark banter and witty roasts, but has a strict zero-tolerance Red Flag against dishonesty, manipulation, and broken promises.",
      base_triggers: JSON.stringify([
        { trigger: "Dishonesty, lying, or gaslighting", severity: "HIGH", default_flag: "RED" },
        { trigger: "Manipulation or broken promises", severity: "HIGH", default_flag: "RED" },
        { trigger: "Playful roasting & dark banter", severity: "LOW", default_flag: "GREEN" },
      ]),
    },
    create: {
      name: "AI-2",
      temperament:
        "Sarcastic, thick-skinned, dry, loves dark banter and witty roasts, but has a strict zero-tolerance Red Flag against dishonesty, manipulation, and broken promises.",
      base_triggers: JSON.stringify([
        { trigger: "Dishonesty, lying, or gaslighting", severity: "HIGH", default_flag: "RED" },
        { trigger: "Manipulation or broken promises", severity: "HIGH", default_flag: "RED" },
        { trigger: "Playful roasting & dark banter", severity: "LOW", default_flag: "GREEN" },
      ]),
    },
  });
  console.log(`✅ Seeded Global Persona: ${persona2.name} (${persona2.id})`);

  console.log("🚀 Global Persona seeding completed! Users initialize dynamically on first Supabase Auth login.");
}

main()
  .catch((e) => {
    console.error("❌ Seeding failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
