import { MemoryCategory } from "@prisma/client";
import { prisma } from "../db/client";
import { getGenAIClient, CANDIDATE_MODELS } from "./sentiment";
import { assessCrisisSignal } from "./crisisSafety";
import { Type } from "@google/genai";

/**
 * Phase 2 — Advanced Conversational Memory Extraction & Update Engine
 *
 * Categories:
 * - PROFILE: User's name, preferred address, interests, hobbies, background shared explicitly
 * - GOAL: Academic, career, personal, and business goals
 * - PROJECT: Ongoing projects, progress, decisions, challenges, unfinished tasks
 * - EPISODIC: Significant experiences, events, and discussions worth recalling later
 * - PREFERENCE: How the user prefers BestieAI to communicate, explain, or interact
 * - CONTEXTUAL: Temporary or conversation-specific details (scoped to sourceConversationId)
 *
 * Certainty levels:
 * - CONFIRMED: Explicitly stated fact or confirmed preference
 * - ASPIRATION: Future ambition / hypothetical interest ("might become a filmmaker someday")
 * - OBSERVATION: Pattern observed across repeated turns (retains appropriate uncertainty)
 */

export type StructuredMemoryCategory =
  | "PROFILE"
  | "GOAL"
  | "PROJECT"
  | "EPISODIC"
  | "PREFERENCE"
  | "CONTEXTUAL";

export type MemoryCertainty = "CONFIRMED" | "ASPIRATION" | "OBSERVATION";

export interface ExtractedMemoryItem {
  category: StructuredMemoryCategory;
  fact: string;
  certainty: MemoryCertainty;
  importance: number; // 1-5
  keywords: string[];
  confidence: number;
  is_correction?: boolean;
}

export interface UpdatedMemoryItem {
  id: string;
  new_fact: string;
  category?: StructuredMemoryCategory;
  certainty?: MemoryCertainty;
  importance?: number;
  keywords?: string[];
  is_correction?: boolean;
}

export interface MemoryExtractionResult {
  new_memories: ExtractedMemoryItem[];
  updated_memories: UpdatedMemoryItem[];
  superseded_ids: string[];
}

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "been", "they",
  "them", "their", "what", "when", "where", "which", "about", "into", "just",
  "really", "very", "some", "more", "most", "much", "also", "like", "user",
  "wants", "prefers", "currently", "planning", "working", "learning", "said",
  "told", "bestie", "there", "here", "would", "could", "should", "will", "your",
]);

/**
 * Hard privacy filter: never store passwords, API keys, tokens, OTPs, PINs, or payment card numbers.
 */
export function containsSensitiveCredential(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return (
    /\b(password|passcode|pin\s*(?:is|code)|secret\s*key|api\s*key|access\s*token|refresh\s*token|otp\s*(?:is|code)|cvv|bvn|ssn|social\s*security)\b/i.test(
      clean
    ) ||
    /\b(AIzaSy[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{15,})\b/.test(clean) ||
    /\b(?:\d[ -]*?){13,16}\b/.test(clean)
  );
}

/**
 * Extracts normalized keyword tokens from a fact string for fast relevance scoring.
 */
export function extractKeywordsFromText(text: string, extra: string[] = []): string {
  const combined = [text, ...extra].join(" ").toLowerCase();
  const tokens = combined
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return Array.from(new Set(tokens)).slice(0, 14).join(",");
}

function tokenOverlapRatio(a: string, b: string): number {
  const setA = new Set(
    a
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
  const setB = new Set(
    b
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const w of setA) {
    if (setB.has(w)) shared++;
  }
  return shared / Math.min(setA.size, setB.size);
}

/**
 * Heuristic fallback memory extractor when Gemini is unavailable or rate-limited.
 * Strictly extracts only explicitly shared facts — never fabricates or guesses.
 */
export function heuristicMemoryExtractor(
  userMessage: string,
  existingMemories: Array<{ id: string; category: string; fact: string }>
): MemoryExtractionResult {
  const clean = userMessage.trim();
  const lower = clean.toLowerCase();
  const new_memories: ExtractedMemoryItem[] = [];
  const updated_memories: UpdatedMemoryItem[] = [];
  const superseded_ids: string[] = [];

  if (!clean || containsSensitiveCredential(clean)) {
    return { new_memories, updated_memories, superseded_ids };
  }

  // Ignore obvious jokes/sarcasm/hypotheticals
  if (/\b(just kidding|jk|sarcasm|hypothetically|imagine if)\b/i.test(lower)) {
    return { new_memories, updated_memories, superseded_ids };
  }

  // 1. User's preferred name
  const nameMatch = clean.match(
    /(?:my name is|call me|i go by|i'm called)\s+([A-Za-z][A-Za-z0-9_-]{1,24})/i
  );
  if (nameMatch && nameMatch[1]) {
    const nameVal = nameMatch[1].trim();
    const fact = `User's preferred name is ${nameVal}`;
    const existingName = existingMemories.find(
      (m) => m.category === "PROFILE" && /preferred name|name is/i.test(m.fact)
    );
    if (existingName) {
      updated_memories.push({
        id: existingName.id,
        new_fact: fact,
        category: "PROFILE",
        certainty: "CONFIRMED",
        importance: 5,
        keywords: ["name", nameVal.toLowerCase()],
      });
    } else {
      new_memories.push({
        category: "PROFILE",
        fact,
        certainty: "CONFIRMED",
        importance: 5,
        keywords: ["name", nameVal.toLowerCase()],
        confidence: 0.95,
      });
    }
  }

  // 2. Goal change / update detection (e.g. "I changed my mind, I'm now focusing on cybersecurity")
  const goalChangeMatch = clean.match(
    /(?:now focusing on|switched to|focusing on|instead i(?:'m| am) (?:doing|studying|pursuing)|changed my mind[^a-z]+(?:to|on)?\s*(?:i'm|i am)?\s*(?:now)?\s*(?:focusing on|studying|doing)?)\s+([^.,!?\n]{3,90})/i
  );
  if (goalChangeMatch && goalChangeMatch[1]) {
    const newFocus = goalChangeMatch[1].replace(/^(?:i'm|i am|now|to|on)\s+/i, "").trim();
    const existingGoal = existingMemories.find((m) => m.category === "GOAL");
    const fact = `Currently focusing on ${newFocus}`;
    if (existingGoal) {
      updated_memories.push({
        id: existingGoal.id,
        new_fact: fact,
        category: "GOAL",
        certainty: "CONFIRMED",
        importance: 5,
        keywords: extractKeywordsFromText(fact).split(",").filter(Boolean),
      });
    } else {
      new_memories.push({
        category: "GOAL",
        fact,
        certainty: "CONFIRMED",
        importance: 5,
        keywords: extractKeywordsFromText(fact).split(",").filter(Boolean),
        confidence: 0.9,
      });
    }
  } else {
    // 3. New Goal / Aspiration detection
    const aspirationMatch = clean.match(
      /(?:i might become|someday i want to|maybe one day i'll|i hope to become)\s+([^.,!?\n]{3,90})/i
    );
    if (aspirationMatch && aspirationMatch[1]) {
      const fact = `Aspires to ${aspirationMatch[1].trim()}`;
      new_memories.push({
        category: "GOAL",
        fact,
        certainty: "ASPIRATION",
        importance: 3,
        keywords: extractKeywordsFromText(fact).split(",").filter(Boolean),
        confidence: 0.8,
      });
    } else {
      const goalMatch = clean.match(
        /(?:i'm planning to study|planning to study|my goal is to|i want to study|i'm studying)\s+([^.,!?\n]{3,90})/i
      );
      if (goalMatch && goalMatch[1]) {
        const fact = `Planning to study / pursue ${goalMatch[1].trim()}`;
        new_memories.push({
          category: "GOAL",
          fact,
          certainty: "CONFIRMED",
          importance: 4,
          keywords: extractKeywordsFromText(fact).split(",").filter(Boolean),
          confidence: 0.9,
        });
      }
    }
  }

  // 4. Project detection
  const projectMatch = clean.match(
    /(?:working on a project|building a|launching a|starting a|my project is)\s+([^.,!?\n]{3,100})/i
  );
  if (projectMatch && projectMatch[1]) {
    const fact = `Working on ${projectMatch[1].trim()}`;
    new_memories.push({
      category: "PROJECT",
      fact,
      certainty: "CONFIRMED",
      importance: 4,
      keywords: extractKeywordsFromText(fact, ["project", "launch"]).split(",").filter(Boolean),
      confidence: 0.9,
    });
  }

  // 5. Communication preference detection
  const commPrefMatch = clean.match(
    /(?:i prefer|please keep|give me)\s+(short[^.,!?\n]{0,60}|direct[^.,!?\n]{0,60}|brief[^.,!?\n]{0,60}|detailed[^.,!?\n]{0,60})/i
  );
  if (commPrefMatch && commPrefMatch[1]) {
    const fact = `Prefers ${commPrefMatch[1].trim()} responses`;
    new_memories.push({
      category: "PREFERENCE",
      fact,
      certainty: "CONFIRMED",
      importance: 5,
      keywords: ["communication", "style", ...extractKeywordsFromText(fact).split(",").filter(Boolean)],
      confidence: 0.95,
    });
  } else if (lower.includes("i love ") || lower.includes("i like ") || lower.includes("my favorite ")) {
    const match = clean.match(/(?:i love|i like|my favorite)\s+([^.,!?\n]{2,80})/i);
    if (match && match[1]) {
      const fact = `Likes ${match[1].trim()}`;
      new_memories.push({
        category: "PREFERENCE",
        fact,
        certainty: "CONFIRMED",
        importance: 3,
        keywords: extractKeywordsFromText(fact).split(",").filter(Boolean),
        confidence: 0.88,
      });
    }
  }

  return { new_memories, updated_memories, superseded_ids };
}

/**
 * Intelligent Memory Extraction & Update Engine:
 * - Respects user.memoryEnabled privacy toggle
 * - Extracts structured memories across 6 categories with certainty & importance
 * - Updates existing memories cleanly (preserving previousFact) instead of duplicating
 * - Ignores fleeting states, jokes, sarcasm, hypotheticals, and sensitive credentials
 */
export function shouldSkipCrisisMemoryPersistence(text: string): boolean {
  const level = assessCrisisSignal(text).level;
  return level === "ACUTE" || level === "CONCERN";
}

/**
 * Detects whether a user turn explicitly corrects or clarifies a prior assumption/interpretation.
 * Strips quoted speech and ignores hypothetical framing to avoid false positives.
 */
export function isExplicitCorrectionMessage(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;

  // Strip quoted substrings (double quotes or single-quoted phrases, preserving contractions like don't)
  const unquoted = clean
    .replace(/"[^"\n]{3,}"/g, " ")
    .replace(/(?:^|[\s:,(])'[^'\n]{3,}'/g, " ")
    .trim();
  if (!unquoted) return false;

  if (/\b(hypothetically|imagine if|just kidding|jk|for example)\b/i.test(unquoted)) {
    return false;
  }

  return (
    /\b(?:that(?:'s| is) not what i meant|not what i meant|you misunderstood|you misinterpreted|let me (?:correct|clarify) that|to clarify what i (?:meant|said)|i never said i\b|i didn'?t say i\b|no,?\s+what i meant|what i actually meant|actually,?\s+(?:what )?i meant)\b/i.test(
      unquoted
    ) ||
    /\bi don'?t see\b[^.!?\n]{2,80}\bas (?:enemies|opposites|mutually exclusive|contradictory|a trade-?off|a balancing act)\b/i.test(
      unquoted
    )
  );
}

export async function syncUserMemories(params: {
  userId: string;
  userMessage: string;
  assistantReply: string;
  conversationId?: string | null;
}): Promise<void> {
  const { userId, userMessage, assistantReply, conversationId } = params;

  if (!userMessage?.trim() || containsSensitiveCredential(userMessage)) {
    return;
  }

  // Never persist ACUTE or CONCERN crisis disclosures into long-term UserMemory
  if (shouldSkipCrisisMemoryPersistence(userMessage)) {
    return;
  }

  // Check user's privacy setting
  const userSettings = await prisma.user.findUnique({
    where: { id: userId },
    select: { memoryEnabled: true },
  });
  if (userSettings && userSettings.memoryEnabled === false) {
    return;
  }

  // Fetch active non-QUIRK user memories (QUIRK rows are not updated here and would crowd out older goals/facts)
  const existingMemories = await prisma.userMemory.findMany({
    where: {
      userId,
      status: "ACTIVE",
      category: { not: MemoryCategory.QUIRK },
      OR: [{ keywords: null }, { keywords: { not: "__no_questions_constraint__" } }],
    },
    orderBy: [{ updatedAt: "desc" }, { importance: "desc" }],
    take: 100,
    select: { id: true, category: true, fact: true, certainty: true, importance: true },
  });

  const ai = getGenAIClient();
  let result: MemoryExtractionResult;

  if (!ai) {
    result = heuristicMemoryExtractor(userMessage, existingMemories);
  } else {
    try {
      const prompt = `You are the Advanced Conversational Memory Engine for BestieAI.
Analyze the user's latest message and extract ONLY genuinely useful, explicitly disclosed long-term information.

### STRICT PRIVACY & ACCURACY RULES (CRITICAL)
1. NEVER fabricate, guess, or assume hobbies, goals, preferences, or traits the user did not actually disclose.
2. NEVER store passwords, PINs, API keys, tokens, OTPs, or financial/security credentials.
3. IGNORE temporary momentary states ("I'm hungry right now", "just woke up"), jokes, sarcasm, or pure hypotheticals.
4. Distinguish certainty accurately:
   - "CONFIRMED": explicitly stated fact, name, active project, or clear preference ("I've been learning video editing", "I prefer short direct answers").
   - "ASPIRATION": uncertain future dream/intention ("I might become a professional filmmaker someday").
   - "OBSERVATION": subtle recurring pattern that is not yet explicitly confirmed.
5. Categories allowed:
   - PROFILE: preferred name, interests, hobbies, personal background explicitly shared
   - GOAL: academic, career, personal, or business goals
   - PROJECT: ongoing projects, builds, business launches, decisions, challenges, unfinished tasks
   - EPISODIC: significant life events, milestones, or notable experiences shared
   - PREFERENCE: how they want BestieAI to communicate/respond/explain, or strong personal likes/dislikes
   - CONTEXTUAL: short-term topic detail relevant mainly to this conversation
6. IMPORTANCE SCALE (1 to 5 integer — NEVER use 0-1 decimals):
   - 5: Core identity, major life goals, and explicit user corrections/clarifications to important personal facts or misunderstandings.
   - 4: Active goals, ongoing projects, and strong preferences.
   - 3: Moderately useful routines, episodic details, and general preferences.
   - 1-2: Minor or low-value conversational details.
7. USER AUTHORITY & CORRECTIONS (CRITICAL):
   - The user's own statements, clarifications, and corrections ALWAYS take precedence over assistant interpretations.
   - Never store a rejected assistant interpretation as an active fact.
   - If the user explicitly corrects or clarifies a prior understanding or memory, update that existing memory in updated_memories with is_correction: true, certainty: "CONFIRMED", and importance: 5 (or 4-5).
   - Set is_correction: true on a new_memories item ONLY if that specific item directly captures an explicit user correction/clarification of a prior misunderstanding (when no existing memory ID matched). Never set is_correction: true on unrelated facts, aspirations, or ordinary updates.
8. UPDATES OVER DUPLICATES:
   - If the user updates a previous goal, project, or preference (e.g. previously "Planning to study software engineering" -> now "Focusing on cybersecurity"), put it in updated_memories with the existing memory's ID so the old fact is cleanly replaced!
   - If an old memory is now completely untrue/cancelled and not replaced, put its ID in superseded_ids.
   - If nothing worth remembering was shared in this turn, return empty arrays.

### EXISTING ACTIVE MEMORIES
${
  existingMemories.length === 0
    ? "(None stored yet)"
    : existingMemories
        .map((m) => `ID: [${m.id}] [${m.category} | ${m.certainty}] "${m.fact}"`)
        .join("\n")
}

### LATEST TURN
User: "${userMessage}"
Assistant: "${assistantReply}"

Return valid JSON matching the schema.`;

      let extractedText: string | undefined;

      for (const model of CANDIDATE_MODELS) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              temperature: 0.1,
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
                          enum: ["PROFILE", "GOAL", "PROJECT", "EPISODIC", "PREFERENCE", "CONTEXTUAL"],
                        },
                        fact: { type: Type.STRING },
                        certainty: {
                          type: Type.STRING,
                          enum: ["CONFIRMED", "ASPIRATION", "OBSERVATION"],
                        },
                        importance: {
                          type: Type.NUMBER,
                          description: "Integer 1-5: 5=core identity/major life goals/explicit corrections, 4=active goals/projects/strong preferences, 3=moderate routines/episodic, 1-2=minor details. Never use 0-1 decimals.",
                        },
                        keywords: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        confidence: { type: Type.NUMBER },
                        is_correction: {
                          type: Type.BOOLEAN,
                          description: "True ONLY if this specific new memory directly captures an explicit user correction or clarification of a prior misunderstanding.",
                        },
                      },
                      required: ["category", "fact", "certainty", "importance", "keywords", "confidence"],
                    },
                  },
                  updated_memories: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        new_fact: { type: Type.STRING },
                        category: {
                          type: Type.STRING,
                          enum: ["PROFILE", "GOAL", "PROJECT", "EPISODIC", "PREFERENCE", "CONTEXTUAL"],
                        },
                        certainty: {
                          type: Type.STRING,
                          enum: ["CONFIRMED", "ASPIRATION", "OBSERVATION"],
                        },
                        importance: {
                          type: Type.NUMBER,
                          description: "Integer 1-5: 5=core identity/major life goals/explicit corrections, 4=active goals/projects/strong preferences, 3=moderate routines/episodic, 1-2=minor details.",
                        },
                        keywords: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        is_correction: {
                          type: Type.BOOLEAN,
                          description: "True ONLY if this specific update reflects an explicit user correction or clarification of a prior misunderstanding.",
                        },
                      },
                      required: ["id", "new_fact"],
                    },
                  },
                  superseded_ids: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ["new_memories", "updated_memories", "superseded_ids"],
              },
            },
          });

          if (response.text) {
            extractedText = response.text;
            break;
          }
        } catch (err: any) {
          const status = err?.status || err?.code;
          if (status === 429 || status === 503 || status === 404) continue;
        }
      }

      if (extractedText) {
        result = JSON.parse(extractedText) as MemoryExtractionResult;
      } else {
        result = heuristicMemoryExtractor(userMessage, existingMemories);
      }
    } catch {
      result = heuristicMemoryExtractor(userMessage, existingMemories);
    }
  }

  await applyMemoryExtractionResult({
    userId,
    userMessage,
    conversationId,
    existingMemories,
    result,
  });
}

export interface ExistingMemorySnapshot {
  id: string;
  category: string;
  fact: string;
  certainty: string;
  importance: number;
}

export async function applyMemoryExtractionResult(params: {
  userId: string;
  userMessage: string;
  conversationId?: string | null;
  existingMemories: ExistingMemorySnapshot[];
  result: MemoryExtractionResult;
  db?: Pick<typeof prisma, "userMemory">;
}): Promise<void> {
  const { userId, userMessage, conversationId, existingMemories, result, db = prisma } = params;
  const turnHasCorrectionCue = isExplicitCorrectionMessage(userMessage);

  // 1. Mark superseded memories (preserves history in DB while excluding from active retrieval)
  if (Array.isArray(result.superseded_ids) && result.superseded_ids.length > 0) {
    await db.userMemory.updateMany({
      where: {
        id: { in: result.superseded_ids },
        userId,
      },
      data: { status: "SUPERSEDED" },
    });
  }

  // 2. Apply in-place updates (preserving previousFact for historical context)
  if (Array.isArray(result.updated_memories) && result.updated_memories.length > 0) {
    for (const upd of result.updated_memories) {
      const cleanNewFact = (upd.new_fact || "").trim();
      if (!upd.id || cleanNewFact.length < 4 || containsSensitiveCredential(cleanNewFact)) continue;

      const existing = existingMemories.find((m) => m.id === upd.id);
      if (!existing) continue;

      const cat = upd.category
        ? MemoryCategory[upd.category as keyof typeof MemoryCategory] || undefined
        : undefined;
      const keywords = extractKeywordsFromText(cleanNewFact, upd.keywords || []);
      const relatedToCorrectionTurn =
        turnHasCorrectionCue &&
        tokenOverlapRatio(existing.fact, userMessage) >= 0.25;
      const isCorrection =
        typeof upd.is_correction === "boolean"
          ? upd.is_correction
          : relatedToCorrectionTurn;
      const parsedUpdImportance =
        typeof upd.importance === "number"
          ? Math.max(1, Math.min(5, Math.round(upd.importance)))
          : undefined;
      const resolvedImportance = isCorrection
        ? Math.max(existing.importance ?? 1, parsedUpdImportance ?? 1, 4)
        : parsedUpdImportance;

      await db.userMemory.updateMany({
        where: { id: upd.id, userId },
        data: {
          fact: cleanNewFact,
          previousFact: existing.fact !== cleanNewFact ? existing.fact : undefined,
          ...(cat ? { category: cat } : {}),
          ...(upd.certainty ? { certainty: upd.certainty } : isCorrection ? { certainty: "CONFIRMED" } : {}),
          ...(typeof resolvedImportance === "number" ? { importance: resolvedImportance } : {}),
          keywords,
          status: "ACTIVE",
        },
      });
    }
  }

  // 3. Insert new memories (with semantic deduplication & privacy check)
  if (Array.isArray(result.new_memories) && result.new_memories.length > 0) {
    for (const mem of result.new_memories) {
      const cleanFact = (mem.fact || "").trim();
      if (cleanFact.length < 4 || containsSensitiveCredential(cleanFact)) continue;

      // Check for exact or semantic overlap duplicate in same category (update instead of duplicating!)
      const nearMatch = existingMemories.find(
        (ex) =>
          ex.fact.toLowerCase() === cleanFact.toLowerCase() ||
          (ex.category === mem.category && tokenOverlapRatio(ex.fact, cleanFact) >= 0.55)
      );

      const cat =
        MemoryCategory[mem.category as keyof typeof MemoryCategory] || MemoryCategory.PREFERENCE;
      const certainty: MemoryCertainty =
        mem.certainty === "ASPIRATION" || mem.certainty === "OBSERVATION"
          ? mem.certainty
          : "CONFIRMED";
      const importance = Math.max(1, Math.min(5, Math.round(mem.importance || 3)));
      const keywords = extractKeywordsFromText(cleanFact, mem.keywords || []);

      if (nearMatch) {
        if (nearMatch.fact.toLowerCase() !== cleanFact.toLowerCase()) {
          const nearMatchRelatedCorrection =
            turnHasCorrectionCue && tokenOverlapRatio(nearMatch.fact, userMessage) >= 0.15;
          const isNearMatchCorrection = Boolean(mem.is_correction) || nearMatchRelatedCorrection;
          const resolvedImportance = isNearMatchCorrection
            ? Math.max(nearMatch.importance ?? 1, importance, 4)
            : importance;
          await db.userMemory.updateMany({
            where: { id: nearMatch.id, userId },
            data: {
              fact: cleanFact,
              previousFact: nearMatch.fact,
              certainty: isNearMatchCorrection ? "CONFIRMED" : certainty,
              importance: resolvedImportance,
              keywords,
            },
          });
        }
        continue;
      }

      // Only elevate brand-new memories when per-item is_correction is explicitly true
      const isNewCorrection = Boolean(mem.is_correction);
      const resolvedNewImportance = isNewCorrection ? Math.max(importance, 4) : importance;
      const created = await db.userMemory.create({
        data: {
          userId,
          category: cat,
          fact: cleanFact,
          certainty: isNewCorrection ? "CONFIRMED" : certainty,
          status: "ACTIVE",
          importance: resolvedNewImportance,
          keywords,
          sourceConversationId: cat === MemoryCategory.CONTEXTUAL ? conversationId || null : null,
          confidence: Math.max(0.1, Math.min(1.0, mem.confidence || 0.9)),
        },
      });
      existingMemories.push({
        id: created.id,
        category: created.category,
        fact: created.fact,
        certainty: created.certainty,
        importance: created.importance,
      });
    }
  }
}

/**
 * Backward-compatible entrypoint used by brain/index.ts.
 */
export async function extractAndSyncMemories(params: {
  prisma?: any;
  userId: string;
  userMessage: string;
  assistantReply: string;
  conversationId?: string | null;
}) {
  if (shouldSkipCrisisMemoryPersistence(params.userMessage)) {
    return;
  }

  await syncUserMemories({
    userId: params.userId,
    userMessage: params.userMessage,
    assistantReply: params.assistantReply,
    conversationId: params.conversationId,
  });

  await updateUserStyleProfile(params.userId, params.userMessage);
}

/**
 * Summarizes this specific user's texting style (slang, message length, greeting style, vibe)
 * and stores it on User.styleSummary for that user only.
 */
export async function updateUserStyleProfile(userId: string, latestMessage: string) {
  try {
    if (shouldSkipCrisisMemoryPersistence(latestMessage)) return;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { styleSummary: true, memoryEnabled: true },
    });
    if (user && user.memoryEnabled === false) return;

    const recentUserMsgs = await prisma.message.findMany({
      where: { userId, role: "user" },
      orderBy: { timestamp: "desc" },
      take: 10,
      select: { content: true },
    });

    if (recentUserMsgs.length < 2) return;
    if (recentUserMsgs.length > 3 && recentUserMsgs.length % 4 !== 0) return;

    const ai = getGenAIClient();
    if (!ai) return;

    const sampleTexts = recentUserMsgs
      .map((m) => m.content)
      .reverse()
      .concat(latestMessage)
      .slice(-10)
      .join("\n- ");

    const prompt = `Summarize ONLY this user's observable texting style in 1-2 short sentences (max 45 words) so their AI bestie can match their vibe. Do not invent traits not visible in their texts.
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
