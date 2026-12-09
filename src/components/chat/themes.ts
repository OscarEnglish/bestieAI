export type ChatThemeId = "midnight" | "sunset" | "ocean" | "charcoal";

export interface ChatThemeConfig {
  id: ChatThemeId;
  name: string;
  swatch: string;
  shellBg: string;
  mainBg: string;
  ambientStyle?: React.CSSProperties;
  barBg: string;
  userBubble: string;
  aiBubble: string;
  inputBg: string;
}

export const CHAT_THEMES: Record<ChatThemeId, ChatThemeConfig> = {
  midnight: {
    id: "midnight",
    name: "Midnight Glow",
    swatch: "from-indigo-500 to-emerald-500",
    shellBg: "bg-[#0f172a]",
    mainBg: "bg-gradient-to-br from-[#0f172a] via-[#131c31] to-[#0d2426]",
    ambientStyle: {
      backgroundImage:
        "radial-gradient(circle at 18% 18%, rgba(16, 185, 129, 0.13), transparent 45%), radial-gradient(circle at 82% 78%, rgba(99, 102, 241, 0.15), transparent 45%)",
    },
    barBg: "bg-[#0f172a]/85 backdrop-blur-md",
    userBubble: "bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md",
    aiBubble: "bg-white/[0.06] border border-white/10 rounded-2xl px-4 py-3 backdrop-blur-sm",
    inputBg: "bg-white/[0.08] border-white/15 focus-within:border-emerald-400/60",
  },
  sunset: {
    id: "sunset",
    name: "Sunset Dusk",
    swatch: "from-rose-500 to-amber-500",
    shellBg: "bg-[#1f1024]",
    mainBg: "bg-gradient-to-br from-[#1f1024] via-[#271329] to-[#2c1618]",
    ambientStyle: {
      backgroundImage:
        "radial-gradient(circle at 20% 20%, rgba(244, 63, 94, 0.14), transparent 45%), radial-gradient(circle at 80% 75%, rgba(245, 158, 11, 0.12), transparent 45%)",
    },
    barBg: "bg-[#1f1024]/85 backdrop-blur-md",
    userBubble: "bg-gradient-to-br from-rose-600 to-amber-600 text-white shadow-md",
    aiBubble: "bg-white/[0.06] border border-rose-200/10 rounded-2xl px-4 py-3 backdrop-blur-sm",
    inputBg: "bg-white/[0.08] border-rose-200/15 focus-within:border-rose-400/60",
  },
  ocean: {
    id: "ocean",
    name: "Ocean Depth",
    swatch: "from-cyan-500 to-blue-600",
    shellBg: "bg-[#081c24]",
    mainBg: "bg-gradient-to-br from-[#081c24] via-[#0b2733] to-[#0d3338]",
    ambientStyle: {
      backgroundImage:
        "radial-gradient(circle at 22% 20%, rgba(6, 182, 212, 0.14), transparent 45%), radial-gradient(circle at 78% 80%, rgba(59, 130, 246, 0.13), transparent 45%)",
    },
    barBg: "bg-[#081c24]/85 backdrop-blur-md",
    userBubble: "bg-gradient-to-br from-cyan-600 to-sky-700 text-white shadow-md",
    aiBubble: "bg-white/[0.06] border border-cyan-200/10 rounded-2xl px-4 py-3 backdrop-blur-sm",
    inputBg: "bg-white/[0.08] border-cyan-200/15 focus-within:border-cyan-400/60",
  },
  charcoal: {
    id: "charcoal",
    name: "Clean Charcoal",
    swatch: "from-zinc-600 to-zinc-800",
    shellBg: "bg-[#171717]",
    mainBg: "bg-[#171717]",
    barBg: "bg-[#171717]/90 backdrop-blur-md",
    userBubble: "bg-[#2f2f2f] text-zinc-100 shadow-sm",
    aiBubble: "bg-transparent",
    inputBg: "bg-[#242424] border-white/10 focus-within:border-white/25",
  },
};

/**
 * Converts a Unicode emoji to a crisp Twemoji SVG URL (modern flat/colorful style on Windows 10).
 * Falls back cleanly to native text if image fails to load.
 */
export function emojiToTwemojiUrl(emoji: string): string {
  const codePoints: string[] = [];
  for (const char of emoji) {
    const cp = char.codePointAt(0);
    if (cp !== undefined && cp !== 0xfe0f) {
      codePoints.push(cp.toString(16));
    }
  }
  return `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/${codePoints.join("-")}.svg`;
}
