import { prisma } from "@/lib/db/client";
import { getGenAIClient, CANDIDATE_MODELS } from "./sentiment";
import { ChatHistoryMessage } from "./personas";

const DEFAULT_RECENT_TURNS = 24;
const DEFAULT_MAX_HISTORY_CHARS = 14_000;
const SUMMARY_TRIGGER_MIN_TOTAL = 16;
const SUMMARY_KEEP_RECENT = 12;
const SUMMARY_BATCH_MIN_NEW = 8;

export interface ConversationContextWindow {
  conversationId: string;
  history: ChatHistoryMessage[];
  conversationSummary: string | null;
  totalMessages: number;
  summarizedCount: number;
}

/**
 * Builds a clean, bounded, strictly chronological Gemini context window
 * scoped exclusively to (conversationId, userId).
 * - Never mixes messages from other conversations or users.
 * - Preserves exact user/assistant roles and chronological order (oldest -> newest).
 * - Enforces a character budget so long conversations never overflow model limits.
 */
export async function buildGeminiContextWindow(params: {
  conversationId: string;
  userId: string;
  recentLimit?: number;
  maxChars?: number;
}): Promise<ConversationContextWindow> {
  const recentLimit = params.recentLimit ?? DEFAULT_RECENT_TURNS;
  const maxChars = params.maxChars ?? DEFAULT_MAX_HISTORY_CHARS;

  const [conv, totalMessages, latestRows] = await Promise.all([
    prisma.conversation.findFirst({
      where: { id: params.conversationId, userId: params.userId },
      select: { id: true, summary: true, summarizedCount: true },
    }),
    prisma.message.count({
      where: { conversationId: params.conversationId, userId: params.userId },
    }),
    prisma.message.findMany({
      where: { conversationId: params.conversationId, userId: params.userId },
      orderBy: [{ timestamp: "desc" }, { id: "desc" }],
      take: recentLimit,
      select: { role: true, content: true },
    }),
  ]);

  if (!conv) {
    return {
      conversationId: params.conversationId,
      history: [],
      conversationSummary: null,
      totalMessages: 0,
      summarizedCount: 0,
    };
  }

  // Reverse ONCE: newest-first DB query -> chronological oldest-first order
  const chronological: ChatHistoryMessage[] = latestRows
    .slice()
    .reverse()
    .map((m) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

  // Apply character budget from newest backwards so the latest turns are ALWAYS preserved
  const bounded: ChatHistoryMessage[] = [];
  let charCount = 0;
  for (let i = chronological.length - 1; i >= 0; i--) {
    const item = chronological[i];
    const len = item.content.length;
    if (bounded.length >= 6 && charCount + len > maxChars) {
      break;
    }
    bounded.push(item);
    charCount += len;
  }
  bounded.reverse();

  return {
    conversationId: conv.id,
    history: bounded,
    conversationSummary: conv.summary || null,
    totalMessages,
    summarizedCount: conv.summarizedCount,
  };
}

/**
 * Updates the rolling conversation-scoped summary when a conversation grows beyond
 * the recent window. Strictly isolated to (conversationId, userId) so facts from
 * one conversation can never contaminate another.
 */
export async function maybeUpdateConversationSummary(params: {
  conversationId: string;
  userId: string;
  personaName?: string;
}): Promise<boolean> {
  const conv = await prisma.conversation.findFirst({
    where: { id: params.conversationId, userId: params.userId },
    select: { id: true, summary: true, summarizedCount: true },
  });
  if (!conv) return false;

  const totalMessages = await prisma.message.count({
    where: { conversationId: conv.id, userId: params.userId },
  });

  const targetSummarizedCount = totalMessages - SUMMARY_KEEP_RECENT;
  if (
    totalMessages < SUMMARY_TRIGGER_MIN_TOTAL ||
    targetSummarizedCount <= conv.summarizedCount ||
    targetSummarizedCount - conv.summarizedCount < SUMMARY_BATCH_MIN_NEW
  ) {
    return false;
  }

  const sliceTake = targetSummarizedCount - conv.summarizedCount;
  const newlyAgedOut = await prisma.message.findMany({
    where: { conversationId: conv.id, userId: params.userId },
    orderBy: [{ timestamp: "asc" }, { id: "asc" }],
    skip: conv.summarizedCount,
    take: sliceTake,
    select: { role: true, content: true },
  });

  if (newlyAgedOut.length === 0) return false;

  const transcript = newlyAgedOut
    .map((m) => `${m.role === "user" ? "User" : params.personaName || "Assistant"}: ${m.content.slice(0, 400)}`)
    .join("\n");

  const prompt = `Update the running summary for THIS SINGLE CONVERSATION only.
${conv.summary ? `Existing summary of earlier turns:\n${conv.summary}\n` : "No prior summary yet.\n"}
Newly archived turns from this conversation:
${transcript}

Write a concise, factual summary (max 180 words) preserving:
- Specific topics, projects, business/career/study ideas, decisions, and plans mentioned
- Names, preferences, and open questions from this thread so the AI can seamlessly understand follow-ups later
- Do NOT invent details not stated above. Output plain prose/bullets only.`;

  let nextSummary: string | null = null;
  const ai = getGenAIClient();
  if (ai) {
    for (const model of CANDIDATE_MODELS) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: { temperature: 0.3 },
        });
        if (res.text?.trim()) {
          nextSummary = res.text.trim().slice(0, 1500);
          break;
        }
      } catch (err: any) {
        const status = err?.status || err?.code;
        if (status === 429 || status === 503 || status === 404) continue;
      }
    }
  }

  // Deterministic extractive fallback if Gemini is unreachable so long threads never lose earlier facts
  if (!nextSummary) {
    const userPoints = newlyAgedOut
      .filter((m) => m.role === "user")
      .map((m) => m.content.replace(/\s+/g, " ").trim().slice(0, 140))
      .filter(Boolean)
      .slice(-6);
    const addition = userPoints.length > 0 ? `User discussed: ${userPoints.join(" | ")}` : "";
    nextSummary = [conv.summary, addition].filter(Boolean).join("\n").slice(-1500);
  }

  if (!nextSummary) return false;

  await prisma.conversation.update({
    where: { id: conv.id },
    data: {
      summary: nextSummary,
      summarizedCount: conv.summarizedCount + newlyAgedOut.length,
    },
  });

  return true;
}
