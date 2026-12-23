"use client";

import React, { useState } from "react";
import { Mic, BellRing, ShieldCheck, CheckCircle2, X } from "lucide-react";

export const PERMISSIONS_STORAGE_KEY = "bestie_permissions_setup_v1";

export interface PermissionsSetupModalProps {
  open: boolean;
  isIosBrowserOnly?: boolean;
  onClose: () => void;
  onPushSubscribed?: () => void;
  urlBase64ToUint8Array: (base64String: string) => Uint8Array;
}

export function PermissionsSetupModal({
  open,
  isIosBrowserOnly = false,
  onClose,
  onPushSubscribed,
  urlBase64ToUint8Array,
}: PermissionsSetupModalProps) {
  const [requesting, setRequesting] = useState(false);
  const [micDone, setMicDone] = useState(false);
  const [notifDone, setNotifDone] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  if (!open) return null;

  const markSavedAndClose = () => {
    try {
      localStorage.setItem(PERMISSIONS_STORAGE_KEY, "1");
    } catch {}
    onClose();
  };

  const handleEnableAll = async () => {
    setRequesting(true);
    setStatusNote(null);

    let micOk = micDone;
    let notifOk = notifDone;

    // 1) Microphone permission (for Voice Notes & Live Voice Calls)
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        micOk = true;
        setMicDone(true);
      } catch {
        setStatusNote("Microphone was blocked — you can allow it anytime in your browser settings.");
      }
    }

    // 2) Notification + Web Push permission (for Lock-Screen Check-Ins & Open Loops)
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      "serviceWorker" in navigator &&
      "PushManager" in window
    ) {
      try {
        const perm = await Notification.requestPermission();
        if (perm === "granted") {
          notifOk = true;
          setNotifDone(true);
          const reg = await navigator.serviceWorker.ready;
          const keyRes = await fetch("/api/push/subscribe");
          const keyJson = await keyRes.json().catch(() => ({}));
          if (keyJson?.configured && keyJson?.publicKey) {
            const existing = await reg.pushManager.getSubscription();
            const sub =
              existing ||
              (await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey) as unknown as BufferSource,
              }));
            const saveRes = await fetch("/api/push/subscribe", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(sub.toJSON()),
            });
            if (saveRes.ok) onPushSubscribed?.();
          }
        }
      } catch {}
    }

    setRequesting(false);

    // Save setup as completed so the app doesn't ask again every time it opens
    try {
      localStorage.setItem(PERMISSIONS_STORAGE_KEY, "1");
    } catch {}

    if (micOk || notifOk) {
      setTimeout(() => {
        onClose();
      }, 650);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="w-full max-w-sm bg-[#111b21] border border-emerald-500/35 rounded-3xl p-5 shadow-2xl space-y-4 relative">
        <button
          type="button"
          onClick={markSavedAndClose}
          aria-label="Skip permissions"
          className="absolute top-4 right-4 p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center space-y-2 pt-1">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-white">Enable Bestie AI Permissions</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Allow these once so voice notes, live calls, and lock-screen check-ins work smoothly without asking again.
          </p>
        </div>

        <div className="space-y-2.5 text-left">
          <div className="flex items-start gap-3 p-3 rounded-2xl bg-black/30 border border-white/10">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
              {micDone ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Mic className="w-4 h-4" />}
            </div>
            <div>
              <p className="text-xs font-semibold text-white">Microphone</p>
              <p className="text-[11px] text-zinc-400">For sending voice notes and talking on live calls.</p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 rounded-2xl bg-black/30 border border-white/10">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-300 flex items-center justify-center shrink-0">
              {notifDone ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <BellRing className="w-4 h-4" />
              )}
            </div>
            <div>
              <p className="text-xs font-semibold text-white">Notifications</p>
              <p className="text-[11px] text-zinc-400">
                {isIosBrowserOnly
                  ? "On iPhone, add Bestie AI to your Home Screen to unlock lock-screen alerts."
                  : "So Bestie can follow up on your day even when the app is closed."}
              </p>
            </div>
          </div>
        </div>

        {statusNote && (
          <p className="text-[11px] text-amber-300/90 text-center leading-snug">{statusNote}</p>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={requesting}
            onClick={handleEnableAll}
            className="w-full py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-sm font-bold text-white shadow-lg disabled:opacity-60"
          >
            {requesting ? "Requesting..." : "Allow & Remember"}
          </button>
          <button
            type="button"
            onClick={markSavedAndClose}
            className="w-full py-1.5 rounded-xl text-xs font-medium text-zinc-400 hover:text-white"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
