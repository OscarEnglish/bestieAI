"use client";

import React, { useState } from "react";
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
}

const TOUR_STEPS = [
  {
    icon: Sparkles,
    badge: "Step 1 of 5",
    title: "Meet Your Bestie AI",
    body: "This isn't a stiff Q&A bot. Your Bestie learns your texting vibe, remembers important details about you, and grows closer as you chat.",
    tip: "Tip: Ask anything, gist casually, or paste school/work tasks when you need serious help.",
    accent: "from-emerald-500/20 to-teal-500/10 border-emerald-500/30 text-emerald-300",
  },
  {
    icon: MessageSquareText,
    badge: "Step 2 of 5",
    title: "Text Just Like WhatsApp",
    body: "Swipe any message to quote-reply, tap Copy or Edit, react with emojis, and style your words with *bold*, _italic_, or ~strikethrough~.",
    tip: "Tip: Highlight words inside the typing box to pop up the quick B / I / S formatting bar.",
    accent: "from-sky-500/20 to-cyan-500/10 border-sky-500/30 text-sky-300",
  },
  {
    icon: Mic,
    badge: "Step 3 of 5",
    title: "Voice Notes, Photos & Files",
    body: "Tap the mic icon to drop real voice notes, or tap the paperclip to send up to 4 photos, PDFs, or videos at once.",
    tip: "Tip: You can also delete uploaded photos from your chat anytime.",
    accent: "from-violet-500/20 to-purple-500/10 border-violet-500/30 text-violet-300",
  },
  {
    icon: Phone,
    badge: "Step 4 of 5",
    title: "Live Voice Calls",
    body: "Tap the green Phone icon at the top to call anytime with natural UK, Nigerian, or US voices. You can even text 'call me in 5 mins' and Bestie will ring you!",
    tip: "Tip: During a call, tap the glowing orb to send immediately or interrupt, and say 'cut the call' when done.",
    accent: "from-emerald-500/20 to-green-500/10 border-emerald-400/35 text-emerald-300",
  },
  {
    icon: SlidersHorizontal,
    badge: "Step 5 of 5",
    title: "Personalize Everything",
    body: "Tap the ⋮ menu at the top right to pick chat themes, set your own gallery wallpaper, view or delete what Bestie remembers, and check for app updates.",
    tip: "Tip: You can reopen this guide anytime from ⋮ → App Guide / Tutorial.",
    accent: "from-amber-500/20 to-orange-500/10 border-amber-500/30 text-amber-300",
  },
];

export const TOUR_STORAGE_KEY = "bestie_tour_completed_v1";

export function OnboardingTourModal({ open, personaName, onClose }: OnboardingTourModalProps) {
  const [stepIndex, setStepIndex] = useState(0);

  if (!open) return null;

  const current = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];
  const Icon = current.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const finishTour = () => {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, "1");
    } catch {}
    setStepIndex(0);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="w-full max-w-sm bg-[#111b21] border border-white/15 rounded-3xl p-5 shadow-2xl space-y-5 relative">
        {/* Close / Skip */}
        <button
          type="button"
          onClick={finishTour}
          aria-label="Skip tutorial"
          className="absolute top-4 right-4 p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Icon + Step Badge */}
        <div className="flex flex-col items-center text-center pt-2 space-y-3">
          <div
            className={`w-14 h-14 rounded-2xl bg-gradient-to-br border flex items-center justify-center shadow-lg ${current.accent}`}
          >
            <Icon className="w-7 h-7" />
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
            {current.badge}
          </span>
          <h3 className="text-lg font-bold text-white leading-snug">
            {stepIndex === 0 ? `Meet ${personaName}` : current.title}
          </h3>
          <p className="text-xs text-zinc-300 leading-relaxed">{current.body}</p>
          <div className="w-full rounded-2xl bg-black/30 border border-white/10 px-3.5 py-2.5 text-[11px] text-emerald-200/90 text-left leading-relaxed">
            {current.tip}
          </div>
        </div>

        {/* Step Dots */}
        <div className="flex items-center justify-center gap-1.5">
          {TOUR_STEPS.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setStepIndex(idx)}
              aria-label={`Go to step ${idx + 1}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === stepIndex ? "w-6 bg-emerald-400" : "w-1.5 bg-white/20 hover:bg-white/40"
              }`}
            />
          ))}
        </div>

        {/* Controls */}
        <div className="flex items-center justify-between gap-2 pt-1">
          {isFirst ? (
            <button
              type="button"
              onClick={finishTour}
              className="px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white"
            >
              Skip
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStepIndex((s) => Math.max(0, s - 1))}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/5"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
          )}

          {isLast ? (
            <button
              type="button"
              onClick={finishTour}
              className="flex-1 py-2.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-xs font-bold text-white shadow-lg"
            >
              Start Chatting
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStepIndex((s) => Math.min(TOUR_STEPS.length - 1, s + 1))}
              className="inline-flex items-center justify-center gap-1 flex-1 py-2.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white shadow-lg"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
