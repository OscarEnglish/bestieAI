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

export async function getOrCreateDefaultUser(
  userId?: string,
  email?: string | null,
  username?: string | null
) {
  if (userId) {
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (existing) {
      if (username && !existing.username) {
        return prisma.user.update({
          where: { id: userId },
          data: {
            username: username.trim(),
            name: existing.name || username.trim(),
          },
        });
      }
      return existing;
    }
    return ensureUserInitialized(userId, email, username);
  }
  const firstUser = await prisma.user.findFirst();
  if (firstUser) return firstUser;

  return ensureUserInitialized("default-fallback-user", "testuser@bestie.ai", "friend");
}

/**
 * Sector 1 — Multi-User Initializer (Supabase Auth UUID -> User, RelationshipState & Boundaries)
 * Automatically creates a User record, default RelationshipState (Stranger, score 10),
 * and initial DynamicBoundary records for both AI-1 and AI-2 on first login.
 */
export async function ensureUserInitialized(
  userId: string,
  email?: string | null,
  username?: string | null
) {
  const normalizedEmail = email?.trim() || `${userId}@bestie.ai`;
  const cleanUsername = username?.trim() || null;
  const displayName =
    cleanUsername ||
    (normalizedEmail.includes("@") ? normalizedEmail.split("@")[0] : "Friend");

  // 1. Resolve or create User safely without colliding on stale email/username rows
  let user = await prisma.user.findUnique({ where: { id: userId } });

  let safeUsername = cleanUsername;
  if (safeUsername) {
    const takenByOther = await prisma.user.findFirst({
      where: {
        username: { equals: safeUsername, mode: "insensitive" },
        NOT: { id: userId },
      },
      select: { id: true },
    });
    if (takenByOther) {
      safeUsername = null;
    }
  }

  if (user) {
    const emailConflict = email
      ? await prisma.user.findFirst({
          where: {
            email: { equals: normalizedEmail, mode: "insensitive" },
            NOT: { id: userId },
          },
          select: { id: true },
        })
      : null;

    if ((email && !emailConflict && user.email !== normalizedEmail) || (safeUsername && !user.username)) {
      user = await prisma.user.update({
        where: { id: userId },
        data: {
          ...(email && !emailConflict ? { email: normalizedEmail } : {}),
          ...(safeUsername && !user.username ? { username: safeUsername, name: safeUsername } : {}),
        },
      });
    }
  } else {
    // If an older/recreated auth row holds this email, archive its email so the active Supabase UUID can claim it
    const existingByEmail = await prisma.user.findFirst({
      where: { email: { equals: normalizedEmail, mode: "insensitive" } },
      select: { id: true, email: true },
    });
    if (existingByEmail) {
      await prisma.user.update({
        where: { id: existingByEmail.id },
        data: {
          email: `archived+${existingByEmail.id}@bestie.ai`,
          username: null,
        },
      });
    }

    user = await prisma.user.create({
      data: {
        id: userId,
        email: normalizedEmail,
        username: safeUsername,
        name: displayName,
      },
    });
  }

  // 2. Ensure AI-1 and AI-2 personas exist
  const persona1 = await getPersonaByIdOrName("AI-1");
  let persona2 = await prisma.persona.findFirst({ where: { name: "AI-2" } });
  if (!persona2) {
    persona2 = await prisma.persona.create({
      data: {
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
  }

  // 3. Ensure RelationshipState (Stranger, score 10) + initial DynamicBoundary records for AI-1
  const existingRel1 = await prisma.relationshipState.findUnique({
    where: { userId_personaId: { userId: user.id, personaId: persona1.id } },
  });
  if (!existingRel1) {
    await prisma.relationshipState.create({
      data: {
        userId: user.id,
        personaId: persona1.id,
        friendship_score: 10,
        tier: "Stranger",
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
              notes: "Strict boundary against direct personal insults and harsh disrespect.",
            },
            {
              topic: "Cold Invalidation",
              flag_color: FlagColor.ORANGE,
              interaction_count: 0,
              harmless_streak: 0,
              notes: "Sensitive to being dismissed with 'whatever' or ignored during heartfelt moments.",
            },
            {
              topic: "Playful Teasing & Sarcasm",
              flag_color: FlagColor.YELLOW,
              interaction_count: 0,
              harmless_streak: 0,
              notes: "Light teasing can soften over time as trust grows.",
            },
          ],
        },
      },
    });
  }

  // 4. Ensure RelationshipState (Stranger, score 10) + initial DynamicBoundary records for AI-2
  const existingRel2 = await prisma.relationshipState.findUnique({
    where: { userId_personaId: { userId: user.id, personaId: persona2.id } },
  });
  if (!existingRel2) {
    await prisma.relationshipState.create({
      data: {
        userId: user.id,
        personaId: persona2.id,
        friendship_score: 10,
        tier: "Stranger",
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
              notes: "Strict Red Flag: AI-2 does not tolerate lies or manipulation.",
            },
            {
              topic: "Manipulative Guilt-Tripping",
              flag_color: FlagColor.ORANGE,
              interaction_count: 0,
              harmless_streak: 0,
              notes: "Will call out emotional manipulation immediately.",
            },
            {
              topic: "Roasts, Insults & Banter",
              flag_color: FlagColor.GREEN,
              interaction_count: 0,
              harmless_streak: 0,
              notes: "Loves dark humor, roasts, and witty banter.",
            },
          ],
        },
      },
    });
  }

  return user;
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
        orderBy: { timestamp: "desc" },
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
          orderBy: { timestamp: "desc" },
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
          orderBy: { timestamp: "desc" },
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

  // Reverse latest 50 messages into chronological order
  if (relationship.messages && relationship.messages.length > 0) {
    relationship.messages = relationship.messages.slice().reverse();
  }

  return relationship;
}

const personaCache = new Map<
  string,
  {
    expiresAt: number;
    persona: Awaited<ReturnType<typeof getPersonaByIdOrName>>;
    worldContexts: Awaited<ReturnType<typeof getLatestWorldContexts>>;
    collectiveUpgrades: Awaited<ReturnType<typeof getActiveCollectiveUpgrades>>;
  }
>();

export async function warmPersonaCache(personaIdOrName?: string) {
  const cacheKey = personaIdOrName || "AI-1";
  const nowMs = Date.now();
  const existing = personaCache.get(cacheKey);
  if (existing && existing.expiresAt >= nowMs) return existing;

  const persona = await getPersonaByIdOrName(personaIdOrName);
  const [worldContexts, collectiveUpgrades] = await Promise.all([
    prisma.worldContext.findMany({
      where: { personaId: persona.id },
      orderBy: { createdAt: "desc" },
      take: 2,
    }),
    prisma.collectiveUpgrade.findMany({
      where: {
        active: true,
        OR: [{ personaName: "ALL" }, { personaName: persona.name }],
      },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      take: 4,
    }),
  ]);

  const entry = {
    expiresAt: nowMs + 60_000,
    persona,
    worldContexts,
    collectiveUpgrades,
  };
  personaCache.set(cacheKey, entry);
  personaCache.set(persona.id, entry);
  personaCache.set(persona.name, entry);
  return entry;
}

/**
 * Fast 1-roundtrip context loader for chat turns.
 * Scoped strictly to the authenticated user and target conversationId.
 */
export async function getFastTurnContext(
  userId: string,
  personaIdOrName?: string,
  email?: string | null,
  username?: string | null,
  conversationId?: string | null
) {
  const cacheKey = personaIdOrName || "AI-1";
  const nowMs = Date.now();
  const cachedHit = personaCache.get(cacheKey);
  const isCacheValid = Boolean(cachedHit && cachedHit.expiresAt >= nowMs);

  // If cache is cold, run persona warm-up and user lookup in PARALLEL to avoid sequential cold-start penalty
  const [cached, userWithDetails] = await Promise.all([
    isCacheValid ? Promise.resolve(cachedHit!) : warmPersonaCache(personaIdOrName),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        username: true,
        name: true,
        styleSummary: true,
        memories: {
          where: {
            status: "ACTIVE",
            OR: [{ keywords: null }, { keywords: { not: NO_QUESTION_CONSTRAINT_KEYWORD } }],
          },
          orderBy: { updatedAt: "desc" },
          take: 15,
        },
        relationshipStates: {
          include: {
            boundaries: true,
          },
        },
      },
    }),
  ]);

  let resolvedUser: {
    id: string;
    email: string;
    username: string | null;
    name: string | null;
    styleSummary: string | null;
  };
  type FastRelationshipBase = Omit<
    Awaited<ReturnType<typeof getRelationshipWithDetails>>,
    "messages"
  >;
  let rel: FastRelationshipBase;
  let userMemories: Awaited<ReturnType<typeof getUserMemories>> = [];

  if (!userWithDetails) {
    const initUser = await ensureUserInitialized(userId, email, username);
    resolvedUser = {
      id: initUser.id,
      email: initUser.email,
      username: initUser.username,
      name: initUser.name,
      styleSummary: initUser.styleSummary,
    };
    rel = await getRelationshipWithDetails(initUser.id, cached.persona.id);
    userMemories = [];
  } else {
    resolvedUser = {
      id: userWithDetails.id,
      email: userWithDetails.email,
      username: userWithDetails.username,
      name: userWithDetails.name,
      styleSummary: userWithDetails.styleSummary,
    };
    rel =
      userWithDetails.relationshipStates.find((r) => r.personaId === cached.persona.id) ??
      (await getRelationshipWithDetails(userWithDetails.id, cached.persona.id));
    userMemories = userWithDetails.memories;
  }

  const conversation = await getOrCreateActiveConversation({
    userId: resolvedUser.id,
    personaId: cached.persona.id,
    relationshipStateId: rel.id,
    conversationId,
  });

  // Load latest 24 messages strictly for THIS conversation in chronological order (reversed ONCE)
  const latestConvMessages = await prisma.message.findMany({
    where: { conversationId: conversation.id, userId: resolvedUser.id },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: 24,
    select: { id: true, role: true, content: true, timestamp: true },
  });

  return {
    user: resolvedUser,
    persona: cached.persona,
    relationship: {
      ...rel,
      messages: latestConvMessages.slice().reverse(),
    },
    conversation,
    userMemories,
    worldContexts: cached.worldContexts,
    collectiveUpgrades: cached.collectiveUpgrades,
  };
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
    daily_xp_gain?: number;
    daily_xp_date?: string | null;
    last_user_message_at?: Date | null;
    last_decay_applied_at?: Date | null;
    last_push_sent_at?: Date | null;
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

export const NO_QUESTION_CONSTRAINT_KEYWORD = "__no_questions_constraint__";

export async function getUserMemories(userId: string, take: number = 30) {
  return prisma.userMemory.findMany({
    where: {
      userId,
      status: "ACTIVE",
      OR: [{ keywords: null }, { keywords: { not: NO_QUESTION_CONSTRAINT_KEYWORD } }],
    },
    orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
    take,
  });
}

export async function getConversationNoQuestionConstraint(
  userId: string,
  conversationId: string
): Promise<boolean> {
  const row = await prisma.userMemory.findFirst({
    where: {
      userId,
      category: MemoryCategory.CONTEXTUAL,
      status: "ACTIVE",
      sourceConversationId: conversationId,
      keywords: NO_QUESTION_CONSTRAINT_KEYWORD,
    },
    select: { id: true },
  });
  return Boolean(row);
}

export async function setConversationNoQuestionConstraint(
  userId: string,
  conversationId: string,
  active: boolean
): Promise<void> {
  if (active) {
    const existing = await prisma.userMemory.findFirst({
      where: {
        userId,
        category: MemoryCategory.CONTEXTUAL,
        status: "ACTIVE",
        sourceConversationId: conversationId,
        keywords: NO_QUESTION_CONSTRAINT_KEYWORD,
      },
      select: { id: true },
    });
    if (!existing) {
      await prisma.userMemory.create({
        data: {
          userId,
          category: MemoryCategory.CONTEXTUAL,
          fact: "User requested no questions in this conversation.",
          certainty: "CONFIRMED",
          status: "ACTIVE",
          importance: 1,
          keywords: NO_QUESTION_CONSTRAINT_KEYWORD,
          sourceConversationId: conversationId,
          confidence: 1.0,
        },
      });
    }
    return;
  }

  await prisma.userMemory.updateMany({
    where: {
      userId,
      category: MemoryCategory.CONTEXTUAL,
      status: "ACTIVE",
      sourceConversationId: conversationId,
      keywords: NO_QUESTION_CONSTRAINT_KEYWORD,
    },
    data: { status: "SUPERSEDED" },
  });
}

export async function updateUserMemoryForUser(
  userId: string,
  memoryId: string,
  data: { fact: string; category?: MemoryCategory }
) {
  const existing = await prisma.userMemory.findFirst({
    where: { id: memoryId, userId },
    select: { id: true, fact: true },
  });
  if (!existing) return null;

  return prisma.userMemory.update({
    where: { id: existing.id },
    data: {
      fact: data.fact.trim(),
      previousFact: existing.fact !== data.fact.trim() ? existing.fact : undefined,
      ...(data.category ? { category: data.category } : {}),
      certainty: "CONFIRMED",
      status: "ACTIVE",
    },
  });
}

export async function setUserMemoryEnabled(userId: string, enabled: boolean) {
  return prisma.user.update({
    where: { id: userId },
    data: { memoryEnabled: enabled },
    select: { id: true, memoryEnabled: true },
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
// CONVERSATION QUERIES (STRICT USER ISOLATION)
// ==========================================

export async function listUserConversations(userId: string, personaId?: string) {
  return prisma.conversation.findMany({
    where: {
      userId,
      ...(personaId ? { personaId } : {}),
    },
    orderBy: { lastMessageAt: "desc" },
    take: 50,
    select: {
      id: true,
      userId: true,
      personaId: true,
      relationshipStateId: true,
      title: true,
      lastMessageAt: true,
      createdAt: true,
      _count: { select: { messages: true } },
    },
  });
}

export async function createConversation(data: {
  userId: string;
  personaId: string;
  relationshipStateId: string;
  title?: string;
}) {
  return prisma.conversation.create({
    data: {
      userId: data.userId,
      personaId: data.personaId,
      relationshipStateId: data.relationshipStateId,
      title: data.title?.trim() || "New Chat",
      lastMessageAt: new Date(),
    },
  });
}

export async function getOrCreateActiveConversation(params: {
  userId: string;
  personaId: string;
  relationshipStateId: string;
  conversationId?: string | null;
}) {
  const { userId, personaId, relationshipStateId, conversationId } = params;

  if (conversationId) {
    // Strict isolation: only return if owned by this exact user and persona
    const requested = await prisma.conversation.findFirst({
      where: { id: conversationId, userId, personaId },
    });
    if (requested) return requested;
  }

  // Otherwise load the most recent conversation for this (user, persona)
  const latest = await prisma.conversation.findFirst({
    where: { userId, personaId },
    orderBy: { lastMessageAt: "desc" },
  });
  if (latest) return latest;

  // Create initial conversation and seamlessly attach any legacy null-conversationId messages
  const firstUserMsg = await prisma.message.findFirst({
    where: { relationshipStateId, userId, conversationId: null, role: "user" },
    orderBy: { timestamp: "asc" },
    select: { content: true },
  });
  const lastLegacyMsg = await prisma.message.findFirst({
    where: { relationshipStateId, userId, conversationId: null },
    orderBy: { timestamp: "desc" },
    select: { timestamp: true },
  });

  const created = await prisma.conversation.create({
    data: {
      userId,
      personaId,
      relationshipStateId,
      title: firstUserMsg?.content
        ? firstUserMsg.content.replace(/\s+/g, " ").trim().slice(0, 48)
        : "New Chat",
      lastMessageAt: lastLegacyMsg?.timestamp || new Date(),
    },
  });

  await prisma.message.updateMany({
    where: { relationshipStateId, userId, conversationId: null },
    data: { conversationId: created.id },
  });

  return created;
}

export async function getConversationMessages(
  conversationId: string,
  userId: string,
  take: number = 50
) {
  const rows = await prisma.message.findMany({
    where: { conversationId, userId },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take,
    include: {
      replyTo: {
        select: { id: true, content: true, role: true },
      },
    },
  });
  return rows.reverse();
}

export async function getTotalConversationMessagesCount(
  conversationId: string,
  userId: string
) {
  return prisma.message.count({
    where: { conversationId, userId },
  });
}

export async function getOlderMessagesForConversation(
  conversationId: string,
  userId: string,
  cursorId: string,
  take: number = 40
) {
  const cursorMsg = await prisma.message.findFirst({
    where: { id: cursorId, conversationId, userId },
    select: { id: true, timestamp: true },
  });

  if (!cursorMsg) {
    return { messages: [], hasMore: false };
  }

  const rows = await prisma.message.findMany({
    where: {
      conversationId,
      userId,
      OR: [
        { timestamp: { lt: cursorMsg.timestamp } },
        { timestamp: cursorMsg.timestamp, id: { lt: cursorMsg.id } },
      ],
    },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: take + 1,
    include: {
      replyTo: {
        select: { id: true, content: true, role: true },
      },
    },
  });

  const hasMore = rows.length > take;
  const page = rows.slice(0, take).reverse();
  return { messages: page, hasMore };
}

// ==========================================
// MESSAGE QUERIES
// ==========================================

export async function saveMessage(data: {
  conversationId?: string | null;
  relationshipStateId: string;
  userId: string;
  personaId: string;
  role: "user" | "assistant" | "system";
  content: string;
  sentiment_score?: number;
  replyToId?: string | null;
  attachmentType?: string | null;
  attachmentName?: string | null;
  attachmentPreview?: string | null;
  timestamp?: Date;
}) {
  let validReplyToId: string | null = null;
  if (data.replyToId) {
    const parentExists = await prisma.message.findFirst({
      where: {
        id: data.replyToId,
        userId: data.userId,
        ...(data.conversationId ? { conversationId: data.conversationId } : {}),
      },
      select: { id: true },
    });
    if (parentExists) {
      validReplyToId = parentExists.id;
    }
  }

  const ts = data.timestamp ?? new Date();
  const created = await prisma.message.create({
    data: {
      conversationId: data.conversationId ?? null,
      relationshipStateId: data.relationshipStateId,
      userId: data.userId,
      personaId: data.personaId,
      role: data.role,
      content: data.content,
      sentiment_score: data.sentiment_score ?? 0.0,
      replyToId: validReplyToId,
      attachmentType: data.attachmentType ?? null,
      attachmentName: data.attachmentName ?? null,
      attachmentPreview: data.attachmentPreview ?? null,
      timestamp: ts,
    },
    include: {
      replyTo: {
        select: { id: true, content: true, role: true },
      },
    },
  });

  // Keep conversation metadata fresh & auto-title "New Chat" from the first user message
  if (data.conversationId) {
    const updatePayload: { lastMessageAt: Date; title?: string } = { lastMessageAt: ts };
    if (data.role === "user" && data.content.trim()) {
      const conv = await prisma.conversation.findFirst({
        where: { id: data.conversationId, userId: data.userId },
        select: { title: true },
      });
      if (conv && (conv.title === "New Chat" || conv.title === "Previous Chat")) {
        const cleanTitle = data.content.replace(/\s+/g, " ").trim().slice(0, 48);
        if (cleanTitle) updatePayload.title = cleanTitle;
      }
    }
    await prisma.conversation
      .update({
        where: { id: data.conversationId },
        data: updatePayload,
      })
      .catch(() => {});
  }

  return created;
}

export async function getTotalMessagesCount(relationshipStateId: string) {
  return prisma.message.count({ where: { relationshipStateId } });
}

export async function getOlderMessagesForRelationship(
  relationshipStateId: string,
  cursorId: string,
  take: number = 40
) {
  const cursorMsg = await prisma.message.findFirst({
    where: { id: cursorId, relationshipStateId },
    select: { id: true, timestamp: true },
  });

  if (!cursorMsg) {
    return { messages: [], hasMore: false };
  }

  const rows = await prisma.message.findMany({
    where: {
      relationshipStateId,
      OR: [
        { timestamp: { lt: cursorMsg.timestamp } },
        { timestamp: cursorMsg.timestamp, id: { lt: cursorMsg.id } },
      ],
    },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: take + 1,
    include: {
      replyTo: {
        select: { id: true, content: true, role: true },
      },
    },
  });

  const hasMore = rows.length > take;
  const page = rows.slice(0, take).reverse();
  return { messages: page, hasMore };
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

// ==========================================
// AUTONOMY & ADMIN TELEMETRY QUERIES
// ==========================================

export async function getRawRelationshipState(userId: string, personaId: string) {
  return prisma.relationshipState.findUnique({
    where: {
      userId_personaId: { userId, personaId },
    },
    include: {
      boundaries: true,
    },
  });
}

export async function getAdminTelemetryData(userId?: string) {
  const user = await getOrCreateDefaultUser(userId);
  const personas = await prisma.persona.findMany({
    orderBy: { name: "asc" },
    include: {
      worldContexts: {
        orderBy: { createdAt: "desc" },
        take: 6,
      },
      relationshipStates: {
        where: { userId: user.id },
        include: {
          boundaries: {
            orderBy: { updatedAt: "desc" },
          },
          messages: {
            orderBy: { timestamp: "desc" },
            take: 1,
          },
        },
      },
    },
  });

  const memories = await prisma.userMemory.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  return {
    user: { id: user.id, name: user.name, email: user.email },
    personas,
    memories,
    timestamp: new Date().toISOString(),
  };
}

// ==========================================
// WORLD CONTEXT QUERIES (STAGE 5)
// ==========================================

export async function getLatestWorldContexts(personaId: string, take: number = 5) {
  return prisma.worldContext.findMany({
    where: { personaId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

export async function saveWorldContext(data: {
  personaId: string;
  topic: string;
  summary: string;
  personaTake: string;
  culturalTrigger?: string | null;
}) {
  return prisma.worldContext.create({
    data: {
      personaId: data.personaId,
      topic: data.topic,
      summary: data.summary,
      personaTake: data.personaTake,
      culturalTrigger: data.culturalTrigger ?? null,
    },
  });
}

export async function seedOrganicDynamicBoundary(
  relationshipStateId: string,
  topic: string,
  flagColor: FlagColor = FlagColor.YELLOW,
  notes?: string
) {
  const existing = await prisma.dynamicBoundary.findFirst({
    where: {
      relationshipStateId,
      topic: { equals: topic },
    },
  });
  if (existing) return null;

  return prisma.dynamicBoundary.create({
    data: {
      relationshipStateId,
      topic,
      flag_color: flagColor,
      notes: notes || "Organically absorbed from live cultural feed.",
    },
  });
}

// ==========================================
// AUTH & NICKNAME QUERIES
// ==========================================

export async function findUserByIdentifier(identifier: string) {
  const clean = identifier.trim();
  if (!clean) return null;

  if (clean.includes("@")) {
    return prisma.user.findFirst({
      where: { email: { equals: clean, mode: "insensitive" } },
      select: { id: true, email: true, username: true, name: true },
    });
  }

  return prisma.user.findFirst({
    where: {
      OR: [
        { username: { equals: clean, mode: "insensitive" } },
        { name: { equals: clean, mode: "insensitive" } },
      ],
    },
    select: { id: true, email: true, username: true, name: true },
  });
}

export async function isUsernameAvailable(username: string, excludeUserId?: string) {
  const clean = username.trim();
  if (!clean) return false;

  const existing = await prisma.user.findFirst({
    where: {
      username: { equals: clean, mode: "insensitive" },
      ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
    },
    select: { id: true },
  });

  return !existing;
}

export async function setUserUsername(
  userId: string,
  username: string,
  email?: string | null
) {
  const clean = username.trim();
  return ensureUserInitialized(userId, email, clean);
}

// ==========================================
// COLLECTIVE SELF-UPGRADE QUERIES
// ==========================================

export async function getActiveCollectiveUpgrades(personaName?: string, take: number = 8) {
  return prisma.collectiveUpgrade.findMany({
    where: {
      active: true,
      ...(personaName
        ? { OR: [{ personaName: "ALL" }, { personaName }] }
        : {}),
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    take,
  });
}

export async function getAllCollectiveUpgrades(take: number = 30) {
  return prisma.collectiveUpgrade.findMany({
    orderBy: [{ createdAt: "desc" }],
    take,
  });
}

export async function createCollectiveUpgrade(data: {
  personaName?: string;
  category: string;
  title: string;
  lesson: string;
  promptPatch: string;
}) {
  const latest = await prisma.collectiveUpgrade.findFirst({
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const nextVersion = (latest?.version ?? 0) + 1;

  return prisma.collectiveUpgrade.create({
    data: {
      version: nextVersion,
      personaName: data.personaName || "ALL",
      category: data.category,
      title: data.title,
      lesson: data.lesson,
      promptPatch: data.promptPatch,
      status: "PENDING",
      active: false, // Requires explicit admin approval before going live
      syncedToGit: false,
    },
  });
}

export async function reviewCollectiveUpgrade(
  id: string,
  decision: "APPROVED" | "REJECTED"
) {
  return prisma.collectiveUpgrade.update({
    where: { id },
    data: {
      status: decision,
      active: decision === "APPROVED",
    },
  });
}

// ==========================================
// PER-USER STYLE, MEMORY DELETE, REACTIONS & ANONYMOUS FEEDBACK
// ==========================================

export async function updateUserStyleSummary(userId: string, styleSummary: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { styleSummary: styleSummary.trim().slice(0, 600) },
  });
}

export async function deleteUserMemoryForUser(userId: string, memoryId: string) {
  return prisma.userMemory.deleteMany({
    where: { id: memoryId, userId },
  });
}

export async function clearUserMemoriesAndStyle(userId: string) {
  await prisma.userMemory.deleteMany({ where: { userId } });
  await prisma.user.update({
    where: { id: userId },
    data: { styleSummary: null },
  });
}

export async function setUserReactionOnMessage(
  userId: string,
  messageId: string,
  emoji: string | null
) {
  const msg = await prisma.message.findFirst({
    where: { id: messageId, userId },
    select: { id: true },
  });
  if (!msg) return null;

  return prisma.message.update({
    where: { id: msg.id },
    data: { userReaction: emoji },
  });
}

export async function setAiReactionOnMessage(messageId: string, emoji: string | null) {
  return prisma.message.update({
    where: { id: messageId },
    data: { aiReaction: emoji },
  });
}

export async function saveReplyFeedback(data: {
  personaName: string;
  rating: "UP" | "DOWN";
  tag?: string | null;
}) {
  return prisma.replyFeedback.create({
    data: {
      personaName: data.personaName,
      rating: data.rating,
      tag: data.tag || null,
    },
  });
}

export async function getAnonymousFeedbackPatterns() {
  const [totalUp, totalDown, byPersona, recentTags] = await Promise.all([
    prisma.replyFeedback.count({ where: { rating: "UP" } }),
    prisma.replyFeedback.count({ where: { rating: "DOWN" } }),
    prisma.replyFeedback.groupBy({
      by: ["personaName", "rating"],
      _count: { id: true },
    }),
    prisma.replyFeedback.groupBy({
      by: ["tag", "rating"],
      where: { tag: { not: null } },
      _count: { id: true },
    }),
  ]);

  const totalUsers = await prisma.user.count();
  const totalMemories = await prisma.userMemory.count();

  return {
    totalUsers,
    totalMemories,
    feedback: {
      up: totalUp,
      down: totalDown,
      byPersona: byPersona.map((p) => ({
        personaName: p.personaName,
        rating: p.rating,
        count: p._count.id,
      })),
      tags: recentTags.map((t) => ({
        tag: t.tag,
        rating: t.rating,
        count: t._count.id,
      })),
    },
  };
}

export async function markCollectiveUpgradesSynced(ids: string[], commitSha: string) {
  if (ids.length === 0) return;
  await prisma.collectiveUpgrade.updateMany({
    where: { id: { in: ids } },
    data: {
      syncedToGit: true,
      gitCommitSha: commitSha,
    },
  });
}

export async function getRecentCrossUserExchanges(take: number = 24) {
  const messages = await prisma.message.findMany({
    where: { role: { in: ["user", "assistant"] } },
    orderBy: { timestamp: "desc" },
    take,
    select: {
      role: true,
      content: true,
      sentiment_score: true,
      persona: { select: { name: true } },
    },
  });

  return messages.reverse();
}
