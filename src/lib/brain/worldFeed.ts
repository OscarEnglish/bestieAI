import { FlagColor } from "@prisma/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  saveWorldContext,
  seedOrganicDynamicBoundary,
} from "../db/queries";
import { getGenAIClient, CANDIDATE_MODELS } from "./sentiment";

export interface WorldTopicDraft {
  topic: string;
  summary: string;
  personaTake: string;
  culturalTrigger?: string | null;
  triggerSeverity?: "YELLOW" | "ORANGE" | null;
}

export interface WorldSyncResult {
  personaId: string;
  personaName: string;
  contexts: Array<{
    id: string;
    topic: string;
    summary: string;
    personaTake: string;
    culturalTrigger: string | null;
    createdAt: Date;
  }>;
  seededBoundaries: Array<{
    id: string;
    topic: string;
    flag_color: FlagColor;
  }>;
  usedLiveSearch: boolean;
}

/**
 * Safely extracts a JSON array from a grounded Gemini response string.
 */
function parseJsonArrayFromText(raw: string): WorldTopicDraft[] | null {
  try {
    const cleaned = raw
      .replace(/```json\s*/gi, "")
      .replace(/```\s*/g, "")
      .trim();
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start === -1 || end === -1 || end <= start) return null;
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((item) => item && typeof item.topic === "string" && typeof item.summary === "string")
      .slice(0, 3);
  } catch {
    return null;
  }
}

/**
 * Sector 2 — World Ingestion Engine: syncPersonaWorldContext
 * Uses @google/genai with Grounding with Google Search (tools: [{ googleSearch: {} }])
 * to ingest 2-3 current trending topics / social debates grounded in Nigerian & global youth culture,
 * generates the persona's authentic take, and optionally seeds organic YELLOW/ORANGE boundaries.
 */
export async function syncPersonaWorldContext(
  personaId?: string,
  userId?: string
): Promise<WorldSyncResult> {
  const user = await getOrCreateDefaultUser(userId);
  const persona = await getPersonaByIdOrName(personaId);
  const relationship = await getRelationshipWithDetails(user.id, persona.id);

  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const prompt = `
Today is ${today}. Search the web for 2 or 3 current trending topics, pop culture moments, tech news, or relatable everyday social debates right now (especially grounded in Nigerian & global youth culture).

Then write how "${persona.name}" (Temperament: "${persona.temperament}") genuinely feels about each topic.
- If this persona is warm/empathetic, react with heart and relatable warmth.
- If this persona is sarcastic/dry, react with witty banter and dry humor.
- If one of the topics surfaces a relatable social pet peeve (like people hating being ghosted, fake friends, or loud chewing/dismissiveness), include "culturalTrigger" (short 2-4 word topic name) and "triggerSeverity" ("YELLOW" or "ORANGE"); otherwise set them to null.

Respond ONLY with a valid JSON array of 2-3 objects:
[
  {
    "topic": "Short punchy title",
    "summary": "1-2 sentence objective summary of what is trending today",
    "personaTake": "1-2 sentence reaction in ${persona.name}'s authentic voice",
    "culturalTrigger": null,
    "triggerSeverity": null
  }
]
`;

  let drafts: WorldTopicDraft[] | null = null;
  let usedLiveSearch = false;

  const ai = getGenAIClient();
  if (ai) {
    for (const modelName of CANDIDATE_MODELS) {
      try {
        const res = await ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          config: {
            tools: [{ googleSearch: {} }],
            temperature: 0.7,
          },
        });
        if (res.text) {
          const parsed = parseJsonArrayFromText(res.text);
          if (parsed && parsed.length > 0) {
            drafts = parsed;
            usedLiveSearch = true;
            break;
          }
        }
      } catch (err) {
        console.warn(`World sync attempt with ${modelName} failed, trying next candidate...`);
      }
    }
  }

  // Graceful fallback if offline or search unavailable
  if (!drafts || drafts.length === 0) {
    const isAI2 = persona.name === "AI-2";
    drafts = [
      {
        topic: "Late-Night Ghosting Culture",
        summary:
          "Young people online are debating whether leaving someone on 'read' for days without a heads-up counts as disrespect or just protecting peace.",
        personaTake: isAI2
          ? "Leave me on read for 48 hours and then reply 'sorry just saw this'—yeah, okay, we both know you were glued to your phone."
          : "Honestly, a quick 'busy today, talk later' takes two seconds. Leaving people hanging in silence just stings.",
        culturalTrigger: "Ghosting & Left on Read",
        triggerSeverity: "YELLOW",
      },
      {
        topic: "AI Study Tools vs. Real Understanding",
        summary:
          "Students everywhere are arguing about using AI to speed through assignments while still trying to actually learn the material.",
        personaTake: isAI2
          ? "Copy-pasting an assignment without reading it is wild until the exam hall humbles everybody."
          : "Using tools to understand tough topics faster is smart, as long as you still own the knowledge yourself!",
        culturalTrigger: null,
        triggerSeverity: null,
      },
    ];
  }

  const savedContexts = [];
  const seededBoundaries = [];

  for (const item of drafts) {
    const saved = await saveWorldContext({
      personaId: persona.id,
      topic: item.topic,
      summary: item.summary,
      personaTake: item.personaTake,
      culturalTrigger: item.culturalTrigger ?? null,
    });
    savedContexts.push(saved);

    if (item.culturalTrigger && item.culturalTrigger.trim().length > 2) {
      const flagColor =
        item.triggerSeverity === "ORANGE" ? FlagColor.ORANGE : FlagColor.YELLOW;
      const seeded = await seedOrganicDynamicBoundary(
        relationship.id,
        item.culturalTrigger.trim(),
        flagColor,
        `Organically absorbed from world topic: ${item.topic}`
      );
      if (seeded) {
        seededBoundaries.push({
          id: seeded.id,
          topic: seeded.topic,
          flag_color: seeded.flag_color,
        });
      }
    }
  }

  return {
    personaId: persona.id,
    personaName: persona.name,
    contexts: savedContexts,
    seededBoundaries,
    usedLiveSearch,
  };
}
