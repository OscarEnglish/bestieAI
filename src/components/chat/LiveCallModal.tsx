"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { PhoneOff, Mic, MicOff, Volume2 } from "lucide-react";
import { AI_AVATARS, AiAvatarId } from "./avatars";

export interface LiveCallModalProps {
  open: boolean;
  onClose: () => void;
  personaId?: string;
  personaName: string;
  aiAvatar: AiAvatarId;
  conversationId?: string | null;
  onTurnCompleted?: (userText: string, aiReply: string) => void;
}

type CallState = "listening" | "thinking" | "speaking" | "muted" | "unsupported";

export function LiveCallModal({
  open,
  onClose,
  personaId,
  personaName,
  aiAvatar,
  conversationId,
  onTurnCompleted,
}: LiveCallModalProps) {
  const [callState, setCallState] = useState<CallState>("listening");
  const [muted, setMuted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveCaption, setLiveCaption] = useState<string>("Say something to start talking...");
  const [aiCaption, setAiCaption] = useState<string>("");

  const recognitionRef = useRef<any>(null);
  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const busyRef = useRef(false);

  openRef.current = open;
  mutedRef.current = muted;

  const stopAllAudioAndMic = useCallback(() => {
    try {
      recognitionRef.current?.abort();
    } catch {}
    recognitionRef.current = null;
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }, []);

  const startListening = useCallback(() => {
    if (!openRef.current || mutedRef.current || busyRef.current) return;
    const SpeechRec =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRec) {
      setCallState("unsupported");
      setLiveCaption("Live voice recognition isn't supported in this browser. Try Chrome or Safari.");
      return;
    }

    try {
      recognitionRef.current?.abort();
    } catch {}

    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    recognitionRef.current = rec;

    let finalTranscript = "";

    rec.onstart = () => {
      if (openRef.current && !mutedRef.current && !busyRef.current) {
        setCallState("listening");
      }
    };

    rec.onresult = (event: any) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) {
          finalTranscript += transcript;
        } else {
          interim += transcript;
        }
      }
      const shown = (finalTranscript || interim).trim();
      if (shown) setLiveCaption(shown);
    };

    rec.onerror = () => {
      if (openRef.current && !mutedRef.current && !busyRef.current) {
        setTimeout(() => startListening(), 600);
      }
    };

    rec.onend = async () => {
      const spoken = finalTranscript.trim();
      if (!openRef.current || mutedRef.current) return;
      if (!spoken) {
        setTimeout(() => startListening(), 350);
        return;
      }

      busyRef.current = true;
      setCallState("thinking");
      setLiveCaption(spoken);
      setAiCaption("");

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: spoken,
            personaId,
            conversationId: conversationId || undefined,
            stream: false,
          }),
        });
        const data = await res.json();
        const replyText =
          typeof data?.reply === "string" && data.reply.trim()
            ? data.reply.trim()
            : data?.quota_exhausted
            ? "My free-tier quota is finished right now. Let's talk when it renews."
            : "Hold on, I missed that. Say it again?";

        setAiCaption(replyText);
        onTurnCompleted?.(spoken, replyText);

        if (openRef.current && typeof window !== "undefined" && "speechSynthesis" in window) {
          setCallState("speaking");
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(replyText);
          utterance.rate = 1.02;
          utterance.pitch = 1.0;
          utterance.onend = () => {
            busyRef.current = false;
            if (openRef.current && !mutedRef.current) {
              startListening();
            } else if (openRef.current) {
              setCallState("muted");
            }
          };
          utterance.onerror = () => {
            busyRef.current = false;
            if (openRef.current && !mutedRef.current) startListening();
          };
          window.speechSynthesis.speak(utterance);
        } else {
          busyRef.current = false;
          if (openRef.current && !mutedRef.current) startListening();
        }
      } catch {
        busyRef.current = false;
        setAiCaption("Network hiccup. Try again?");
        if (openRef.current && !mutedRef.current) {
          setTimeout(() => startListening(), 900);
        }
      }
    };

    try {
      rec.start();
    } catch {}
  }, [personaId, conversationId, onTurnCompleted]);

  useEffect(() => {
    if (!open) {
      stopAllAudioAndMic();
      busyRef.current = false;
      setElapsedSec(0);
      setMuted(false);
      setAiCaption("");
      setLiveCaption("Say something to start talking...");
      return;
    }

    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    startListening();

    return () => {
      clearInterval(timer);
      stopAllAudioAndMic();
    };
  }, [open, startListening, stopAllAudioAndMic]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    if (next) {
      try {
        recognitionRef.current?.abort();
      } catch {}
      setCallState("muted");
    } else if (!busyRef.current) {
      startListening();
    }
  };

  if (!open) return null;

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const secs = String(elapsedSec % 60).padStart(2, "0");
  const avatarMeta = AI_AVATARS[aiAvatar] || AI_AVATARS.teddy;

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b141a] via-[#0f1f24] to-[#081015] text-white p-8">
      {/* Top Status */}
      <div className="text-center space-y-1 pt-6">
        <p className="text-[11px] uppercase tracking-widest text-emerald-400 font-semibold">
          Bestie AI Live Call
        </p>
        <h2 className="text-2xl font-bold">{personaName}</h2>
        <p className="text-xs font-mono text-zinc-400">
          {mins}:{secs} •{" "}
          {callState === "listening" && "Listening..."}
          {callState === "thinking" && "Thinking..."}
          {callState === "speaking" && "Speaking..."}
          {callState === "muted" && "Mic muted"}
          {callState === "unsupported" && "Voice unavailable"}
        </p>
      </div>

      {/* Center Pulsing Avatar */}
      <div className="flex flex-col items-center gap-6 max-w-sm text-center">
        <div className="relative flex items-center justify-center">
          <span
            className={`absolute w-40 h-40 rounded-full border-2 ${
              callState === "speaking"
                ? "border-emerald-400/60 animate-ping"
                : callState === "listening"
                ? "border-sky-400/40 animate-pulse"
                : "border-white/10"
            }`}
          />
          <div
            className={`w-28 h-28 rounded-full bg-gradient-to-br ${avatarMeta.bg} border-4 border-white/20 shadow-2xl flex items-center justify-center text-5xl`}
          >
            {avatarMeta.emoji}
          </div>
        </div>

        <div className="space-y-2 min-h-[72px]">
          <p className="text-xs text-zinc-400 italic">&ldquo;{liveCaption}&rdquo;</p>
          {aiCaption && (
            <p className="text-sm font-medium text-emerald-200 flex items-center justify-center gap-1.5">
              <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{aiCaption}</span>
            </p>
          )}
        </div>
      </div>

      {/* Bottom Call Controls */}
      <div className="flex items-center gap-6 pb-8">
        <button
          type="button"
          onClick={toggleMute}
          className={`w-14 h-14 rounded-full flex items-center justify-center border transition-all ${
            muted
              ? "bg-white/20 border-white/40 text-white"
              : "bg-white/10 border-white/15 text-zinc-200 hover:bg-white/15"
          }`}
          title={muted ? "Unmute" : "Mute"}
        >
          {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        <button
          type="button"
          onClick={() => {
            stopAllAudioAndMic();
            onClose();
          }}
          className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-2xl shadow-red-950/60 transition-transform active:scale-95"
          title="End Call"
        >
          <PhoneOff className="w-7 h-7" />
        </button>
      </div>
    </div>
  );
}
