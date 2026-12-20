"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { PhoneOff, Mic, MicOff, Volume2, VolumeX, Play } from "lucide-react";
import { AI_AVATARS, AiAvatarId } from "./avatars";
import { DEFAULT_TTS_VOICE, TTS_VOICES } from "@/lib/voice/voices";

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

function pickBestBrowserVoice(preferredLang = "en"): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const langPrefix = preferredLang.toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === langPrefix) ||
    voices.find((v) => /^en-(US|GB|NG)/i.test(v.lang) && /natural|samantha|google|aria|ava|daniel|karen|serena|enhanced/i.test(v.name)) ||
    voices.find((v) => /^en-(US|GB|NG)/i.test(v.lang)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith("en")) ||
    voices[0] ||
    null
  );
}

const VOICE_STORAGE_KEY = "bestie_tts_voice";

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
  const [selectedVoice, setSelectedVoice] = useState<string>(DEFAULT_TTS_VOICE);
  const [voiceSource, setVoiceSource] = useState<"edge" | "browser" | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveCaption, setLiveCaption] = useState<string>("Say something to start talking...");
  const [aiCaption, setAiCaption] = useState<string>("");

  const recognitionRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const speakerOnRef = useRef(speakerOn);
  const selectedVoiceRef = useRef(selectedVoice);
  const busyRef = useRef(false);
  const speechUnlockedRef = useRef(false);
  const speakSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  openRef.current = open;
  mutedRef.current = muted;
  speakerOnRef.current = speakerOn;
  selectedVoiceRef.current = selectedVoice;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VOICE_STORAGE_KEY);
      if (saved && TTS_VOICES.some((v) => v.id === saved)) {
        setSelectedVoice(saved);
      }
    } catch {}
  }, []);

  const clearSpeakTimer = useCallback(() => {
    if (speakSafetyTimerRef.current) {
      clearTimeout(speakSafetyTimerRef.current);
      speakSafetyTimerRef.current = null;
    }
  }, []);

  const revokeAudioUrl = useCallback(() => {
    if (objectUrlRef.current) {
      try {
        URL.revokeObjectURL(objectUrlRef.current);
      } catch {}
      objectUrlRef.current = null;
    }
  }, []);

  const stopAllAudioAndMic = useCallback(() => {
    clearSpeakTimer();
    try {
      recognitionRef.current?.abort();
    } catch {}
    recognitionRef.current = null;
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
      }
    } catch {}
    revokeAudioUrl();
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }, [clearSpeakTimer, revokeAudioUrl]);

  const unlockAudio = useCallback(() => {
    if (speechUnlockedRef.current || typeof window === "undefined") return;
    speechUnlockedRef.current = true;
    try {
      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.setAttribute("playsinline", "true");
      }
      if ("speechSynthesis" in window) {
        window.speechSynthesis.getVoices();
        const primer = new SpeechSynthesisUtterance(" ");
        primer.volume = 0;
        primer.rate = 10;
        window.speechSynthesis.speak(primer);
      }
      setAudioBlocked(false);
    } catch {}
  }, []);

  const startListeningRef = useRef<() => void>(() => {});

  const speakWithBrowserFallback = useCallback(
    (cleaned: string, finish: () => void) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        finish();
        return;
      }

      setVoiceSource("browser");
      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume();
      } catch {}

      const voiceMeta = TTS_VOICES.find((v) => v.id === selectedVoiceRef.current);
      const utterance = new SpeechSynthesisUtterance(cleaned);
      const voice = pickBestBrowserVoice(voiceMeta?.lang || "en");
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || voiceMeta?.lang || "en-US";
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
        setTimeout(() => {
          if (!startedSpeaking && !window.speechSynthesis.speaking) {
            setAudioBlocked(true);
          }
        }, 900);
      } catch {
        setAudioBlocked(true);
        finish();
      }
    },
    []
  );

  const speakText = useCallback(
    async (text: string, resumeMicAfter = true) => {
      const cleaned = cleanTextForSpeech(text);
      if (!cleaned || !speakerOnRef.current) {
        if (resumeMicAfter) {
          busyRef.current = false;
          if (openRef.current && !mutedRef.current) startListeningRef.current();
        }
        return;
      }

      clearSpeakTimer();
      revokeAudioUrl();
      setCallState("speaking");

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

      const estMs = Math.min(30000, Math.max(6000, cleaned.length * 95));
      speakSafetyTimerRef.current = setTimeout(finish, estMs);

      // 1) Try Edge TTS neural audio first
      try {
        const res = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: cleaned,
            voice: selectedVoiceRef.current,
          }),
        });

        if (!res.ok) throw new Error(`Edge TTS ${res.status}`);
        const blob = await res.blob();
        if (!blob || blob.size < 100) throw new Error("Empty MP3");
        if (!openRef.current || !speakerOnRef.current) {
          finish();
          return;
        }

        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        if (!audioRef.current) {
          audioRef.current = new Audio();
          audioRef.current.setAttribute("playsinline", "true");
        }

        const player = audioRef.current;
        player.pause();
        player.src = url;
        player.onended = finish;
        player.onerror = () => {
          revokeAudioUrl();
          speakWithBrowserFallback(cleaned, finish);
        };

        setVoiceSource("edge");
        setAudioBlocked(false);
        await player.play();
        return;
      } catch (err: any) {
        const msg = String(err?.message || "");
        // If autoplay was blocked on mobile while Edge TTS succeeded, show tap-to-play pill
        if (objectUrlRef.current && /NotAllowedError|play\(\)|interact/i.test(msg)) {
          setAudioBlocked(true);
          finish();
          return;
        }
        // Otherwise Edge TTS was unavailable/blocked on server -> seamless browser voice fallback
        if (openRef.current && speakerOnRef.current) {
          speakWithBrowserFallback(cleaned, finish);
        } else {
          finish();
        }
      }
    },
    [clearSpeakTimer, revokeAudioUrl, speakWithBrowserFallback]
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
          await speakText(replyText, true);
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
      setVoiceSource(null);
      setElapsedSec(0);
      setMuted(false);
      setSpeakerOn(true);
      setAiCaption("");
      setLiveCaption("Say something to start talking...");
      return;
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
      const onVoices = () => window.speechSynthesis.getVoices();
      window.speechSynthesis.addEventListener?.("voiceschanged", onVoices);
      unlockAudio();

      const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
      startListening();

      return () => {
        window.speechSynthesis.removeEventListener?.("voiceschanged", onVoices);
        clearInterval(timer);
        stopAllAudioAndMic();
      };
    }

    unlockAudio();
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    startListening();

    return () => {
      clearInterval(timer);
      stopAllAudioAndMic();
    };
  }, [open, startListening, stopAllAudioAndMic, unlockAudio]);

  const toggleMute = () => {
    unlockAudio();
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
    unlockAudio();
    const next = !speakerOn;
    setSpeakerOn(next);
    speakerOnRef.current = next;
    if (!next) {
      clearSpeakTimer();
      try {
        audioRef.current?.pause();
      } catch {}
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
        }
      } catch {}
      if (busyRef.current) {
        busyRef.current = false;
        if (openRef.current && !mutedRef.current) startListening();
      }
    }
  };

  const handleVoiceChange = (nextVoice: string) => {
    unlockAudio();
    setSelectedVoice(nextVoice);
    selectedVoiceRef.current = nextVoice;
    try {
      localStorage.setItem(VOICE_STORAGE_KEY, nextVoice);
    } catch {}
  };

  if (!open) return null;

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const secs = String(elapsedSec % 60).padStart(2, "0");
  const avatarMeta = AI_AVATARS[aiAvatar] || AI_AVATARS.teddy;

  return (
    <div
      onClick={unlockAudio}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b141a] via-[#0f1f24] to-[#081015] text-white p-6 sm:p-8"
    >
      {/* Top Status + Voice Picker */}
      <div className="text-center space-y-2 pt-4 w-full max-w-xs">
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

        <div className="pt-1 flex items-center justify-center gap-2">
          <select
            value={selectedVoice}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => handleVoiceChange(e.target.value)}
            aria-label="Choose AI voice"
            className="bg-white/10 hover:bg-white/15 border border-white/15 rounded-full px-3 py-1 text-[11px] font-medium text-emerald-200 outline-none cursor-pointer"
          >
            {TTS_VOICES.map((v) => (
              <option key={v.id} value={v.id} className="bg-[#111b21] text-white">
                {v.label}
              </option>
            ))}
          </select>
          {voiceSource && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-zinc-400">
              {voiceSource === "edge" ? "Edge HD" : "Device"}
            </span>
          )}
        </div>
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
                  unlockAudio();
                  setSpeakerOn(true);
                  speakerOnRef.current = true;
                  busyRef.current = true;
                  void speakText(aiCaption, true);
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
      <div className="flex items-center gap-5 pb-6">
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
