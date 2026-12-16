export type AiAvatarId = "teddy" | "car" | "sky" | "money" | "boy" | "girl" | "bot";

export const AI_AVATARS: Record<
  AiAvatarId,
  { emoji: string; label: string; bg: string }
> = {
  teddy: { emoji: "🧸", label: "Teddy", bg: "from-amber-500 to-orange-600" },
  car: { emoji: "🏎️", label: "Whip", bg: "from-red-500 to-rose-700" },
  sky: { emoji: "🌌", label: "Sky", bg: "from-indigo-500 to-cyan-600" },
  money: { emoji: "🤑", label: "Money", bg: "from-emerald-500 to-green-700" },
  boy: { emoji: "😎", label: "Boyish", bg: "from-sky-500 to-blue-700" },
  girl: { emoji: "✨", label: "Girlish", bg: "from-pink-500 to-purple-600" },
  bot: { emoji: "🤖", label: "Bot", bg: "from-slate-600 to-zinc-800" },
};
