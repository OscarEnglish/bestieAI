"use client";

import React from "react";
import { ShieldAlert, Clock } from "lucide-react";

export interface LockoutBannerProps {
  isLocked: boolean;
  countdown: string;
  triggeredReason: string | null;
  onQuickApologize: (apologyText: string) => void;
  onDevReset: () => void;
}

export function LockoutBanner({
  isLocked,
  countdown,
  triggeredReason,
  onQuickApologize,
  onDevReset,
}: LockoutBannerProps) {
  if (!isLocked) return null;

  return (
    <div className="px-4 py-3 bg-red-950/90 border-t border-b border-red-700/60 text-red-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in duration-300">
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5 animate-pulse" />
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-red-300">
            Emotional Cooldown Active
          </p>
          <p className="text-xs text-red-200 mt-0.5">
            {triggeredReason ||
              "A boundary was crossed. You can say 'I'm sorry nah', 'my bad', or send a sticker to restore the mood!"}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
        {countdown && (
          <div className="flex items-center gap-1 bg-red-900/80 border border-red-600/50 px-2.5 py-1 rounded-lg text-xs font-mono font-bold text-red-200">
            <Clock className="w-3.5 h-3.5" />
            <span>{countdown}</span>
          </div>
        )}
        <button
          onClick={() => onQuickApologize("I'm sorry nah please 🥺")}
          className="text-xs px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium transition-colors"
          title="Quick Apologize"
        >
          Say &quot;I&apos;m sorry nah&quot;
        </button>
        <button
          onClick={onDevReset}
          className="text-xs px-2.5 py-1 rounded-lg bg-red-800 hover:bg-red-700 text-white font-medium transition-colors"
          title="Clear cooldown immediately"
        >
          Clear Cooldown
        </button>
      </div>
    </div>
  );
}
