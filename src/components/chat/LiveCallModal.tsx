"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { PhoneOff, Mic, MicOff, Volume2, VolumeX, Play } from "lucide-react";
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

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " code snippet ")
    .replace(/\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/[*_`~#>]/g, "")
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function pickBestVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const preferred =
    voices.find((v) => /^en-(US|GB|NG)/i.test(v.lang) && /natural|samantha|google|aria|ava|daniel|karen|serena|enhanced/i.test(v.name)) ||
    voices.find((v) => /^en-(US|GB|NG)/i.test(v.lang)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith("en")) ||
    voices[0];

  return preferred || null;
}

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
  const [speakerOn, setSpeakerOn] = useState(true);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveCaption, setLiveCaption] = useState<string>("Say something to start talking...");
  const [aiCaption, setAiCaption] = useState<string>("");

  const recognitionRef = useRef<any>(null);
  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const speakerOnRef = useRef(speakerOn);
  const busyRef = useRef(false);
  const speechUnlockedRef = useRef(false);
  const speakSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  openRef.current = open;
  mutedRef.current = muted;
  speakerOnRef.current = speakerOn;

  const clearSpeakTimer = useCallback(() => {
    if (speakSafetyTimerRef.current) {
      clearTimeout(speakSafetyTimerRef.current);
      speakSafetyTimerRef.current = null;
    }
  }, []);

  const stopAllAudioAndMic = useCallback(() => {
    clearSpeakTimer();
    try {
      recognitionRef.current?.abort();
    } catch {}
    recognitionRef.current = null;
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }, [clearSpeakTimer]);

  const unlockSpeech = useCallback(() => {
    if (speechUnlockedRef.current) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.getVoices();
      const primer = new SpeechSynthesisUtterance(" ");
      primer.volume = 0;
      primer.rate = 10;
      window.speechSynthesis.speak(primer);
      speechUnlockedRef.current = true;
      setAudioBlocked(false);
    } catch {}
  }, []);

  const startListeningRef = useRef<() => void>(() => {});

  const speakText = useCallback(
    (text: string, resumeMicAfter = true) => {
      const cleaned = cleanTextForSpeech(text);
      if (!cleaned || !speakerOnRef.current || typeof window === "undefined" || !("speechSynthesis" in window)) {
        if (resumeMicAfter) {
          busyRef.current = false;
          if (openRef.current && !mutedRef.current) startListeningRef.current();
        }
        return;
      }

      clearSpeakTimer();
      setCallState("speaking");

      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume();
      } catch {}

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearSpeakTimer();
        if (resumeMicAfter) {
          busyRef.current = false;
          if (openRef.current && !mutedRef.current) {
            startListeningRef.current();
          } else if (openRef.current) {
            setCallState("muted");
          }
        }
      };

      const utterance = new SpeechSynthesisUtterance(cleaned);
      const voice = pickBestVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || "en-US";
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;

      let startedSpeaking = false;
      utterance.onstart = () => {
        startedSpeaking = true;
        setAudioBlocked(false);
      };
      utterance.onend = finish;
      utterance.onerror = () => {
        if (!startedSpeaking) setAudioBlocked(true);
        finish();
      };

      try {
        window.speechSynthesis.speak(utterance);
        // Detect mobile autoplay block quickly so we can surface a one-tap replay button
        setTimeout(() => {
          if (!startedSpeaking && !finished && !window.speechSynthesis.speaking) {
            setAudioBlocked(true);
          }
        }, 900);
      } catch {
        setAudioBlocked(true);
        finish();
        return;
      }

      // Safety fallback in case mobile browser drops utterance.onend
      const estMs = Math.min(25000, Math.max(4500, cleaned.length * 85));
      speakSafetyTimerRef.current = setTimeout(finish, estMs);
    },
    [clearSpeakTimer]
  );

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
        setTimeout(() => startListeningRef.current(), 600);
      }
    };

    rec.onend = async () => {
      const spoken = finalTranscript.trim();
      if (!openRef.current || mutedRef.current) return;
      if (!spoken) {
        setTimeout(() => startListeningRef.current(), 350);
        return;
      }

      busyRef.current = true;
      setCallState("thinking");
      setLiveCaption(spoken);
      setAiCaption("");
      setAudioBlocked(false);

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

        if (openRef.current) {
          speakText(replyText, true);
        } else {
          busyRef.current = false;
        }
      } catch {
        busyRef.current = false;
        setAiCaption("Network hiccup. Try again?");
        if (openRef.current && !mutedRef.current) {
          setTimeout(() => startListeningRef.current(), 900);
        }
      }
    };

    try {
      rec.start();
    } catch {}
  }, [personaId, conversationId, onTurnCompleted, speakText]);

  startListeningRef.current = startListening;

  useEffect(() => {
    if (!open) {
      stopAllAudioAndMic();
      busyRef.current = false;
      speechUnlockedRef.current = false;
      setAudioBlocked(false);
      setElapsedSec(0);
      setMuted(false);
      setSpeakerOn(true);
      setAiCaption("");
      setLiveCaption("Say something to start talking...");
      return;
    }

    // Preload browser TTS voices (Chrome/Safari load them asynchronously)
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
      const onVoices = () => window.speechSynthesis.getVoices();
      window.speechSynthesis.addEventListener?.("voiceschanged", onVoices);
      unlockSpeech();

      const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
      startListening();

      return () => {
        window.speechSynthesis.removeEventListener?.("voiceschanged", onVoices);
        clearInterval(timer);
        stopAllAudioAndMic();
      };
    }

    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    startListening();

    return () => {
      clearInterval(timer);
      stopAllAudioAndMic();
    };
  }, [open, startListening, stopAllAudioAndMic, unlockSpeech]);

  const toggleMute = () => {
    unlockSpeech();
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

  const toggleSpeaker = () => {
    unlockSpeech();
    const next = !speakerOn;
    setSpeakerOn(next);
    speakerOnRef.current = next;
    if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
      clearSpeakTimer();
      window.speechSynthesis.cancel();
      if (busyRef.current) {
        busyRef.current = false;
        if (openRef.current && !mutedRef.current) startListening();
      }
    }
  };

  if (!open) return null;

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const secs = String(elapsedSec % 60).padStart(2, "0");
  const avatarMeta = AI_AVATARS[aiAvatar] || AI_AVATARS.teddy;

  return (
    <div
      onClick={unlockSpeech}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b141a] via-[#0f1f24] to-[#081015] text-white p-8"
    >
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

        <div className="space-y-3 min-h-[84px]">
          <p className="text-xs text-zinc-400 italic">&ldquo;{liveCaption}&rdquo;</p>
          {aiCaption && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-emerald-200 flex items-center justify-center gap-1.5">
                <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{aiCaption}</span>
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  unlockSpeech();
                  setSpeakerOn(true);
                  speakerOnRef.current = true;
                  busyRef.current = true;
                  speakText(aiCaption, true);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                  audioBlocked
                    ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-200 animate-pulse"
                    : "bg-white/5 border-white/15 text-zinc-300 hover:bg-white/10"
                }`}
              >
                <Play className="w-3 h-3" />
                <span>{audioBlocked ? "Tap to hear voice reply" : "Replay voice"}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Call Controls */}
      <div className="flex items-center gap-5 pb-8">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleMute();
          }}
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
          onClick={(e) => {
            e.stopPropagation();
            stopAllAudioAndMic();
            onClose();
          }}
          className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-2xl shadow-red-950/60 transition-transform active:scale-95"
          title="End Call"
        >
          <PhoneOff className="w-7 h-7" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleSpeaker();
          }}
          className={`w-14 h-14 rounded-full flex items-center justify-center border transition-all ${
            !speakerOn
              ? "bg-white/20 border-white/40 text-white"
              : "bg-emerald-500/20 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/30"
          }`}
          title={speakerOn ? "Speaker On (tap to mute voice)" : "Speaker Off (tap to hear voice)"}
        >
          {speakerOn ? <Volume2 className="w-6 h-6" /> : <VolumeX className="w-6 h-6" />}
        </button>
      </div>
    </div>
  );
}
