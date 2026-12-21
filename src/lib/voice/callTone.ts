export type CallTone =
  | "neutral"
  | "happy"
  | "laughing"
  | "thinking"
  | "sad"
  | "angry"
  | "serious";

export interface EdgeToneProsody {
  rate: string;
  pitch: string;
  browserRate: number;
  browserPitch: number;
}

const TONE_MAP: Record<CallTone, EdgeToneProsody> = {
  neutral: { rate: "+0%", pitch: "+0Hz", browserRate: 1.0, browserPitch: 1.0 },
  happy: { rate: "+9%", pitch: "+7Hz", browserRate: 1.08, browserPitch: 1.1 },
  laughing: { rate: "+12%", pitch: "+10Hz", browserRate: 1.12, browserPitch: 1.16 },
  thinking: { rate: "-7%", pitch: "-2Hz", browserRate: 0.94, browserPitch: 0.96 },
  sad: { rate: "-12%", pitch: "-7Hz", browserRate: 0.88, browserPitch: 0.88 },
  angry: { rate: "+7%", pitch: "-5Hz", browserRate: 1.06, browserPitch: 0.9 },
  serious: { rate: "-5%", pitch: "-5Hz", browserRate: 0.95, browserPitch: 0.92 },
};

export function normalizeCallTone(raw?: string | null): CallTone {
  const val = (raw || "").trim().toLowerCase();
  if (val in TONE_MAP) return val as CallTone;
  if (/laugh|giggle|haha|funny/.test(val)) return "laughing";
  if (/excit|joy|cheer|hyped/.test(val)) return "happy";
  if (/hmm|ponder|curious|wonder/.test(val)) return "thinking";
  if (/hurt|down|upset|sorrow/.test(val)) return "sad";
  if (/mad|annoy|frustrat|firm/.test(val)) return "angry";
  if (/calm|deep|focus|stern/.test(val)) return "serious";
  return "neutral";
}

export function getToneProsody(tone?: string | null): EdgeToneProsody {
  return TONE_MAP[normalizeCallTone(tone)];
}
