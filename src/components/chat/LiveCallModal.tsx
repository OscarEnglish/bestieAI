"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { PhoneOff, Mic, MicOff, Volume2, VolumeX, Megaphone } from "lucide-react";
import { AI_AVATARS, AiAvatarId } from "./avatars";
import {
  DEFAULT_TTS_VOICE,
  TTS_VOICES,
  getPersonaVoiceProfile,
  CallEngine,
  CALL_ENGINE_STORAGE_KEY,
  getSavedCallEngine,
} from "@/lib/voice/voices";
import { CallTone, getToneProsody } from "@/lib/voice/callTone";
import { ContinuousCallRecorder } from "@/lib/audio/wavRecorder";
import { GeminiLiveCallSession } from "@/lib/voice/geminiLiveClient";

export interface LiveCallModalProps {
  open: boolean;
  onClose: () => void;
  personaId?: string;
  personaName: string;
  aiAvatar: AiAvatarId;
  conversationId?: string | null;
  userName?: string | null;
  initialReason?: string | null;
  callDirection?: "incoming" | "outgoing";
  onCallEnded?: (info: { direction: "incoming" | "outgoing"; durationSec: number }) => void;
  onTurnCompleted?: (userText: string, aiReply: string) => void;
}

type CallState = "connecting" | "listening" | "thinking" | "speaking" | "muted" | "unsupported";

const VOICE_STORAGE_KEY = "bestie_tts_voice_v2";
const SPEAKER_BOOST_STORAGE_KEY = "bestie_speaker_boost_v1";
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const POST_SPEECH_MIC_DELAY_MS = 220;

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
  initialReason,
  callDirection = "outgoing",
  onCallEnded,
  onTurnCompleted,
}: LiveCallModalProps) {
  const [callState, setCallState] = useState<CallState>("connecting");
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [speakerBoost, setSpeakerBoost] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [micPermissionTip, setMicPermissionTip] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState<string>(DEFAULT_TTS_VOICE);
  const [callEngine, setCallEngine] = useState<CallEngine>("gemini-live");
  const [voiceSource, setVoiceSource] = useState<"gemini-live" | "elevenlabs" | "edge" | "browser" | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const elapsedSecRef = useRef(0);
  const callEndedReportedRef = useRef(false);
  const [micLevel, setMicLevel] = useState(0.06);
  const [liveCaption, setLiveCaption] = useState<string>("");
  const [aiCaption, setAiCaption] = useState<string>("");

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const recorderRef = useRef<ContinuousCallRecorder | null>(null);
  const geminiLiveRef = useRef<GeminiLiveCallSession | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const turnAbortRef = useRef<AbortController | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const speechTokenRef = useRef(0);
  const turnTokenRef = useRef(0);

  const openRef = useRef(open);
  const mutedRef = useRef(muted);
  const speakerOnRef = useRef(speakerOn);
  const selectedVoiceRef = useRef(selectedVoice);
  const callEngineRef = useRef(callEngine);
  const busyRef = useRef(false);
  const synthUnlockedRef = useRef(false);
  const callbacksRef = useRef({ personaId, conversationId, onTurnCompleted });

  openRef.current = open;
  mutedRef.current = muted;
  speakerOnRef.current = speakerOn;
  selectedVoiceRef.current = selectedVoice;
  callEngineRef.current = callEngine;
  callbacksRef.current = { personaId, conversationId, onTurnCompleted };

  useEffect(() => {
    setCallEngine(getSavedCallEngine());
    const personaDefault = getPersonaVoiceProfile(personaName).voiceId;
    const perPersonaKey = `${VOICE_STORAGE_KEY}_${personaName || "default"}`;
    try {
      const saved = localStorage.getItem(perPersonaKey);
      if (saved && TTS_VOICES.some((v) => v.id === saved)) {
        setSelectedVoice(saved);
        return;
      }
    } catch {}
    setSelectedVoice(personaDefault || DEFAULT_TTS_VOICE);
  }, [personaName]);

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
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    safetyTimerRef.current = null;
    resumeTimerRef.current = null;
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

  const resumeCapture = useCallback((delayMs = POST_SPEECH_MIC_DELAY_MS) => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
      if (!openRef.current || busyRef.current) return;
      if (mutedRef.current) {
        recorderRef.current?.setCaptureActive(false);
        setCallState("muted");
        return;
      }
      if (recorderRef.current) {
        recorderRef.current.setCaptureActive(true);
        setCallState("listening");
      }
    }, delayMs);
  }, []);

  const speakText = useCallback(
    async (text: string, tone: CallTone = "neutral", endAfterSpeech = false) => {
      stopSpeaking();
      recorderRef.current?.setCaptureActive(false);
      const token = speechTokenRef.current;
      const cleaned = cleanTextForSpeech(text);
      const prosody = getToneProsody(tone);

      const finish = () => {
        if (token !== speechTokenRef.current) return;
        if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
        busyRef.current = false;
        if (!openRef.current) return;
        if (endAfterSpeech) {
          clearTimers();
          recorderRef.current?.stop();
          recorderRef.current = null;
          stopSpeaking();
          if (!callEndedReportedRef.current) {
            callEndedReportedRef.current = true;
            onCallEnded?.({ direction: callDirection, durationSec: elapsedSecRef.current });
          }
          onClose();
          return;
        }
        if (mutedRef.current) {
          setCallState("muted");
          return;
        }
        resumeCapture(POST_SPEECH_MIC_DELAY_MS);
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
        u.rate = prosody.browserRate;
        u.pitch = prosody.browserPitch;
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
          body: JSON.stringify({
            text: cleaned,
            voice: selectedVoiceRef.current,
            tone,
            engine: callEngineRef.current === "edge" ? "edge" : "elevenlabs",
          }),
          signal: controller.signal,
        });
        if (token !== speechTokenRef.current) return;
        if (!res.ok) throw new Error(`tts_${res.status}`);
        const usedEngine = res.headers.get("X-TTS-Engine") === "elevenlabs" ? "elevenlabs" : "edge";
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
        setVoiceSource(usedEngine);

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
    [clearTimers, getPlayer, onClose, resumeCapture, stopSpeaking]
  );

  const sendVoiceBlob = useCallback(
    async (audioBlob: Blob) => {
      if (!openRef.current || busyRef.current) return;
      const turn = ++turnTokenRef.current;
      busyRef.current = true;
      recorderRef.current?.setCaptureActive(false);
      setCallState("thinking");
      setLiveCaption("Listening processed...");
      setAudioBlocked(false);

      try {
        turnAbortRef.current?.abort();
      } catch {}
      const controller = new AbortController();
      turnAbortRef.current = controller;

      try {
        const { personaId: pid, conversationId: cid } = callbacksRef.current;
        const form = new FormData();
        form.append("audio", audioBlob, "voice.wav");
        if (pid) form.append("personaId", pid);
        if (cid) form.append("conversationId", cid);

        const res = await fetch("/api/voice-turn", {
          method: "POST",
          body: form,
          signal: controller.signal,
        });
        if (turn !== turnTokenRef.current || !openRef.current) return;

        const data = await res.json().catch(() => ({}));
        if (res.status === 429 || data?.quota_exhausted) {
          const msg = "My free-tier quota is finished right now. Let's talk when it renews.";
          setAiCaption(msg);
          await speakText(msg);
          return;
        }
        if (!res.ok) throw new Error(`voice_turn_${res.status}`);

        const transcript = typeof data?.transcript === "string" ? data.transcript.trim() : "";
        const reply = typeof data?.reply === "string" ? data.reply.trim() : "";
        const tone = (typeof data?.tone === "string" ? data.tone : "neutral") as CallTone;
        const endCallFlag = Boolean(data?.end_call);

        // Silence / noise clip -> quietly go right back to listening
        if (!transcript || !reply) {
          busyRef.current = false;
          setLiveCaption("");
          resumeCapture(120);
          return;
        }

        setLiveCaption(transcript);
        setAiCaption(reply);
        callbacksRef.current.onTurnCompleted?.(transcript, reply);
        await speakText(reply, tone, endCallFlag);
      } catch (err: any) {
        if (err?.name === "AbortError" || turn !== turnTokenRef.current) return;
        busyRef.current = false;
        setLiveCaption("");
        if (openRef.current && !mutedRef.current) resumeCapture(400);
      }
    },
    [resumeCapture, speakText]
  );

  // One continuous mic session for the whole call (no freezing on iPhone after turn #1!)
  useEffect(() => {
    if (!open) return;

    unlockAudio();
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.getVoices();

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
    elapsedSecRef.current = 0;
    callEndedReportedRef.current = false;
    setMuted(false);
    mutedRef.current = false;
    setSpeakerOn(true);
    speakerOnRef.current = true;
    setAudioBlocked(false);
    setVoiceSource(null);
    setLiveCaption("");
    setMicLevel(0.06);
    busyRef.current = true;
    setCallState("connecting");

    let cancelled = false;

    const startFallbackRecorder = () => {
      const recorder = new ContinuousCallRecorder({
        onLevel: (level) => setMicLevel(level),
        onUtteranceReady: (blob) => {
          void sendVoiceBlob(blob);
        },
      });
      recorderRef.current = recorder;
      recorder
        .start()
        .then(() => {
          if (cancelled || !openRef.current) return;
          setMicPermissionTip(false);
          const greeting = initialReason
            ? `Hey! Calling you now like we planned. What's up?`
            : buildGreeting(userName);
          setAiCaption(greeting);
          void speakText(greeting, "happy", false);
        })
        .catch(() => {
          if (cancelled || !openRef.current) return;
          busyRef.current = false;
          setMicPermissionTip(true);
          setCallState("unsupported");
          setLiveCaption("Microphone permission is needed for voice calls.");
        });
    };

    const activeEngine = getSavedCallEngine();
    if (activeEngine === "gemini-live") {
      fetch("/api/live-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaId,
          conversationId,
        }),
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`token_${r.status}`))))
        .then(async (cfg) => {
          if (cancelled || !openRef.current) return;
          const liveSession = new GeminiLiveCallSession({
            onStateChange: (st) => {
              if (!openRef.current || mutedRef.current) return;
              busyRef.current = st !== "listening";
              setCallState(st);
            },
            onMicLevel: (lvl) => setMicLevel(lvl),
            onUserTranscript: (txt) => setLiveCaption(txt),
            onAiTranscript: (txt) => setAiCaption(txt),
            onTurnComplete: (userText, aiText) => {
              callbacksRef.current.onTurnCompleted?.(userText, aiText);
              if (/\b(cut the call|end the call|hang up)\b/i.test(userText)) {
                setTimeout(() => {
                  if (openRef.current) endCall();
                }, 900);
              }
            },
            onError: () => {
              // Seamless fallback to ElevenLabs/Edge recorder if Live WebSocket drops
              if (!openRef.current || cancelled) return;
              geminiLiveRef.current?.close();
              geminiLiveRef.current = null;
              if (!recorderRef.current) startFallbackRecorder();
            },
          });
          geminiLiveRef.current = liveSession;
          let savedBoost = false;
          try {
            savedBoost = localStorage.getItem(SPEAKER_BOOST_STORAGE_KEY) === "1";
          } catch {}
          setSpeakerBoost(savedBoost);
          liveSession.setSpeakerBoost(savedBoost);
          const greetingPrompt = initialReason
            ? "You just rang the user as scheduled and they picked up. Greet them naturally in 1 short sentence."
            : "The user just started a voice call with you. Greet them warmly first in 1 short sentence.";
          await liveSession.connect({
            token: cfg.token,
            models: cfg.models,
            voiceName: cfg.voiceName,
            systemInstruction: cfg.systemInstruction,
            greetingPrompt,
            onRefreshToken: async () => {
              const r = await fetch("/api/live-token", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ personaId, conversationId }),
              });
              if (!r.ok) return null;
              const d = await r.json().catch(() => null);
              return typeof d?.token === "string" ? d.token : null;
            },
          });
          if (!cancelled && openRef.current) {
            setMicPermissionTip(false);
            setVoiceSource("gemini-live");
            busyRef.current = false;
          }
        })
        .catch(() => {
          if (cancelled || !openRef.current) return;
          geminiLiveRef.current?.close();
          geminiLiveRef.current = null;
          startFallbackRecorder();
        });
    } else {
      startFallbackRecorder();
    }

    const clock = setInterval(() => {
      elapsedSecRef.current += 1;
      setElapsedSec(elapsedSecRef.current);
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(clock);
      clearTimers();
      turnTokenRef.current += 1;
      try {
        turnAbortRef.current?.abort();
      } catch {}
      geminiLiveRef.current?.close();
      geminiLiveRef.current = null;
      recorderRef.current?.stop();
      recorderRef.current = null;
      stopSpeaking();
      busyRef.current = false;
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
    if (geminiLiveRef.current) {
      geminiLiveRef.current.setMuted(next);
      setCallState(next ? "muted" : "listening");
      return;
    }
    if (next) {
      recorderRef.current?.setCaptureActive(false);
      if (!busyRef.current) setCallState("muted");
    } else if (!busyRef.current) {
      recorderRef.current?.setCaptureActive(true);
      setCallState("listening");
    }
  };

  const toggleSpeaker = () => {
    unlockAudio();
    const next = !speakerOn;
    setSpeakerOn(next);
    speakerOnRef.current = next;
    if (geminiLiveRef.current) {
      geminiLiveRef.current.setSpeakerMuted(!next);
      return;
    }
    if (!next && callState === "speaking") {
      stopSpeaking();
      busyRef.current = false;
      if (openRef.current && !mutedRef.current) resumeCapture(150);
    }
  };

  const toggleSpeakerBoost = () => {
    unlockAudio();
    const next = !speakerBoost;
    setSpeakerBoost(next);
    try {
      localStorage.setItem(SPEAKER_BOOST_STORAGE_KEY, next ? "1" : "0");
    } catch {}
    geminiLiveRef.current?.setSpeakerBoost(next);
  };

  const handleVoiceChange = (nextVoice: string) => {
    unlockAudio();
    setSelectedVoice(nextVoice);
    selectedVoiceRef.current = nextVoice;
    try {
      localStorage.setItem(`${VOICE_STORAGE_KEY}_${personaName || "default"}`, nextVoice);
    } catch {}
  };

  const handleEngineChange = (nextEngine: CallEngine) => {
    unlockAudio();
    setCallEngine(nextEngine);
    callEngineRef.current = nextEngine;
    try {
      localStorage.setItem(CALL_ENGINE_STORAGE_KEY, nextEngine);
    } catch {}
  };

  const handleOrbTap = () => {
    unlockAudio();
    if (geminiLiveRef.current) {
      if (callState === "speaking") {
        geminiLiveRef.current.interrupt();
      } else if (callState === "listening") {
        geminiLiveRef.current.finishTurn();
      }
      return;
    }
    // Tap while AI is speaking -> interrupt & start listening immediately (like ChatGPT!)
    if (callState === "speaking") {
      stopSpeaking();
      busyRef.current = false;
      if (!mutedRef.current) resumeCapture(80);
      return;
    }
    // Tap while listening -> send current spoken audio immediately without waiting for silence
    if (callState === "listening") {
      const blob = recorderRef.current?.flushNow();
      if (blob) void sendVoiceBlob(blob);
    }
  };

  const endCall = () => {
    clearTimers();
    geminiLiveRef.current?.close();
    geminiLiveRef.current = null;
    recorderRef.current?.stop();
    recorderRef.current = null;
    stopSpeaking();
    if (!callEndedReportedRef.current) {
      callEndedReportedRef.current = true;
      onCallEnded?.({ direction: callDirection, durationSec: elapsedSecRef.current });
    }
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
    unsupported: "Mic blocked",
  };

  const orbScale = callState === "listening" ? 1 + (micLevel - 0.06) * 0.35 : 1;

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0b141a] via-[#0f1f24] to-[#081015] text-white p-6 sm:p-8">
      {/* Top Status + Voice Picker */}
      <div className="text-center space-y-2 pt-4 w-full max-w-xs">
        <p className="text-[11px] uppercase tracking-widest text-emerald-400 font-semibold">Bestie AI Live Call</p>
        <h2 className="text-2xl font-bold">{personaName}</h2>
        <p className="text-xs font-mono text-zinc-400">
          {mins}:{secs} • {statusText[callState]}
        </p>
        <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
          <select
            value={callEngine}
            onChange={(e) => handleEngineChange(e.target.value as CallEngine)}
            aria-label="Choose call engine"
            className="bg-white/10 hover:bg-white/15 border border-white/15 rounded-full px-2.5 py-1 text-[11px] font-medium text-sky-200 outline-none cursor-pointer"
          >
            <option value="gemini-live" className="bg-[#111b21] text-white">
              Gemini Live
            </option>
            <option value="elevenlabs" className="bg-[#111b21] text-white">
              ElevenLabs
            </option>
            <option value="edge" className="bg-[#111b21] text-white">
              Edge TTS
            </option>
          </select>
          {callEngine !== "gemini-live" && (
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
          )}
          {voiceSource && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-zinc-400">
              {voiceSource === "gemini-live"
                ? "Gemini Live"
                : voiceSource === "elevenlabs"
                ? "ElevenLabs"
                : voiceSource === "edge"
                ? "Edge HD"
                : "Device"}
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

      {/* Center ChatGPT-style Reactive Voice Orb + Captions */}
      <div className="flex flex-col items-center gap-6 max-w-sm text-center">
        <button
          type="button"
          onClick={handleOrbTap}
          aria-label="Voice orb"
          style={{ transform: `scale(${orbScale.toFixed(3)})` }}
          className="relative flex items-center justify-center transition-transform duration-75 focus:outline-none"
        >
          <span
            className={`absolute w-40 h-40 rounded-full border-2 ${
              callState === "speaking"
                ? "border-emerald-400/60 animate-ping"
                : callState === "listening"
                ? "border-sky-400/50"
                : callState === "thinking"
                ? "border-amber-400/50 animate-pulse"
                : "border-white/10"
            }`}
          />
          <div
            className={`w-28 h-28 rounded-full bg-gradient-to-br ${avatarMeta.bg} border-4 border-white/20 shadow-2xl flex items-center justify-center text-5xl`}
          >
            {avatarMeta.emoji}
          </div>
        </button>

        <div className="space-y-3 min-h-[84px]">
          {liveCaption && <p className="text-xs text-zinc-400 italic">&ldquo;{liveCaption}&rdquo;</p>}
          {aiCaption && (
            <p className="text-sm font-medium text-emerald-200 flex items-center justify-center gap-1.5">
              <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{aiCaption}</span>
            </p>
          )}
          {audioBlocked && aiCaption && (
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                void speakText(aiCaption);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 animate-pulse"
            >
              Tap to unmute audio
            </button>
          )}
        </div>
      </div>

      {/* Bottom Call Controls */}
      <div className="flex items-start gap-4 sm:gap-5 pb-6">
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={toggleMute}
            className={`w-14 h-14 rounded-full flex items-center justify-center border transition-all ${
              muted ? "bg-white/20 border-white/40 text-white" : "bg-white/10 border-white/15 text-zinc-200 hover:bg-white/15"
            }`}
            title={muted ? "Unmute mic" : "Mute mic"}
          >
            {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>
          <span className="text-[10px] text-zinc-400">{muted ? "Muted" : "Mic"}</span>
        </div>

        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={toggleSpeakerBoost}
            className={`w-14 h-14 rounded-full flex items-center justify-center border transition-all ${
              speakerBoost
                ? "bg-amber-500/25 border-amber-400/60 text-amber-300 shadow-lg shadow-amber-950/40"
                : "bg-white/10 border-white/15 text-zinc-200 hover:bg-white/15"
            }`}
            title="Loud Boost (amplifies AI voice volume; browsers cannot switch phone earpiece)"
          >
            <Megaphone className="w-6 h-6" />
          </button>
          <span className="text-[10px] text-zinc-400">{speakerBoost ? "Boost ON" : "Boost"}</span>
        </div>

        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={endCall}
            className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-2xl shadow-red-950/60 transition-transform active:scale-95"
            title="End Call"
          >
            <PhoneOff className="w-7 h-7" />
          </button>
          <span className="text-[10px] text-zinc-400">End</span>
        </div>

        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={toggleSpeaker}
            className={`w-14 h-14 rounded-full flex items-center justify-center border transition-all ${
              !speakerOn
                ? "bg-white/20 border-white/40 text-white"
                : "bg-emerald-500/20 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/30"
            }`}
            title={speakerOn ? "AI Voice On (tap to mute AI)" : "AI Voice Muted (tap to unmute)"}
          >
            {speakerOn ? <Volume2 className="w-6 h-6" /> : <VolumeX className="w-6 h-6" />}
          </button>
          <span className="text-[10px] text-zinc-400">{speakerOn ? "Voice" : "Silent"}</span>
        </div>
      </div>
    </div>
  );
}
