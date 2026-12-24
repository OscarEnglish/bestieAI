export type RingtoneId = "classic" | "chime" | "afro" | "urgent";

export interface RingtoneOption {
  id: RingtoneId;
  label: string;
}

export const RINGTONES: RingtoneOption[] = [
  { id: "classic", label: "Classic Phone Ring" },
  { id: "chime", label: "Twin Chime" },
  { id: "afro", label: "Afro Marimba" },
  { id: "urgent", label: "Urgent Pulse" },
];

export const RINGTONE_STORAGE_KEY = "bestie_ringtone_v1";

export function getSavedRingtone(): RingtoneId {
  try {
    const val = localStorage.getItem(RINGTONE_STORAGE_KEY);
    if (val === "classic" || val === "chime" || val === "afro" || val === "urgent") {
      return val;
    }
  } catch {}
  return "classic";
}

export function saveRingtone(id: RingtoneId): void {
  try {
    localStorage.setItem(RINGTONE_STORAGE_KEY, id);
  } catch {}
}

/**
 * Plays one loud, compressor-leveled ringtone burst on the provided AudioContext.
 */
export function playRingtoneBurst(audioCtx: AudioContext, id: RingtoneId): void {
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  const now = audioCtx.currentTime;
  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-16, now);
  compressor.ratio.setValueAtTime(8, now);
  compressor.connect(audioCtx.destination);

  if (id === "classic") {
    // Classic UK/WhatsApp-style dual-tone ring: two 0.38s bursts
    const bursts = [0.0, 0.56];
    for (const start of bursts) {
      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc1.type = "sine";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(400, now + start);
      osc2.frequency.setValueAtTime(450, now + start);
      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.95, now + start + 0.02);
      gain.gain.setValueAtTime(0.95, now + start + 0.34);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + 0.38);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(compressor);
      osc1.start(now + start);
      osc2.start(now + start);
      osc1.stop(now + start + 0.4);
      osc2.stop(now + start + 0.4);
    }
    return;
  }

  if (id === "afro") {
    // Warm pentatonic marimba bounce
    const notes = [
      { start: 0.0, dur: 0.16, freq: 523.25 }, // C5
      { start: 0.16, dur: 0.16, freq: 659.25 }, // E5
      { start: 0.32, dur: 0.16, freq: 783.99 }, // G5
      { start: 0.5, dur: 0.24, freq: 880.0 }, // A5
      { start: 0.78, dur: 0.24, freq: 659.25 }, // E5
    ];
    for (const n of notes) {
      const osc = audioCtx.createOscillator();
      const overtone = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      overtone.type = "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      overtone.frequency.setValueAtTime(n.freq * 2, now + n.start);
      gain.gain.setValueAtTime(0.001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.95, now + n.start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
      osc.connect(gain);
      overtone.connect(gain);
      gain.connect(compressor);
      osc.start(now + n.start);
      overtone.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
      overtone.stop(now + n.start + n.dur + 0.02);
    }
    return;
  }

  if (id === "urgent") {
    // High-clarity triple alert pulse
    const beeps = [0.0, 0.22, 0.44];
    for (const start of beeps) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(1046.5, now + start);
      osc.frequency.exponentialRampToValueAtTime(1318.5, now + start + 0.14);
      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.98, now + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + 0.16);
      osc.connect(gain);
      gain.connect(compressor);
      osc.start(now + start);
      osc.stop(now + start + 0.18);
    }
    return;
  }

  // Default "chime": bright A-major triad twin-chime
  const pulses = [
    { start: 0.0, dur: 0.2, f1: 880.0, f2: 1108.73, f3: 1318.51 },
    { start: 0.22, dur: 0.2, f1: 987.77, f2: 1244.51, f3: 1479.98 },
    { start: 0.44, dur: 0.2, f1: 880.0, f2: 1108.73, f3: 1318.51 },
    { start: 0.66, dur: 0.32, f1: 1046.5, f2: 1318.51, f3: 1567.98 },
  ];
  for (const p of pulses) {
    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    const osc3 = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc1.type = "triangle";
    osc2.type = "sine";
    osc3.type = "sine";
    osc1.frequency.setValueAtTime(p.f1, now + p.start);
    osc2.frequency.setValueAtTime(p.f2, now + p.start);
    osc3.frequency.setValueAtTime(p.f3, now + p.start);
    gain.gain.setValueAtTime(0.001, now + p.start);
    gain.gain.exponentialRampToValueAtTime(0.95, now + p.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + p.start + p.dur);
    osc1.connect(gain);
    osc2.connect(gain);
    osc3.connect(gain);
    gain.connect(compressor);
    osc1.start(now + p.start);
    osc2.start(now + p.start);
    osc3.start(now + p.start);
    osc1.stop(now + p.start + p.dur + 0.02);
    osc2.stop(now + p.start + p.dur + 0.02);
    osc3.stop(now + p.start + p.dur + 0.02);
  }
}

export function previewRingtone(id: RingtoneId): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    playRingtoneBurst(ctx, id);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1300);
  } catch {}
}
