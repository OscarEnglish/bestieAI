export interface StreakRecord {
  count: number;
  lastDate: string; // Local YYYY-MM-DD
}

const TIER_RANK: Record<string, number> = {
  stranger: 0,
  acquaintance: 1,
  "casual friend": 2,
  "close friend": 3,
  bestie: 4,
  soulmate: 5,
};

export function isTierLevelUp(prevTier: string | null, nextTier: string | null): boolean {
  if (!prevTier || !nextTier) return false;
  const p = TIER_RANK[prevTier.trim().toLowerCase()];
  const n = TIER_RANK[nextTier.trim().toLowerCase()];
  if (typeof p !== "number" || typeof n !== "number") return false;
  return n > p;
}

function getLocalDateKey(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function storageKey(personaId?: string | null): string {
  return `bestie_streak_v1_${personaId || "default"}`;
}

export function readDailyStreak(personaId?: string | null): number {
  try {
    const raw = localStorage.getItem(storageKey(personaId));
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<StreakRecord>;
    if (typeof parsed?.count !== "number" || typeof parsed?.lastDate !== "string") return 0;
    const today = getLocalDateKey(0);
    const yesterday = getLocalDateKey(-1);
    if (parsed.lastDate === today || parsed.lastDate === yesterday) {
      return Math.max(0, parsed.count);
    }
    return 0;
  } catch {
    return 0;
  }
}

export function recordDailyStreak(
  personaId?: string | null
): { count: number; incremented: boolean } {
  const today = getLocalDateKey(0);
  const yesterday = getLocalDateKey(-1);
  let nextCount = 1;
  let incremented = false;

  try {
    const raw = localStorage.getItem(storageKey(personaId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StreakRecord>;
      if (parsed.lastDate === today && typeof parsed.count === "number") {
        return { count: Math.max(1, parsed.count), incremented: false };
      }
      if (parsed.lastDate === yesterday && typeof parsed.count === "number") {
        nextCount = Math.max(1, parsed.count) + 1;
        incremented = true;
      }
    }
    localStorage.setItem(
      storageKey(personaId),
      JSON.stringify({ count: nextCount, lastDate: today } satisfies StreakRecord)
    );
  } catch {}

  return { count: nextCount, incremented };
}
