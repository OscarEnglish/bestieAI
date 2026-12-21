"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Sparkles,
  MessageSquareText,
  Mic,
  Phone,
  SlidersHorizontal,
  ChevronRight,
  ChevronLeft,
  X,
} from "lucide-react";

export interface OnboardingTourModalProps {
  open: boolean;
  personaName: string;
  onClose: () => void;
  onComplete?: () => void;
}

interface TourStep {
  target: string;
  placement: "top" | "bottom";
  icon: React.ComponentType<{ className?: string }>;
  badge: string;
  title: string;
  body: string;
  tryHint: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    target: "header-profile",
    placement: "bottom",
    icon: Sparkles,
    badge: "Step 1 of 5",
    title: "Meet Your Bestie",
    body: "See your Bestie's live status & friendship tier right here. The more you chat, the closer your bond gets.",
    tryHint: "You can switch personas anytime using the small dropdown next to their name.",
  },
  {
    target: "chat-input",
    placement: "top",
    icon: MessageSquareText,
    badge: "Step 2 of 5",
    title: "Type & Format Like WhatsApp",
    body: "Try typing right now! Use *bold*, _italic_, or ~strike~ — or highlight any word to pop up the quick B / I / S bar.",
    tryHint: "Go ahead and type something in the box below to test it live, then tap Next.",
  },
  {
    target: "media-voice-tools",
    placement: "top",
    icon: Mic,
    badge: "Step 3 of 5",
    title: "Voice Notes, Photos & Files",
    body: "Tap the paperclip to send up to 4 photos, PDFs, or videos, or tap the mic to record a real voice note.",
    tryHint: "You can test tapping either icon right now — the guide stays out of your way.",
  },
  {
    target: "live-call-btn",
    placement: "bottom",
    icon: Phone,
    badge: "Step 4 of 5",
    title: "Live Voice Calls",
    body: "Tap this green Phone button anytime for a live voice call with natural UK, Nigerian, or US voices — or text 'call me in 5 mins'!",
    tryHint: "During a call, tap the glowing orb to send/interrupt, and say 'cut the call' to hang up.",
  },
  {
    target: "menu-btn",
    placement: "bottom",
    icon: SlidersHorizontal,
    badge: "Step 5 of 5",
    title: "Themes, Wallpaper & Guide",
    body: "Tap ⋮ to customize themes, set a gallery wallpaper, view/delete what Bestie remembers, or reopen this guide anytime.",
    tryHint: "Tap 'Start New Chat' below to finish the tour and launch a fresh conversation!",
  },
];

export const TOUR_STORAGE_KEY = "bestie_tour_completed_v1";

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function OnboardingTourModal({
  open,
  personaName,
  onClose,
  onComplete,
}: OnboardingTourModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);

  const current = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];

  const measureTarget = useCallback(() => {
    if (!open || typeof document === "undefined") return;
    const el = document.querySelector(`[data-tour="${current.target}"]`) as HTMLElement | null;
    if (!el) {
      setTargetRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setTargetRect({ top: r.top, left: r.left, width: r.width, height: r.height });
  }, [open, current.target]);

  useEffect(() => {
    if (!open) return;
    measureTarget();
    const t = setTimeout(measureTarget, 120);
    window.addEventListener("resize", measureTarget);
    window.addEventListener("scroll", measureTarget, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", measureTarget);
      window.removeEventListener("scroll", measureTarget, true);
    };
  }, [open, stepIndex, measureTarget]);

  if (!open) return null;

  const Icon = current.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const markSeen = () => {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, "1");
    } catch {}
    setStepIndex(0);
  };

  const handleSkip = () => {
    markSeen();
    onClose();
  };

  const handleComplete = () => {
    markSeen();
    if (onComplete) {
      onComplete();
    } else {
      onClose();
    }
  };

  // Compute non-blocking floating card position directly above/below the highlighted UI element
  const cardWidth = typeof window !== "undefined" ? Math.min(340, window.innerWidth - 24) : 340;
  let cardLeft = typeof window !== "undefined" ? (window.innerWidth - cardWidth) / 2 : 12;
  let cardTop: number | undefined;
  let cardBottom: number | undefined;
  let arrowLeftPct = 50;

  if (targetRect && typeof window !== "undefined") {
    const centerX = targetRect.left + targetRect.width / 2;
    cardLeft = Math.max(12, Math.min(window.innerWidth - cardWidth - 12, centerX - cardWidth / 2));
    arrowLeftPct = Math.max(10, Math.min(90, ((centerX - cardLeft) / cardWidth) * 100));
    if (current.placement === "bottom") {
      cardTop = Math.min(window.innerHeight - 280, targetRect.top + targetRect.height + 16);
    } else {
      cardBottom = Math.min(window.innerHeight - 280, window.innerHeight - targetRect.top + 16);
    }
  } else {
    cardTop = 88;
  }

  // Cutout bounds with a small breathing pad around the highlighted interactive element
  const pad = 6;
  const cutTop = targetRect ? Math.max(0, targetRect.top - pad) : 0;
  const cutLeft = targetRect ? Math.max(0, targetRect.left - pad) : 0;
  const cutWidth = targetRect ? targetRect.width + pad * 2 : 0;
  const cutHeight = targetRect ? targetRect.height + pad * 2 : 0;
  const cutBottom = cutTop + cutHeight;
  const cutRight = cutLeft + cutWidth;

  return (
    <div className="fixed inset-0 z-40 pointer-events-none">
      {/* 4-Panel Blurred & Blocking Backdrop: blurs & disables everything EXCEPT the active cutout */}
      {targetRect ? (
        <>
          {/* Top blur shield */}
          <div
            style={{ top: 0, left: 0, right: 0, height: `${cutTop}px` }}
            className="fixed bg-black/65 backdrop-blur-[4px] pointer-events-auto transition-all duration-300"
          />
          {/* Bottom blur shield */}
          <div
            style={{ top: `${cutBottom}px`, left: 0, right: 0, bottom: 0 }}
            className="fixed bg-black/65 backdrop-blur-[4px] pointer-events-auto transition-all duration-300"
          />
          {/* Left blur shield */}
          <div
            style={{ top: `${cutTop}px`, left: 0, width: `${cutLeft}px`, height: `${cutHeight}px` }}
            className="fixed bg-black/65 backdrop-blur-[4px] pointer-events-auto transition-all duration-300"
          />
          {/* Right blur shield */}
          <div
            style={{ top: `${cutTop}px`, left: `${cutRight}px`, right: 0, height: `${cutHeight}px` }}
            className="fixed bg-black/65 backdrop-blur-[4px] pointer-events-auto transition-all duration-300"
          />
        </>
      ) : (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[4px] pointer-events-auto" />
      )}

      {/* Live Spotlight Ring around the crystal-clear interactive cutout */}
      {targetRect && (
        <div
          style={{
            top: cutTop,
            left: cutLeft,
            width: cutWidth,
            height: cutHeight,
          }}
          className="fixed rounded-2xl border-2 border-emerald-400 shadow-[0_0_0_3px_rgba(16,185,129,0.28),0_0_26px_rgba(16,185,129,0.65)] animate-pulse pointer-events-none transition-all duration-300"
        />
      )}

      {/* Floating Directional Coach-Mark Card */}
      <div
        style={{
          width: `${cardWidth}px`,
          left: `${cardLeft}px`,
          ...(cardTop !== undefined ? { top: `${cardTop}px` } : {}),
          ...(cardBottom !== undefined ? { bottom: `${cardBottom}px` } : {}),
        }}
        className="fixed z-50 pointer-events-auto bg-[#111b21]/95 backdrop-blur-md border border-emerald-400/50 rounded-2xl p-4 shadow-2xl space-y-3 transition-all duration-300"
      >
        {/* Pointer Arrow pointing directly at the highlighted element */}
        {targetRect && (
          <div
            style={{ left: `${arrowLeftPct}%` }}
            className={`absolute -translate-x-1/2 w-3.5 h-3.5 rotate-45 bg-[#111b21] border-emerald-400/45 ${
              current.placement === "bottom"
                ? "-top-2 border-l border-t"
                : "-bottom-2 border-r border-b"
            }`}
          />
        )}

        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-emerald-400">
                {current.badge}
              </p>
              <h3 className="text-sm font-bold text-white leading-tight">
                {stepIndex === 0 ? `Meet ${personaName}` : current.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSkip}
            aria-label="Close tutorial"
            className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-200 leading-relaxed">{current.body}</p>
        <p className="text-[11px] text-emerald-300/90 bg-black/30 border border-white/10 rounded-xl px-2.5 py-1.5 leading-snug">
          {current.tryHint}
        </p>

        {/* Step Dots + Controls */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1">
            {TOUR_STEPS.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setStepIndex(idx)}
                aria-label={`Step ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIndex ? "w-5 bg-emerald-400" : "w-1.5 bg-white/20"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((s) => Math.max(0, s - 1))}
                className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-xl text-xs text-zinc-300 hover:text-white hover:bg-white/10"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={handleComplete}
                className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-xs font-bold text-white shadow-md"
              >
                Start New Chat
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((s) => Math.min(TOUR_STEPS.length - 1, s + 1))}
                className="inline-flex items-center gap-0.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white shadow-md"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
