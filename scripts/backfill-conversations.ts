import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("[Backfill] Starting safe conversation backfill...");

  // 1. Enable RLS + user-isolation policy on Conversation table (idempotent)
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Conversation" ENABLE ROW LEVEL SECURITY;`);
    await prisma.$executeRawUnsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_policies
          WHERE tablename = 'Conversation' AND policyname = 'Users manage own conversations'
        ) THEN
          CREATE POLICY "Users manage own conversations" ON "Conversation"
            FOR ALL
            USING (auth.uid()::text = "userId")
            WITH CHECK (auth.uid()::text = "userId");
        END IF;
      END $$;
    `);
    console.log("[Backfill] RLS policy verified on Conversation table.");
  } catch (err: any) {
    console.warn("[Backfill] Skipped RLS SQL (non-Supabase or already configured):", err?.message);
  }

  // 2. Find all RelationshipStates that have messages with conversationId = NULL
  const relationships = await prisma.relationshipState.findMany({
    where: {
      messages: { some: { conversationId: null } },
    },
    select: {
      id: true,
      userId: true,
      personaId: true,
    },
  });

  console.log(`[Backfill] Found ${relationships.length} relationship(s) with unlinked legacy messages.`);

  let conversationsCreated = 0;
  let messagesLinked = 0;

  for (const rel of relationships) {
    // Reuse an existing conversation if one already exists for this relationship, else create one
    let conv = await prisma.conversation.findFirst({
      where: { relationshipStateId: rel.id, userId: rel.userId },
      orderBy: { lastMessageAt: "desc" },
    });

    const firstUserMsg = await prisma.message.findFirst({
      where: { relationshipStateId: rel.id, conversationId: null, role: "user" },
      orderBy: { timestamp: "asc" },
      select: { content: true, timestamp: true },
    });
    const lastMsg = await prisma.message.findFirst({
      where: { relationshipStateId: rel.id, conversationId: null },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true },
    });

    if (!conv) {
      const derivedTitle = firstUserMsg?.content
        ? firstUserMsg.content.replace(/\s+/g, " ").trim().slice(0, 48)
        : "Previous Chat";
      conv = await prisma.conversation.create({
        data: {
          userId: rel.userId,
          personaId: rel.personaId,
          relationshipStateId: rel.id,
          title: derivedTitle || "Previous Chat",
          lastMessageAt: lastMsg?.timestamp || new Date(),
        },
      });
      conversationsCreated++;
    }

    const updated = await prisma.message.updateMany({
      where: { relationshipStateId: rel.id, conversationId: null },
      data: { conversationId: conv.id },
    });
    messagesLinked += updated.count;
  }

  console.log(
    `[Backfill] Complete: created ${conversationsCreated} conversation(s), linked ${messagesLinked} legacy message(s). Zero data deleted.`
  );
}

main()
  .catch((err) => {
    console.error("[Backfill] Error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
