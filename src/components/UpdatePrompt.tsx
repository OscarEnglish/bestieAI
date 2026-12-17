"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { Download, Clock, Sparkles, X } from "lucide-react";
import { APP_VERSION, APP_NAME } from "@/lib/version";

const SNOOZE_MS = 20 * 60 * 1000; // 20 minutes
const CHECK_INTERVAL_MS = 2 * 60 * 1000; // Poll every 2 minutes
const SNOOZE_KEY = "bestie_update_snooze_until";

interface UpdateInfo {
  version: string;
  notes?: string;
}

export function UpdatePrompt() {
  const [updateAvailable, setUpdateAvailable] = useState<UpdateInfo | null>(null);
  const [visible, setVisible] = useState(false);
  const reminderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleReminder = useCallback((delayMs: number) => {
    if (reminderTimerRef.current) clearTimeout(reminderTimerRef.current);
    reminderTimerRef.current = setTimeout(() => {
      try {
        sessionStorage.removeItem(SNOOZE_KEY);
      } catch {}
      setVisible(true);
    }, delayMs);
  }, []);

  const checkForUpdate = useCallback(async () => {
    try {
      const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.version || data.version === APP_VERSION) return;

      setUpdateAvailable({ version: data.version, notes: data.notes });

      // Check sessionStorage snooze (cleared automatically if user closes & reopens app)
      let snoozeUntil = 0;
      try {
        snoozeUntil = Number(sessionStorage.getItem(SNOOZE_KEY) || "0");
      } catch {}

      const now = Date.now();
      if (snoozeUntil > now) {
        setVisible(false);
        scheduleReminder(snoozeUntil - now);
      } else {
        setVisible(true);
      }
    } catch {
      // Ignore transient offline/network errors
    }
  }, [scheduleReminder]);

  useEffect(() => {
    checkForUpdate();
    const interval = setInterval(checkForUpdate, CHECK_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        checkForUpdate();
      }
    };
    window.addEventListener("focus", checkForUpdate);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(interval);
      if (reminderTimerRef.current) clearTimeout(reminderTimerRef.current);
      window.removeEventListener("focus", checkForUpdate);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [checkForUpdate]);

  const handleUpdateNow = () => {
    try {
      sessionStorage.removeItem(SNOOZE_KEY);
    } catch {}
    window.location.reload();
  };

  const handleRemindLater = () => {
    const until = Date.now() + SNOOZE_MS;
    try {
      sessionStorage.setItem(SNOOZE_KEY, String(until));
    } catch {}
    setVisible(false);
    scheduleReminder(SNOOZE_MS);
  };

  if (!visible || !updateAvailable) return null;

  return (
    <div className="fixed bottom-20 right-4 left-4 sm:left-auto sm:w-96 z-50 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="rounded-2xl bg-[#111b21]/95 border border-emerald-500/40 backdrop-blur-xl p-4 shadow-2xl space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white leading-tight">
                {APP_NAME} v{updateAvailable.version} is live
              </h4>
              <p className="text-[11px] text-zinc-400">
                Current: v{APP_VERSION} • New update ready
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRemindLater}
            aria-label="Remind me later"
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {updateAvailable.notes && (
          <p className="text-xs text-zinc-300 leading-relaxed">{updateAvailable.notes}</p>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleUpdateNow}
            className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-950/40 transition-all"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Update Now</span>
          </button>
          <button
            type="button"
            onClick={handleRemindLater}
            className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Remind Later</span>
          </button>
        </div>
      </div>
    </div>
  );
}
