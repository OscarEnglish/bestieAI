import { prisma } from "../db/client";
import { ChatHistoryMessage } from "./personas";

export interface RetrievedMemory {
  id: string;
  category: string;
  fact: string;
  certainty: string;
  importance: number;
  previousFact: string | null;
  updatedAt: Date;
  relevanceScore: number;
}

const QUERY_STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "been", "they",
  "them", "their", "what", "when", "where", "which", "about", "into", "just",
  "really", "very", "some", "more", "most", "much", "also", "like", "know",
  "think", "want", "need", "going", "make", "good", "well", "here", "there",
  "your", "mine", "you", "are", "was", "were", "will", "would", "could", "should",
  "hey", "hello", "sup", "bro", "guy", "nah", "sha", "abeg", "omor",
]);

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !QUERY_STOP_WORDS.has(w));
  return new Set(words);
}

function isCoreIdentityOrCommPref(mem: { category: string; fact: string; importance: number }): boolean {
  const f = mem.fact.toLowerCase();
  if (mem.category === "PROFILE" && /\b(preferred name|name is|call them|called)\b/i.test(f)) {
    return true;
  }
  if (
    mem.category === "PREFERENCE" &&
    /\b(short|brief|direct|concise|detailed|explain|tone|communication|bullet|simple|respond)\b/i.test(f)
  ) {
    return true;
  }
  return false;
}

/**
 * Relevance-Based Long-Term Memory Retrieval Engine
 *
 * - Strictly scoped to (userId, status: "ACTIVE").
 * - CONTEXTUAL memories are strictly scoped to the active conversationId.
 * - Core identity/communication style memories (max 2) are included lightly so Bestie
 *   always addresses the user properly and respects their preferred response style.
 * - All other memories (GOAL, PROJECT, EPISODIC, PROFILE interests, PREFERENCE likes)
 *   are ONLY injected when they meet a relevance threshold against the current message
 *   and recent conversation turns — preventing unrelated memories from cluttering chats.
 */
export async function retrieveRelevantMemories(params: {
  userId: string;
  currentMessage: string;
  recentHistory?: ChatHistoryMessage[];
  conversationId?: string | null;
  maxResults?: number;
}): Promise<RetrievedMemory[]> {
  const { userId, currentMessage, recentHistory = [], conversationId = null, maxResults = 6 } = params;

  const allActive = await prisma.userMemory.findMany({
    where: {
      userId,
      status: "ACTIVE",
      OR: [{ keywords: null }, { keywords: { not: "__no_questions_constraint__" } }],
    },
    orderBy: [{ updatedAt: "desc" }, { importance: "desc" }],
    take: 300,
    select: {
      id: true,
      category: true,
      fact: true,
      certainty: true,
      importance: true,
      keywords: true,
      previousFact: true,
      sourceConversationId: true,
      updatedAt: true,
    },
  });

  if (allActive.length === 0) return [];

  // Filter out CONTEXTUAL memories that belong to a DIFFERENT conversation
  const eligible = allActive.filter((m) => {
    if (m.category === "CONTEXTUAL") {
      return Boolean(conversationId && m.sourceConversationId === conversationId);
    }
    return true;
  });

  const recentSnippet = recentHistory
    .slice(-4)
    .map((m) => m.content)
    .join(" ");
  const queryText = `${currentMessage} ${recentSnippet}`.trim();
  const queryLower = queryText.toLowerCase();
  const currentLower = currentMessage.toLowerCase();
  const queryTokens = tokenize(queryText);
  const currentTokens = tokenize(currentMessage);

  // Detect indirect references to ongoing projects / goals / personal recall
  const refersToProjectOrLaunch =
    /\b(launch|launching|ready to launch|my project|the project|that project|working on it|finish it|ship it|built it|start it|decided what|my startup|my business|my app|progress on)\b/i.test(
      currentLower
    );
  const refersToGoalOrCareer =
    /\b(my goal|career|study|studying|degree|major|future|plan|plans|focusing on|changed my mind|ambition)\b/i.test(
      currentLower
    );
  const asksAboutMemoryOrSelf =
    /\b(remember|what do you know about me|my name|who am i|what did i tell you|what did i say|remind me|correct(?:ed|ion)?|clarif(?:y|ied)|changed my mind)\b/i.test(
      currentLower
    );

  const coreSelected: RetrievedMemory[] = [];
  const scoredCandidates: RetrievedMemory[] = [];

  for (const mem of eligible) {
    // 1. Light always-on core slot (preferred name + communication style preferences only)
    if (isCoreIdentityOrCommPref(mem)) {
      coreSelected.push({
        id: mem.id,
        category: mem.category,
        fact: mem.fact,
        certainty: mem.certainty,
        importance: mem.importance,
        previousFact: mem.previousFact,
        updatedAt: mem.updatedAt,
        relevanceScore: 10 + mem.importance,
      });
      continue;
    }

    // 2. Score relevance for topic-specific memories
    const memTokens = tokenize(`${mem.fact} ${mem.keywords || ""}`);
    let score = 0;

    // Direct token overlap with current message (strongest signal)
    let currentMatches = 0;
    for (const t of currentTokens) {
      if (memTokens.has(t)) {
        currentMatches++;
      } else {
        // Prefix stem match (e.g. "editing" <-> "edit", "business" <-> "businesses")
        for (const mt of memTokens) {
          if (t.length >= 4 && mt.length >= 4 && (mt.startsWith(t.slice(0, 4)) || t.startsWith(mt.slice(0, 4)))) {
            currentMatches += 0.65;
            break;
          }
        }
      }
    }
    score += currentMatches * 4.0;

    // Overlap with recent conversation turns
    let contextMatches = 0;
    for (const t of queryTokens) {
      if (!currentTokens.has(t) && memTokens.has(t)) {
        contextMatches++;
      }
    }
    score += contextMatches * 1.5;

    // Indirect project/launch continuity boost (e.g. "I think I'm finally ready to launch it")
    if (refersToProjectOrLaunch && (mem.category === "PROJECT" || mem.category === "GOAL")) {
      score += mem.category === "PROJECT" ? 5.5 : 3.5;
    }

    // Goal/career cue boost
    if (refersToGoalOrCareer && mem.category === "GOAL") {
      score += 4.5;
    }

    // Explicit recall question ("what do you remember about me?" / "did I correct you?")
    if (asksAboutMemoryOrSelf) {
      if (mem.category === "QUIRK") {
        // Prevent large collections of legacy QUIRK rows from crowding out core personal memories
        score += 1.5;
      } else {
        score += 3.5 + mem.importance * 0.5;
        if (mem.previousFact) {
          score += 1.5;
        }
      }
    }

    // Contextual memories from THIS active conversation get a small continuity boost
    if (mem.category === "CONTEXTUAL" && conversationId && mem.sourceConversationId === conversationId) {
      score += 2.5;
    }

    // Slight tie-breaker for importance, corrections, and recency (ONLY if already relevant!)
    if (score > 0) {
      if (mem.category !== "QUIRK") {
        score += mem.importance * 0.35;
        if (mem.previousFact) {
          score += 0.75;
        }
      }
      const ageDays = (Date.now() - new Date(mem.updatedAt).getTime()) / (1000 * 60 * 60 * 24);
      if (ageDays <= 7) score += 0.5;
    }

    // Strict relevance threshold: unrelated memories score 0 (or < 2.2) and are EXCLUDED
    if (score >= 2.2) {
      scoredCandidates.push({
        id: mem.id,
        category: mem.category,
        fact: mem.fact,
        certainty: mem.certainty,
        importance: mem.importance,
        previousFact: mem.previousFact,
        updatedAt: mem.updatedAt,
        relevanceScore: Number(score.toFixed(2)),
      });
    }
  }

  coreSelected.sort((a, b) => b.relevanceScore - a.relevanceScore);
  scoredCandidates.sort((a, b) => b.relevanceScore - a.relevanceScore);

  const finalCore = coreSelected.slice(0, 2);
  const remainingSlots = Math.max(0, maxResults - finalCore.length);
  return [...finalCore, ...scoredCandidates.slice(0, remainingSlots)];
}
