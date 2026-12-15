import { MemoryCategory } from "@prisma/client";
import { prisma } from "../db/client";
import { getGenAIClient, CANDIDATE_MODELS } from "./sentiment";
import { Type } from "@google/genai";

/**
 * Sector 2 — The Brain: Bidirectional Memory (Learn & Unlearn)
 * Automatically extracts long-term user facts, routines, preferences, inside jokes, and quirks,
 * and detects contradictions to unlearn or overwrite outdated facts.
 */

export interface ExtractedMemoryItem {
  category: "ROUTINE" | "PREFERENCE" | "INSIDE_JOKE" | "QUIRK";
  fact: string;
  confidence: number;
}

export interface MemoryExtractionResult {
  new_memories: ExtractedMemoryItem[];
  contradicted_ids_to_remove: string[];
}

/**
 * Heuristic fallback memory extractor when offline or Gemini is unavailable.
 */
export function heuristicMemoryExtractor(
  userMessage: string,
  existingMemories: Array<{ id: string; category: string; fact: string }>
): MemoryExtractionResult {
  const lower = userMessage.toLowerCase();
  const new_memories: ExtractedMemoryItem[] = [];
  const contradicted_ids_to_remove: string[] = [];

  // 1. Preference detection
  if (lower.includes("i love ") || lower.includes("i like ") || lower.includes("my favorite ")) {
    const match = userMessage.match(/(?:i love|i like|my favorite)\s+([^.,!?]+)/i);
    if (match && match[1]) {
      new_memories.push({
        category: "PREFERENCE",
        fact: `Likes ${match[1].trim()}`,
        confidence: 0.9,
      });
    }
  }

  // 2. Routine detection
  if (
    lower.includes("every day") ||
    lower.includes("every morning") ||
    lower.includes("i usually") ||
    lower.includes("i work as")
  ) {
    const match = userMessage.match(/(?:every day|every morning|i usually|i work as)\s+([^.,!?]+)/i);
    if (match && match[1]) {
      new_memories.push({
        category: "ROUTINE",
        fact: match[0].trim(),
        confidence: 0.85,
      });
    }
  }

  // 3. Nickname or inside joke
  if (lower.includes("call me ") || lower.includes("my nickname is ")) {
    const match = userMessage.match(/(?:call me|my nickname is)\s+([A-Za-z0-9_-]+)/i);
    if (match && match[1]) {
      new_memories.push({
        category: "INSIDE_JOKE",
        fact: `Prefers to be called nickname '${match[1].trim()}'`,
        confidence: 0.95,
      });
    }
  }

  // 4. Contradiction / Unlearning detection (e.g. "I don't like coffee anymore", "I stopped doing X")
  for (const m of existingMemories) {
    const factKeywords = m.fact.toLowerCase().split(/\s+/).filter((w) => w.length > 4);
    for (const kw of factKeywords) {
      if (
        (lower.includes("don't like " + kw) ||
          lower.includes("hate " + kw) ||
          lower.includes("stopped " + kw) ||
          lower.includes("no longer " + kw) ||
          lower.includes("quit " + kw)) &&
        !contradicted_ids_to_remove.includes(m.id)
      ) {
        contradicted_ids_to_remove.push(m.id);
      }
    }
  }

  return { new_memories, contradicted_ids_to_remove };
}

/**
 * Bidirectional Memory Extractor (Learn & Unlearn):
 * Analyzes conversation in background to extract new facts and overwrite contradictory older facts.
 */
export async function syncUserMemories(params: {
  userId: string;
  userMessage: string;
  assistantReply: string;
}): Promise<void> {
  const { userId, userMessage, assistantReply } = params;

  // Fetch current user memories
  const existingMemories = await prisma.userMemory.findMany({
    where: { userId },
    select: { id: true, category: true, fact: true },
  });

  const ai = getGenAIClient();
  let result: MemoryExtractionResult;

  if (!ai) {
    result = heuristicMemoryExtractor(userMessage, existingMemories);
  } else {
    try {
      const prompt = `
You are the Bidirectional Memory Extraction Engine for Bestie AI.
Your job is to analyze the user's latest statement in context, extract long-term facts, and detect any contradictions with previous memories.

### EXISTING USER MEMORIES
${
  existingMemories.length === 0
    ? "(No previous memories stored)"
    : existingMemories
        .map((m) => `ID: [${m.id}] Category: [${m.category}] Fact: "${m.fact}"`)
        .join("\n")
}

### LATEST CONVERSATION TURN
User: "${userMessage}"
AI: "${assistantReply}"

### EXTRACTION GOALS
1. new_memories:
   - Extract permanent or personal facts: routines, preferences, nicknames, quirks, hobbies, or inside jokes.
   - Ignore fleeting or momentary states (e.g., "I'm eating soup right now" -> ignore; "I love tomato soup" -> extract).
   - Categories allowed: ROUTINE, PREFERENCE, INSIDE_JOKE, QUIRK.
2. contradicted_ids_to_remove:
   - If the user's new statement directly CONTRADICTS an older memory (e.g. previously "Loves coffee", but user now says "I quit coffee and hate it"), provide the ID of the old memory to delete/unlearn.

Return clean JSON matching the schema.
`;

      let extractedText: string | undefined;

      for (const model of CANDIDATE_MODELS) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  new_memories: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        category: {
                          type: Type.STRING,
                          enum: ["ROUTINE", "PREFERENCE", "INSIDE_JOKE", "QUIRK"],
                        },
                        fact: { type: Type.STRING },
                        confidence: { type: Type.NUMBER },
                      },
                      required: ["category", "fact", "confidence"],
                    },
                  },
                  contradicted_ids_to_remove: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ["new_memories", "contradicted_ids_to_remove"],
              },
            },
          });

          if (response.text) {
            extractedText = response.text;
            break;
          }
        } catch (err: any) {
          // Try next candidate
        }
      }

      if (extractedText) {
        result = JSON.parse(extractedText) as MemoryExtractionResult;
      } else {
        result = heuristicMemoryExtractor(userMessage, existingMemories);
      }
    } catch (e) {
      result = heuristicMemoryExtractor(userMessage, existingMemories);
    }
  }

  // 1. Unlearn / Delete Contradicted Memories
  if (result.contradicted_ids_to_remove?.length > 0) {
    await prisma.userMemory.deleteMany({
      where: {
        id: { in: result.contradicted_ids_to_remove },
        userId,
      },
    });
    console.log(`🧠 Unlearned ${result.contradicted_ids_to_remove.length} contradicted memories.`);
  }

  // 2. Learn / Insert New Memories (deduplicating against existing)
  if (result.new_memories?.length > 0) {
    for (const mem of result.new_memories) {
      if (!mem.fact || mem.fact.trim().length < 4) continue;

      const alreadyExists = existingMemories.some(
        (ex) => ex.fact.toLowerCase() === mem.fact.toLowerCase()
      );

      if (!alreadyExists) {
        const cat =
          MemoryCategory[mem.category as keyof typeof MemoryCategory] ||
          MemoryCategory.PREFERENCE;

        await prisma.userMemory.create({
          data: {
            userId,
            category: cat,
            fact: mem.fact.trim(),
            confidence: Math.max(0.1, Math.min(1.0, mem.confidence || 0.9)),
          },
        });
        console.log(`🧠 Learned New Memory [${cat}]: "${mem.fact}"`);
      }
    }
  }
}

/**
 * Re-export with backward compatibility signature for existing calls.
 */
export async function extractAndSyncMemories(params: {
  prisma?: any;
  userId: string;
  userMessage: string;
  assistantReply: string;
}) {
  await syncUserMemories({
    userId: params.userId,
    userMessage: params.userMessage,
    assistantReply: params.assistantReply,
  });

  // Update per-user texting style summary in background
  await updateUserStyleProfile(params.userId, params.userMessage);
}

/**
 * Summarizes this specific user's texting style (slang, message length, greeting style, vibe)
 * and stores it on User.styleSummary for that user only.
 */
export async function updateUserStyleProfile(userId: string, latestMessage: string) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { styleSummary: true },
    });

    const recentUserMsgs = await prisma.message.findMany({
      where: { userId, role: "user" },
      orderBy: { timestamp: "desc" },
      take: 10,
      select: { content: true },
    });

    if (recentUserMsgs.length < 2) return;
    // Update on message 2, 5, 10, or every 5th message so it stays fresh without burning quota
    if (recentUserMsgs.length > 3 && recentUserMsgs.length % 4 !== 0) return;

    const ai = getGenAIClient();
    if (!ai) return;

    const sampleTexts = recentUserMsgs
      .map((m) => m.content)
      .reverse()
      .concat(latestMessage)
      .slice(-10)
      .join("\n- ");

    const prompt = `Summarize this user's texting style in 1-2 short sentences (max 45 words) so their AI bestie can match their vibe:
- Mention message length, slang/language (e.g. Nigerian Pidgin, casual English, lowercase), emoji usage, and how they greet/end chats.
- Current summary: "${user?.styleSummary || "(none yet)"}"
- Recent user texts:
- ${sampleTexts}`;

    for (const modelName of CANDIDATE_MODELS) {
      try {
        const res = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
        });
        const text = res.text?.trim();
        if (text) {
          await prisma.user.update({
            where: { id: userId },
            data: { styleSummary: text.slice(0, 500) },
          });
          return;
        }
      } catch {
        // try next
      }
    }
  } catch (err) {
    console.warn("[StyleProfile] Update skipped:", err);
  }
}
