"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { PhoneOff, Mic, MicOff, Volume2, VolumeX, Play, Send } from "lucide-react";
import { AI_AVATARS, AiAvatarId } from "./avatars";
import { DEFAULT_TTS_VOICE, TTS_VOICES } from "@/lib/voice/voices";

export interface LiveCallModalProps {
  open: boolean;
  onClose: () => void;
  personaId?: string;
  personaName: string;
  aiAvatar: AiAvatarId;
  conversationId?: string | null;
  userName?: string | null;
  onTurnCompleted?: (userText: string, aiReply: string) => void;
}

type CallState = "connecting" | "listening" | "thinking" | "speaking" | "muted" | "unsupported";

const VOICE_STORAGE_KEY = "bestie_tts_voice_v2";
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const POST_SPEECH_MIC_DELAY_MS = 250;
const SILENCE_SUBMIT_MS = 950;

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

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function looksLikeEcho(heard: string, lastAiText: string): boolean {
  if (!lastAiText) return false;
  const heardWords = normalizeWords(heard);
  if (heardWords.length < 3) return false;
  const aiWords = new Set(normalizeWords(lastAiText));
  if (aiWords.size === 0) return false;
  const overlap = heardWords.filter((w) => aiWords.has(w)).length / heardWords.length;
  return overlap >= 0.8;
}

function buildGreeting(name?: string | null): string {
  const n = name && name.trim() && name.trim().toLowerCase() !== "you" ? name.trim() : "";
  const withName = (s: string) => s.replace(/\{n\}/g, n).replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").trim();
  const options = n
    ? [
        "Hey {n}, what's up?",
        "Yo {n}, I'm here. Talk to me.",
        "Hello {n}, how are you doing?",
        "Hey {n}, what's on your mind?",
      ]
    : [
        "Hey, what's up?",
        "Yo, I'm here. Talk to me.",
        "Hello, how are you doing?",
        "What's on your mind?",
      ];
  return withName(options[Math.floor(Math.random() * options.length)]);
}

function getRecognitionLang(voiceId: string): string {
  if (voiceId.startsWith("en-US")) return "en-US";
  if (voiceId.startsWith("en-NG")) return "en-NG";
  return "en-GB";
}

function pickBrowserVoice(preferredLang = "en-GB"): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;
  const lang = preferredLang.toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === lang) ||
    voices.find((v) => /^en-(GB|US|NG)/i.test(v.lang) && /natural|ryan|daniel|samantha|google|aria|serena|enhanced/i.test(v.name)) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0] ||
    null
  );
}

export function LiveCallModal({
  open,
  onClose,
  personaId,
  personaName,
  aiAvatar,
  conversationId,
  userName,
  onTurnCompleted,
}: LiveCallModalProps) {
  const [callState, setCallState] = useState<CallState>("connecting");
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [micPermissionTip, setMicPermissionTip] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState<string>(DEFAULT_TTS_VOICE);
  const [voiceSource, setVoiceSource] = useState<"edge" | "browser" | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveCaption, setLiveCaption] = useState<string>("");
  const [aiCaption, setAiCaption] = useState<string>("");

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relistenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTranscriptRef = useRef("");

  const speechTokenRef = useRef(0);
  const turnTokenRef = useRef(0);

  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const speakerOnRef = useRef(speakerOn);
  const selectedVoiceRef = useRef(selectedVoice);
  const busyRef = useRef(false);
  const lastAiTextRef = useRef("");
  const lastSentRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const synthUnlockedRef = useRef(false);
  const startListeningRef = useRef<() => void>(() => {});
  const callbacksRef = useRef({ personaId, conversationId, onTurnCompleted });

  openRef.current = open;
  mutedRef.current = muted;
  speakerOnRef.current = speakerOn;
  selectedVoiceRef.current = selectedVoice;
  callbacksRef.current = { personaId, conversationId, onTurnCompleted };

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VOICE_STORAGE_KEY);
      if (saved && TTS_VOICES.some((v) => v.id === saved)) setSelectedVoice(saved);
    } catch {}
  }, []);

  const getPlayer = useCallback(() => {
    if (!audioRef.current && typeof window !== "undefined") {
      const el = new Audio();
      el.setAttribute("playsinline", "true");
      el.preload = "auto";
      audioRef.current = el;
    }
    return audioRef.current;
  }, []);

  const clearTimers = useCallback(() => {
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
    if (relistenTimerRef.current) clearTimeout(relistenTimerRef.current);
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    safetyTimerRef.current = null;
    relistenTimerRef.current = null;
    silenceTimerRef.current = null;
  }, []);

  const unlockAudio = useCallback(() => {
    const player = getPlayer();
    if (player && !player.src) {
      try {
        player.muted = true;
        player.src = SILENT_WAV;
        const p = player.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            if (player.src === SILENT_WAV) player.pause();
            player.muted = false;
          }).catch(() => {
            player.muted = false;
          });
        }
      } catch {
        player.muted = false;
      }
    }
    if (!synthUnlockedRef.current && typeof window !== "undefined" && "speechSynthesis" in window) {
      synthUnlockedRef.current = true;
      try {
        window.speechSynthesis.getVoices();
        const primer = new SpeechSynthesisUtterance(" ");
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch {}
    }
  }, [getPlayer]);

  const stopSpeaking = useCallback(() => {
    speechTokenRef.current += 1;
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
    safetyTimerRef.current = null;
    try {
      ttsAbortRef.current?.abort();
    } catch {}
    ttsAbortRef.current = null;

    const player = audioRef.current;
    if (player) {
      player.onended = null;
      player.onerror = null;
      player.onloadedmetadata = null;
      try {
        player.pause();
      } catch {}
    }
    if (objectUrlRef.current) {
      try {
        URL.revokeObjectURL(objectUrlRef.current);
      } catch {}
      objectUrlRef.current = null;
    }
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    } catch {}
  }, []);

  const stopRecognition = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    pendingTranscriptRef.current = "";
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    try {
      rec?.abort();
    } catch {}
  }, []);

  const scheduleListen = useCallback((delayMs: number) => {
    if (relistenTimerRef.current) clearTimeout(relistenTimerRef.current);
    relistenTimerRef.current = setTimeout(() => {
      relistenTimerRef.current = null;
      startListeningRef.current();
    }, delayMs);
  }, []);

  const speakText = useCallback(
    async (text: string) => {
      stopSpeaking();
      stopRecognition();
      const token = speechTokenRef.current;
      const cleaned = cleanTextForSpeech(text);
      lastAiTextRef.current = cleaned;

      const finish = () => {
        if (token !== speechTokenRef.current) return;
        if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
        busyRef.current = false;
        if (!openRef.current) return;
        if (mutedRef.current) {
          setCallState("muted");
          return;
        }
        scheduleListen(POST_SPEECH_MIC_DELAY_MS);
      };

      if (!cleaned || !speakerOnRef.current) {
        finish();
        return;
      }

      busyRef.current = true;
      setCallState("speaking");
      setAudioBlocked(false);

      const armSafety = (ms: number) => {
        if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = setTimeout(finish, ms);
      };

      const speakWithDevice = () => {
        if (token !== speechTokenRef.current) return;
        if (typeof window === "undefined" || !("speechSynthesis" in window)) {
          finish();
          return;
        }
        setVoiceSource("browser");
        try {
          window.speechSynthesis.cancel();
        } catch {}
        const meta = TTS_VOICES.find((v) => v.id === selectedVoiceRef.current);
        const u = new SpeechSynthesisUtterance(cleaned);
        const v = pickBrowserVoice(meta?.lang || "en-GB");
        if (v) u.voice = v;
        u.lang = v?.lang || meta?.lang || "en-GB";
        u.rate = 1.03;
        u.onend = finish;
        u.onerror = finish;
        armSafety(Math.min(30000, 3000 + cleaned.length * 90));
        try {
          window.speechSynthesis.speak(u);
        } catch {
          finish();
        }
      };

      armSafety(16000);

      try {
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        const res = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: cleaned, voice: selectedVoiceRef.current }),
          signal: controller.signal,
        });
        if (token !== speechTokenRef.current) return;
        if (!res.ok) throw new Error(`tts_${res.status}`);
        const blob = await res.blob();
        if (token !== speechTokenRef.current) return;
        if (!blob || blob.size < 200) throw new Error("tts_empty");

        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        const player = getPlayer();
        if (!player) throw new Error("no_player");

        player.muted = false;
        player.onloadedmetadata = () => {
          if (token !== speechTokenRef.current) return;
          const d = player.duration;
          if (Number.isFinite(d) && d > 0) armSafety(Math.round(d * 1000) + 2000);
        };
        player.onended = finish;
        player.onerror = () => {
          if (token !== speechTokenRef.current) return;
          player.onended = null;
          player.onerror = null;
          speakWithDevice();
        };
        player.src = url;
        setVoiceSource("edge");

        try {
          await player.play();
        } catch (playErr: any) {
          if (token !== speechTokenRef.current) return;
          if (playErr?.name === "NotAllowedError") {
            player.onended = null;
            player.onerror = null;
            setAudioBlocked(true);
            finish();
            return;
          }
          player.onended = null;
          player.onerror = null;
          speakWithDevice();
        }
      } catch (err: any) {
        if (token !== speechTokenRef.current || err?.name === "AbortError") return;
        speakWithDevice();
      }
    },
    [getPlayer, scheduleListen, stopRecognition, stopSpeaking]
  );

  const sendUtterance = useCallback(
    async (spoken: string) => {
      stopRecognition();
      const cleanedSpoken = spoken.trim();
      if (!cleanedSpoken || looksLikeEcho(cleanedSpoken, lastAiTextRef.current)) {
        scheduleListen(200);
        return;
      }

      const now = Date.now();
      if (lastSentRef.current.text === cleanedSpoken.toLowerCase() && now - lastSentRef.current.at < 3500) {
        scheduleListen(250);
        return;
      }
      lastSentRef.current = { text: cleanedSpoken.toLowerCase(), at: now };

      const turn = ++turnTokenRef.current;
      busyRef.current = true;
      setCallState("thinking");
      setLiveCaption(cleanedSpoken);
      setAudioBlocked(false);

      try {
        chatAbortRef.current?.abort();
      } catch {}
      const controller = new AbortController();
      chatAbortRef.current = controller;

      try {
        const { personaId: pid, conversationId: cid } = callbacksRef.current;
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: cleanedSpoken,
            personaId: pid,
            conversationId: cid || undefined,
            stream: true,
            voiceCall: true,
          }),
          signal: controller.signal,
        });

        if (turn !== turnTokenRef.current || !openRef.current) return;

        if (res.status === 429) {
          const msg = "My free-tier quota is finished right now. Let's talk when it renews.";
          setAiCaption(msg);
          await speakText(msg);
          return;
        }

        if (!res.ok || !res.body) {
          throw new Error(`chat_${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedText = "";
        let finalReply = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (turn !== turnTokenRef.current || !openRef.current) return;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            try {
              const evt = JSON.parse(line.slice(6));
              if (evt.type === "chunk" && typeof evt.text === "string") {
                streamedText += evt.text;
                setAiCaption(streamedText);
              } else if (evt.type === "done") {
                finalReply = (typeof evt.reply === "string" && evt.reply.trim()) || streamedText;
              } else if (evt.type === "error") {
                throw new Error(evt.error || "stream_error");
              }
            } catch {}
          }
        }

        const replyText = (finalReply || streamedText).trim() || "Sorry, I didn't catch that. Say it again?";
        if (turn !== turnTokenRef.current || !openRef.current) return;

        setAiCaption(replyText);
        callbacksRef.current.onTurnCompleted?.(cleanedSpoken, replyText);
        await speakText(replyText);
      } catch (err: any) {
        if (err?.name === "AbortError" || turn !== turnTokenRef.current) return;
        busyRef.current = false;
        setAiCaption("Network hiccup. Say that again?");
        if (openRef.current && !mutedRef.current) scheduleListen(800);
      }
    },
    [scheduleListen, speakText, stopRecognition]
  );

  const startListening = useCallback(() => {
    if (!openRef.current || mutedRef.current || busyRef.current) return;
    if (recognitionRef.current) return;

    const SpeechRec =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;
    if (!SpeechRec) {
      setCallState("unsupported");
      setLiveCaption("Voice recognition isn't supported in this browser. Try Chrome or Safari.");
      return;
    }

    const rec = new SpeechRec();
    rec.lang = getRecognitionLang(selectedVoiceRef.current);
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;

    let finalText = "";
    let interimText = "";
    let fatal = false;
    let handled = false;
    pendingTranscriptRef.current = "";

    const commitCaptured = () => {
      if (handled || fatal) return;
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      const spoken = (finalText || interimText || pendingTranscriptRef.current).trim();
      if (!spoken) return;
      handled = true;
      void sendUtterance(spoken);
    };

    rec.onstart = () => {
      if (recognitionRef.current !== rec) return;
      setMicPermissionTip(false);
      setCallState("listening");
    };

    rec.onresult = (event: any) => {
      if (recognitionRef.current !== rec) return;
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = String(event.results[i][0]?.transcript || "").trim();
        if (!piece) continue;
        if (event.results[i].isFinal) {
          const lowerFinal = finalText.toLowerCase();
          const lowerPiece = piece.toLowerCase();
          if (!lowerFinal) finalText = piece;
          else if (lowerPiece.includes(lowerFinal)) finalText = piece;
          else if (!lowerFinal.includes(lowerPiece)) finalText = `${finalText} ${piece}`;
        } else {
          interim += `${piece} `;
        }
      }
      interimText = interim.trim();
      const shown = (finalText || interimText).trim();
      if (shown) {
        pendingTranscriptRef.current = shown;
        setLiveCaption(shown);
        // Auto-send quickly after a 950ms pause instead of waiting for slow browser silence timeout
        if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = setTimeout(commitCaptured, SILENCE_SUBMIT_MS);
      }
    };

    rec.onerror = (ev: any) => {
      if (recognitionRef.current !== rec) return;
      const code = ev?.error;
      if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") {
        fatal = true;
        setMicPermissionTip(true);
        setCallState("unsupported");
        setLiveCaption("Mic access is blocked. Allow microphone for this site, then call again.");
      }
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return;
      recognitionRef.current = null;
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (handled || fatal) return;
      handled = true;
      if (!openRef.current || mutedRef.current || busyRef.current) return;

      const spoken = (finalText || interimText || pendingTranscriptRef.current).trim();
      if (!spoken) {
        scheduleListen(200);
        return;
      }
      void sendUtterance(spoken);
    };

    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      scheduleListen(500);
    }
  }, [scheduleListen, sendUtterance]);

  startListeningRef.current = startListening;

  useEffect(() => {
    if (!open) return;

    unlockAudio();
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.getVoices();

    // Check mic permission state so we can show a helpful iOS/browser tip only if it isn't permanently allowed yet
    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (openRef.current && status.state !== "granted") {
            setMicPermissionTip(true);
          }
        })
        .catch(() => {});
    }

    setElapsedSec(0);
    setMuted(false);
    mutedRef.current = false;
    setSpeakerOn(true);
    speakerOnRef.current = true;
    setAudioBlocked(false);
    setVoiceSource(null);
    setLiveCaption("");
    lastSentRef.current = { text: "", at: 0 };
    busyRef.current = true;
    setCallState("connecting");

    const greeting = buildGreeting(userName);
    setAiCaption(greeting);
    const greetTimer = setTimeout(() => {
      if (openRef.current) void speakText(greeting);
    }, 250);

    const clock = setInterval(() => setElapsedSec((s) => s + 1), 1000);

    return () => {
      clearTimeout(greetTimer);
      clearInterval(clock);
      clearTimers();
      turnTokenRef.current += 1;
      try {
        chatAbortRef.current?.abort();
      } catch {}
      stopRecognition();
      stopSpeaking();
      busyRef.current = false;
      lastAiTextRef.current = "";
      setAiCaption("");
      setLiveCaption("");
      setMicPermissionTip(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleMute = () => {
    unlockAudio();
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    if (next) {
      stopRecognition();
      if (!busyRef.current) setCallState("muted");
    } else if (!busyRef.current) {
      startListening();
    }
  };

  const toggleSpeaker = () => {
    unlockAudio();
    const next = !speakerOn;
    setSpeakerOn(next);
    speakerOnRef.current = next;
    if (!next && callState === "speaking") {
      stopSpeaking();
      busyRef.current = false;
      if (openRef.current && !mutedRef.current) scheduleListen(150);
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

  const replayLast = () => {
    if (!aiCaption) return;
    unlockAudio();
    setSpeakerOn(true);
    speakerOnRef.current = true;
    turnTokenRef.current += 1;
    void speakText(aiCaption);
  };

  const sendCapturedNow = () => {
    const spoken = (pendingTranscriptRef.current || liveCaption).trim();
    if (!spoken || callState !== "listening") return;
    unlockAudio();
    void sendUtterance(spoken);
  };

  const endCall = () => {
    clearTimers();
    stopRecognition();
    stopSpeaking();
    onClose();
  };

  if (!open) return null;

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const secs = String(elapsedSec % 60).padStart(2, "0");
  const avatarMeta = AI_AVATARS[aiAvatar] || AI_AVATARS.teddy;
  const statusText: Record<CallState, string> = {
    connecting: "Connecting...",
    listening: "Listening...",
    thinking: "Thinking...",
    speaking: "Speaking...",
    muted: "Mic muted",
    unsupported: "Voice unavailable",
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b141a] via-[#0f1f24] to-[#081015] text-white p-6 sm:p-8">
      {/* Top Status + Voice Picker */}
      <div className="text-center space-y-2 pt-4 w-full max-w-xs">
        <p className="text-[11px] uppercase tracking-widest text-emerald-400 font-semibold">Bestie AI Live Call</p>
        <h2 className="text-2xl font-bold">{personaName}</h2>
        <p className="text-xs font-mono text-zinc-400">
          {mins}:{secs} • {statusText[callState]}
        </p>
        <div className="pt-1 flex items-center justify-center gap-2">
          <select
            value={selectedVoice}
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
        {micPermissionTip && (
          <p className="text-[10px] text-amber-300/90 leading-snug pt-1">
            iPhone tip: tap <strong className="text-white">aA</strong> in Safari → Website Settings → Microphone →{" "}
            <strong className="text-white">Allow</strong> so it stops asking every time.
          </p>
        )}
      </div>

      {/* Center Avatar + Captions */}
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
          {liveCaption && (
            <div className="space-y-1.5">
              <p className="text-xs text-zinc-300 italic">&ldquo;{liveCaption}&rdquo;</p>
              {callState === "listening" && pendingTranscriptRef.current && (
                <button
                  type="button"
                  onClick={sendCapturedNow}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                >
                  <Send className="w-3 h-3" />
                  <span>Send now</span>
                </button>
              )}
            </div>
          )}
          {aiCaption && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-emerald-200 flex items-center justify-center gap-1.5">
                <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{aiCaption}</span>
              </p>
              {(audioBlocked || callState === "listening" || callState === "muted") && (
                <button
                  type="button"
                  onClick={replayLast}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    audioBlocked
                      ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-200 animate-pulse"
                      : "bg-white/5 border-white/15 text-zinc-300 hover:bg-white/10"
                  }`}
                >
                  <Play className="w-3 h-3" />
                  <span>{audioBlocked ? "Tap to hear voice reply" : "Replay voice"}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Call Controls */}
      <div className="flex items-center gap-5 pb-6">
        <button
          type="button"
          onClick={toggleMute}
          className={`w-14 h-14 rounded-full flex items-center justify-center border transition-all ${
            muted ? "bg-white/20 border-white/40 text-white" : "bg-white/10 border-white/15 text-zinc-200 hover:bg-white/15"
          }`}
          title={muted ? "Unmute" : "Mute"}
        >
          {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        <button
          type="button"
          onClick={endCall}
          className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-2xl shadow-red-950/60 transition-transform active:scale-95"
          title="End Call"
        >
          <PhoneOff className="w-7 h-7" />
        </button>

        <button
          type="button"
          onClick={toggleSpeaker}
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
