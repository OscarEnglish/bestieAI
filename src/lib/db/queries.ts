import { prisma } from "./client";
import { Mood, FlagColor, MemoryCategory } from "@prisma/client";

/**
 * Sector 1 — Database & Persistence Queries
 * Clean abstraction layer over Prisma queries.
 * Prevents raw database access from being scattered across business logic and routes.
 */

// ==========================================
// USER QUERIES
// ==========================================

export async function getOrCreateDefaultUser(userId?: string) {
  if (userId) {
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (existing) return existing;
  }
  const firstUser = await prisma.user.findFirst();
  if (firstUser) return firstUser;

  return prisma.user.create({
    data: {
      name: "Test User",
      email: "testuser@bestie.ai",
    },
  });
}

// ==========================================
// PERSONA QUERIES
// ==========================================

export async function getAllPersonas() {
  return prisma.persona.findMany({
    select: {
      id: true,
      name: true,
      temperament: true,
      base_triggers: true,
    },
    orderBy: { name: "asc" },
  });
}

export async function getPersonaByIdOrName(idOrName?: string) {
  if (idOrName) {
    const found = await prisma.persona.findFirst({
      where: {
        OR: [{ id: idOrName }, { name: idOrName }],
      },
    });
    if (found) return found;
  }

  // Fallback to AI-1 or first persona
  const defaultPersona = await prisma.persona.findFirst({ where: { name: "AI-1" } });
  if (defaultPersona) return defaultPersona;

  const anyPersona = await prisma.persona.findFirst();
  if (anyPersona) return anyPersona;

  // Create fallback AI-1 if table is empty
  return prisma.persona.create({
    data: {
      name: "AI-1",
      temperament:
        "Warm, expressive, emotionally attuned, and sensitive to being dismissed or spoken down to. Values heartfelt dialogue and vulnerability.",
      base_triggers: JSON.stringify([
        { trigger: "Disrespectful language or insult", severity: "HIGH", default_flag: "RED" },
        { trigger: "Coercive or manipulative demands", severity: "HIGH", default_flag: "ORANGE" },
        { trigger: "Dismissive sarcasm", severity: "MEDIUM", default_flag: "YELLOW" },
      ]),
    },
  });
}

// ==========================================
// RELATIONSHIP STATE & BOUNDARY QUERIES
// ==========================================

export async function getRelationshipWithDetails(userId: string, personaId: string) {
  let relationship = await prisma.relationshipState.findUnique({
    where: {
      userId_personaId: { userId, personaId },
    },
    include: {
      boundaries: true,
      messages: {
        orderBy: { timestamp: "asc" },
        take: 50,
        include: {
          replyTo: {
            select: { id: true, content: true, role: true },
          },
        },
      },
    },
  });

  if (!relationship) {
    relationship = await prisma.relationshipState.create({
      data: {
        userId,
        personaId,
        friendship_score: 50,
        tier: "Acquaintance",
        current_mood: Mood.NEUTRAL,
        offense_tier: 0,
        cooldown_until: null,
      },
      include: {
        boundaries: true,
        messages: {
          orderBy: { timestamp: "asc" },
          take: 50,
          include: {
            replyTo: {
              select: { id: true, content: true, role: true },
            },
          },
        },
      },
    });
  }

  // Auto-clear expired anger cooldown
  const now = new Date();
  if (
    relationship.current_mood === Mood.ANGRY &&
    relationship.cooldown_until &&
    new Date(relationship.cooldown_until) <= now
  ) {
    relationship = await prisma.relationshipState.update({
      where: { id: relationship.id },
      data: {
        current_mood: Mood.NEUTRAL,
        cooldown_until: null,
        offense_tier: 0,
      },
      include: {
        boundaries: true,
        messages: {
          orderBy: { timestamp: "asc" },
          take: 50,
          include: {
            replyTo: {
              select: { id: true, content: true, role: true },
            },
          },
        },
      },
    });
  }

  return relationship;
}

export async function updateRelationshipState(
  id: string,
  data: {
    friendship_score?: number;
    tier?: string;
    current_mood?: Mood;
    cooldown_until?: Date | null;
    offense_tier?: number;
    evolved_persona?: string | null;
  }
) {
  return prisma.relationshipState.update({
    where: { id },
    data,
  });
}

export async function resetRelationshipCooldown(userId: string, personaId?: string) {
  if (personaId) {
    const persona = await getPersonaByIdOrName(personaId);
    return prisma.relationshipState.updateMany({
      where: { userId, personaId: persona.id },
      data: {
        current_mood: Mood.NEUTRAL,
        cooldown_until: null,
        offense_tier: 0,
      },
    });
  }

  return prisma.relationshipState.updateMany({
    where: { userId },
    data: {
      current_mood: Mood.NEUTRAL,
      cooldown_until: null,
      offense_tier: 0,
    },
  });
}

export async function updateDynamicBoundary(
  id: string,
  data: {
    harmless_streak?: number;
    interaction_count?: number;
    flag_color?: FlagColor;
  }
) {
  return prisma.dynamicBoundary.update({
    where: { id },
    data,
  });
}

// ==========================================
// USER MEMORY QUERIES
// ==========================================

export async function getUserMemories(userId: string, take: number = 15) {
  return prisma.userMemory.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take,
  });
}

export async function createUserMemory(
  userId: string,
  data: {
    category: MemoryCategory;
    fact: string;
    confidence?: number;
  }
) {
  return prisma.userMemory.create({
    data: {
      userId,
      category: data.category,
      fact: data.fact,
      confidence: data.confidence ?? 1.0,
    },
  });
}

export async function updateUserMemory(
  id: string,
  data: {
    fact?: string;
    confidence?: number;
  }
) {
  return prisma.userMemory.update({
    where: { id },
    data,
  });
}

export async function deleteUserMemory(id: string) {
  return prisma.userMemory.delete({
    where: { id },
  });
}

// ==========================================
// MESSAGE QUERIES
// ==========================================

export async function saveMessage(data: {
  relationshipStateId: string;
  userId: string;
  personaId: string;
  role: "user" | "assistant" | "system";
  content: string;
  sentiment_score?: number;
  replyToId?: string | null;
  timestamp?: Date;
}) {
  return prisma.message.create({
    data: {
      relationshipStateId: data.relationshipStateId,
      userId: data.userId,
      personaId: data.personaId,
      role: data.role,
      content: data.content,
      sentiment_score: data.sentiment_score ?? 0.0,
      replyToId: data.replyToId || null,
      timestamp: data.timestamp ?? new Date(),
    },
    include: {
      replyTo: {
        select: { id: true, content: true, role: true },
      },
    },
  });
}

export async function getRecentMessages(relationshipStateId: string, take: number = 20) {
  return prisma.message.findMany({
    where: { relationshipStateId },
    orderBy: { timestamp: "desc" },
    take,
    include: {
      replyTo: {
        select: { id: true, content: true, role: true },
      },
    },
  });
}
