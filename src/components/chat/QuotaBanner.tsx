"use client";

import React from "react";
import { Sparkles, Clock, Lock } from "lucide-react";

export interface QuotaBannerProps {
  renewAt: string | null;
  countdown: string;
}

export function QuotaBanner({ renewAt, countdown }: QuotaBannerProps) {
  if (!renewAt) return null;

  const renewDate = new Date(renewAt);
  const renewTimeLabel = !isNaN(renewDate.getTime())
    ? renewDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "soon";

  return (
    <div className="shrink-0 px-3 sm:px-4 pb-2 z-20">
      <div className="max-w-3xl mx-auto rounded-2xl bg-[#182229]/95 border border-amber-500/40 px-4 py-3 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
            <Clock className="w-4 h-4" />
          </div>
          <div className="space-y-0.5">
            <div className="text-xs sm:text-sm font-semibold text-white">
              Free-tier quota reached
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Your free-tier quota has finished. It will renew at{" "}
              <span className="font-semibold text-amber-300">{renewTimeLabel}</span>
              {countdown ? (
                <>
                  {" "}
                  (<span className="font-mono text-amber-200">{countdown}</span>)
                </>
              ) : null}
              . Wait until then to continue chatting, or upgrade to Pro.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled
          title="Pro plan is coming soon"
          className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-[11px] font-semibold text-zinc-400 cursor-not-allowed"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-400/70" />
          <span>Pro (Coming Soon)</span>
          <Lock className="w-3 h-3 opacity-70" />
        </button>
      </div>
    </div>
  );
}
