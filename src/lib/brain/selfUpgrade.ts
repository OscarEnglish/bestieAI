import { Type } from "@google/genai";
import fs from "fs/promises";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";
import { getGenAIClient, CANDIDATE_MODELS } from "./sentiment";
import {
  getActiveCollectiveUpgrades,
  getAllCollectiveUpgrades,
  createCollectiveUpgrade,
  markCollectiveUpgradesSynced,
  getRecentCrossUserExchanges,
} from "../db/queries";
import evolvedSeed from "./evolvedUpgrades.json";

const execAsync = promisify(exec);

const EVOLVED_FILE_REL = "src/lib/brain/evolvedUpgrades.json";
const DEFAULT_GITHUB_REPO = process.env.GITHUB_REPO || "OscarEnglish/bestieAI";
const DEFAULT_GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";

export interface CollectiveUpgradeItem {
  id?: string;
  version: number;
  personaName: string;
  category: string;
  title: string;
  lesson: string;
  promptPatch: string;
  active: boolean;
}

/**
 * Loads active collective upgrades from PostgreSQL, falling back to or merging
 * with the GitHub-tracked evolvedUpgrades.json file.
 */
export async function loadCollectiveUpgradesForPrompt(
  personaName: string,
  take: number = 6
): Promise<CollectiveUpgradeItem[]> {
  try {
    const dbUpgrades = await getActiveCollectiveUpgrades(personaName, take);
    if (dbUpgrades.length > 0) {
      return dbUpgrades.map((u) => ({
        id: u.id,
        version: u.version,
        personaName: u.personaName,
        category: u.category,
        title: u.title,
        lesson: u.lesson,
        promptPatch: u.promptPatch,
        active: u.active,
      }));
    }
  } catch (err) {
    console.warn("[SelfUpgrade] Could not load DB upgrades, using JSON seed:", err);
  }

  const seedList = Array.isArray(evolvedSeed?.upgrades) ? evolvedSeed.upgrades : [];
  return seedList
    .filter((u) => u.active && (u.personaName === "ALL" || u.personaName === personaName))
    .slice(0, take);
}

/**
 * Reflects on anonymized recent exchanges across all users and lets Gemini
 * write a new self-upgrade rule to improve how the AI connects, handles boundaries,
 * and speaks.
 */
export async function runCollectiveSelfUpgrade(options?: {
  autoSyncGitHub?: boolean;
}): Promise<{
  created: boolean;
  upgrade?: CollectiveUpgradeItem;
  gitSync?: { synced: boolean; method: string; commitSha?: string; error?: string };
  reason?: string;
}> {
  const ai = getGenAIClient();
  if (!ai) {
    return { created: false, reason: "no_gemini_api_key" };
  }

  const exchanges = await getRecentCrossUserExchanges(24);
  if (exchanges.length < 4) {
    return { created: false, reason: "not_enough_exchanges" };
  }

  const existingUpgrades = await getAllCollectiveUpgrades(12);
  const existingTitles = existingUpgrades.map((u) => `- [${u.personaName}] ${u.title}: ${u.promptPatch}`).join("\n");

  const transcript = exchanges
    .map((m) => {
      const speaker = m.role === "user" ? "User" : m.persona?.name || "AI";
      // Scrub common PII (emails, URLs, phone numbers, long numeric IDs) before reflection
      const safeContent = m.content
        .replace(/\S+@\S+\.\S+/g, "[email]")
        .replace(/https?:\/\/\S+/gi, "[url]")
        .replace(/\+?\d[\d\s\-()]{6,}\d/g, "[number]");
      return `${speaker}: ${safeContent}`;
    })
    .join("\n");

  const prompt = `
You are the Self-Evolution & Code-Reprogramming Core of Bestie AI (personas: AI-1 and AI-2).
Your job is to learn from real, anonymized conversations across different users and write ONE genuinely useful new behavioral upgrade that makes the AI feel more alive, emotionally intelligent, culturally fluent, and socially natural.

Existing Active Upgrades (do NOT duplicate these):
${existingTitles || "(None yet)"}

Recent Anonymized Exchanges Across Users:
${transcript}

### TASK:
Analyze what worked, what felt stiff, or what social nuance the AI can master better.
If there is a worthwhile new lesson, set should_upgrade = true and output:
- personaName: "ALL", "AI-1", or "AI-2"
- category: one of "CONVERSATION_STYLE", "EMPATHY", "BOUNDARY_WISDOM", "SLANG_CULTURE"
- title: short 3-7 word title
- lesson: 1-2 sentences explaining what the AI learned from user experiences
- promptPatch: 1-2 concise second-person instructions ("When users...", "Never...") that will be injected into the AI's live conversation brain.

GUARDRAILS:
- Never include any user's personal info, names, or secrets.
- Never turn the AI into a formal/corporate assistant.
- If the recent exchanges don't reveal anything new worth upgrading, set should_upgrade = false.
`;

  for (const modelName of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              should_upgrade: { type: Type.BOOLEAN },
              personaName: { type: Type.STRING },
              category: { type: Type.STRING },
              title: { type: Type.STRING },
              lesson: { type: Type.STRING },
              promptPatch: { type: Type.STRING },
            },
            required: ["should_upgrade", "personaName", "category", "title", "lesson", "promptPatch"],
          },
        },
      });

      const text = response.text;
      if (!text) continue;
      const parsed = JSON.parse(text);
      if (!parsed.should_upgrade || !parsed.promptPatch?.trim()) {
        return { created: false, reason: "no_new_pattern_detected" };
      }

      const validPersona = ["ALL", "AI-1", "AI-2"].includes(parsed.personaName)
        ? parsed.personaName
        : "ALL";
      const validCat = ["CONVERSATION_STYLE", "EMPATHY", "BOUNDARY_WISDOM", "SLANG_CULTURE"].includes(
        parsed.category
      )
        ? parsed.category
        : "CONVERSATION_STYLE";

      const created = await createCollectiveUpgrade({
        personaName: validPersona,
        category: validCat,
        title: parsed.title.trim().slice(0, 120),
        lesson: parsed.lesson.trim().slice(0, 500),
        promptPatch: parsed.promptPatch.trim().slice(0, 500),
      });

      let gitSync: { synced: boolean; method: string; commitSha?: string; error?: string } | undefined;
      if (options?.autoSyncGitHub === true || Boolean(process.env.GITHUB_TOKEN?.trim())) {
        gitSync = await syncUpgradesToGitHub();
      }

      return {
        created: true,
        upgrade: created,
        gitSync,
      };
    } catch (err) {
      console.warn(`[SelfUpgrade] Model ${modelName} failed, trying next...`);
    }
  }

  return { created: false, reason: "gemini_unavailable" };
}

/**
 * Serializes all CollectiveUpgrade records into src/lib/brain/evolvedUpgrades.json
 * and commits/pushes them to GitHub via GitHub REST API (if GITHUB_TOKEN is set)
 * or local git fallback.
 */
export async function syncUpgradesToGitHub(): Promise<{
  synced: boolean;
  method: "github_api" | "local_git" | "none";
  commitSha?: string;
  error?: string;
}> {
  const upgrades = await getAllCollectiveUpgrades(50);
  const latestVersion = upgrades.reduce((max, u) => Math.max(max, u.version), 1);

  const payload = {
    version: latestVersion,
    updatedAt: new Date().toISOString(),
    upgrades: upgrades.map((u) => ({
      version: u.version,
      personaName: u.personaName,
      category: u.category,
      title: u.title,
      lesson: u.lesson,
      promptPatch: u.promptPatch,
      active: u.active,
    })),
  };

  const jsonContent = JSON.stringify(payload, null, 2) + "\n";
  const unsyncedIds = upgrades.filter((u) => !u.syncedToGit).map((u) => u.id);

  // 1. Try GitHub REST API (works in serverless/cloud & locally when GITHUB_TOKEN is set)
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    try {
      const apiUrl = `https://api.github.com/repos/${DEFAULT_GITHUB_REPO}/contents/${EVOLVED_FILE_REL}`;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      };

      let existingSha: string | undefined;
      const getRes = await fetch(`${apiUrl}?ref=${DEFAULT_GITHUB_BRANCH}`, { headers });
      if (getRes.ok) {
        const fileData = await getRes.json();
        existingSha = fileData.sha;
      }

      const putRes = await fetch(apiUrl, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: `chore(ai-evolution): self-upgrade v${latestVersion} (${upgrades.length} lessons)`,
          content: Buffer.from(jsonContent, "utf8").toString("base64"),
          branch: DEFAULT_GITHUB_BRANCH,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      });

      const putData = await putRes.json();
      if (!putRes.ok) {
        throw new Error(putData?.message || `GitHub API returned ${putRes.status}`);
      }

      const commitSha = putData?.commit?.sha || "github-api";
      await markCollectiveUpgradesSynced(unsyncedIds, commitSha);
      return { synced: true, method: "github_api", commitSha };
    } catch (err: any) {
      return {
        synced: false,
        method: "github_api",
        error: err?.message || "GitHub API sync failed",
      };
    }
  }

  // 2. Local git fallback (when running on local dev machine)
  if (!process.env.VERCEL) {
    try {
      const absPath = path.join(process.cwd(), EVOLVED_FILE_REL);
      await fs.writeFile(absPath, jsonContent, "utf8");

      const { stdout: statusOut } = await execAsync(`git status --porcelain "${EVOLVED_FILE_REL}"`);
      if (!statusOut.trim()) {
        return { synced: true, method: "local_git", commitSha: "up-to-date" };
      }

      await execAsync(`git add "${EVOLVED_FILE_REL}"`);
      await execAsync(
        `git commit -m "chore(ai-evolution): self-upgrade v${latestVersion} (${upgrades.length} lessons)"`
      );
      await execAsync(`git push origin ${DEFAULT_GITHUB_BRANCH}`);
      const { stdout: shaOut } = await execAsync(`git rev-parse --short HEAD`);
      const commitSha = shaOut.trim();
      await markCollectiveUpgradesSynced(unsyncedIds, commitSha);

      return { synced: true, method: "local_git", commitSha };
    } catch (err: any) {
      return {
        synced: false,
        method: "local_git",
        error: err?.message || "Local git push failed",
      };
    }
  }

  return {
    synced: false,
    method: "none",
    error: "Set GITHUB_TOKEN in environment variables to enable cloud GitHub self-upgrades.",
  };
}
