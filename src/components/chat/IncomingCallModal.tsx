"use client";

import React, { useEffect, useRef } from "react";
import { Phone, PhoneOff } from "lucide-react";
import { AI_AVATARS, AiAvatarId } from "./avatars";

export interface IncomingCallModalProps {
  open: boolean;
  personaName: string;
  aiAvatar: AiAvatarId;
  reason?: string | null;
  onAccept: () => void;
  onDecline: (outcome: "declined" | "missed") => void;
}

/**
 * WhatsApp-style incoming call screen when the AI initiates a call.
 * Plays a gentle synthesized ringtone and auto-declines if unanswered after 28s.
 */
export function IncomingCallModal({
  open,
  personaName,
  aiAvatar,
  reason,
  onAccept,
  onDecline,
}: IncomingCallModalProps) {
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const missTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;

    let audioCtx: AudioContext | null = null;
    const triggerVibrate = () => {
      try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate([380, 180, 380]);
        }
      } catch {}
    };

    const playRingBurst = () => {
      triggerVibrate();
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        if (!audioCtx) audioCtx = new Ctx();
        if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});

        const now = audioCtx.currentTime;
        // Route through a DynamicsCompressor so our classic twin-chime phone ring sounds loud & punchy
        const compressor = audioCtx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-14, now);
        compressor.ratio.setValueAtTime(6, now);
        compressor.connect(audioCtx.destination);

        const pulses = [
          { start: 0.0, dur: 0.2, f1: 880.0, f2: 1108.73, f3: 1318.51 }, // A major triad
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
      } catch {}
    };

    playRingBurst();
    ringTimerRef.current = setInterval(playRingBurst, 2000);
    missTimerRef.current = setTimeout(() => {
      onDecline("missed");
    }, 28000);

    return () => {
      if (ringTimerRef.current) clearInterval(ringTimerRef.current);
      if (missTimerRef.current) clearTimeout(missTimerRef.current);
      ringTimerRef.current = null;
      missTimerRef.current = null;
      try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate(0);
        }
      } catch {}
      if (audioCtx) audioCtx.close().catch(() => {});
    };
  }, [open, onDecline]);

  if (!open) return null;

  const avatarMeta = AI_AVATARS[aiAvatar] || AI_AVATARS.teddy;

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b141a] via-[#102429] to-[#081015] text-white p-8 animate-in fade-in duration-200">
      <div className="text-center space-y-1.5 pt-8">
        <p className="text-[11px] uppercase tracking-widest text-emerald-400 font-semibold animate-pulse">
          Incoming Voice Call
        </p>
        <h2 className="text-3xl font-bold">{personaName}</h2>
        <p className="text-xs text-zinc-400">{reason || "Bestie AI is calling you..."}</p>
      </div>

      <div className="relative flex items-center justify-center">
        <span className="absolute w-44 h-44 rounded-full border-2 border-emerald-400/50 animate-ping" />
        <span className="absolute w-36 h-36 rounded-full border border-emerald-300/40 animate-pulse" />
        <div
          className={`w-28 h-28 rounded-full bg-gradient-to-br ${avatarMeta.bg} border-4 border-white/25 shadow-2xl flex items-center justify-center text-5xl`}
        >
          {avatarMeta.emoji}
        </div>
      </div>

      <div className="flex items-center gap-12 pb-10">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => onDecline("declined")}
            className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-2xl shadow-red-950/60 transition-transform active:scale-95"
            aria-label="Decline call"
          >
            <PhoneOff className="w-7 h-7" />
          </button>
          <span className="text-xs text-zinc-300">Decline</span>
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onAccept}
            className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center shadow-2xl shadow-emerald-950/60 transition-transform active:scale-95 animate-bounce"
            aria-label="Accept call"
          >
            <Phone className="w-7 h-7" />
          </button>
          <span className="text-xs text-emerald-300 font-medium">Accept</span>
        </div>
      </div>
    </div>
  );
}
