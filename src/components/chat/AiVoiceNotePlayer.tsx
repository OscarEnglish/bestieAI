"use client";

import React, { useState, useRef, useEffect } from "react";
import { Play, Pause, Loader2, Mic } from "lucide-react";
import { getSavedVoiceEngine } from "@/lib/voice/voices";

export interface AiVoiceNotePlayerProps {
  text: string;
  voiceId: string;
  genderLabel: string;
  initialAudioUrl?: string | null;
}

const WAVE_HEIGHTS = [35, 62, 48, 84, 52, 92, 68, 42, 78, 95, 58, 44, 72, 88, 50, 64, 40, 74, 56, 38];

export function AiVoiceNotePlayer({
  text,
  voiceId,
  genderLabel,
  initialAudioUrl = null,
}: AiVoiceNotePlayerProps) {
  const [audioUrl, setAudioUrl] = useState<string | null>(initialAudioUrl);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [durationSec, setDurationSec] = useState<number | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      try {
        audioRef.current?.pause();
      } catch {}
    };
  }, []);

  const ensureAndPlay = async () => {
    setError(null);
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }

    let url = audioUrl;
    if (!url) {
      setLoading(true);
      try {
        const res = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, voice: voiceId, engine: getSavedVoiceEngine() }),
        });
        if (!res.ok) throw new Error("Voice unavailable");
        const blob = await res.blob();
        url = URL.createObjectURL(blob);
        setAudioUrl(url);
      } catch {
        setError("Couldn't load audio — tap Show transcript");
        setLoading(false);
        return;
      } finally {
        setLoading(false);
      }
    }

    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.setAttribute("playsinline", "true");
    }
    const player = audioRef.current;
    if (player.src !== url) {
      player.src = url;
    }
    player.onloadedmetadata = () => {
      if (Number.isFinite(player.duration) && player.duration > 0) {
        setDurationSec(Math.round(player.duration));
      }
    };
    player.ontimeupdate = () => {
      if (player.duration > 0) {
        setProgress(player.currentTime / player.duration);
      }
    };
    player.onended = () => {
      setPlaying(false);
      setProgress(0);
    };
    player.onerror = () => {
      setPlaying(false);
      setError("Audio playback failed");
    };

    try {
      await player.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
      setError("Tap again to play");
    }
  };

  const formatDur = (sec: number | null) => {
    if (!sec) return "0:05";
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div className="space-y-2 min-w-[210px] max-w-[290px]">
      <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-2xl bg-black/30 border border-emerald-500/25">
        <button
          type="button"
          onClick={ensureAndPlay}
          disabled={loading}
          aria-label={playing ? "Pause voice note" : "Play voice note"}
          className="w-9 h-9 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center shrink-0 shadow-md transition-transform active:scale-95 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : playing ? (
            <Pause className="w-4 h-4" />
          ) : (
            <Play className="w-4 h-4 ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-center gap-[2px] h-6">
            {WAVE_HEIGHTS.map((h, i) => {
              const filled = i / WAVE_HEIGHTS.length <= progress;
              return (
                <span
                  key={i}
                  style={{ height: `${Math.round((h / 100) * 22)}px` }}
                  className={`flex-1 rounded-full transition-colors ${
                    filled ? "bg-emerald-400" : playing ? "bg-emerald-300/45" : "bg-zinc-500/50"
                  }`}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] text-zinc-400">
            <span className="inline-flex items-center gap-1 text-emerald-300/90 font-medium">
              <Mic className="w-2.5 h-2.5" />
              Voice note • {genderLabel}
            </span>
            <span className="font-mono">{formatDur(durationSec)}</span>
          </div>
        </div>
      </div>

      {error && <p className="text-[10px] text-amber-300">{error}</p>}

      <button
        type="button"
        onClick={() => setShowTranscript((prev) => !prev)}
        className="text-[11px] text-zinc-400 hover:text-emerald-300 underline decoration-zinc-600 underline-offset-2"
      >
        {showTranscript ? "Hide transcript" : "Show transcript"}
      </button>

      {showTranscript && (
        <p className="text-xs text-zinc-200/90 leading-relaxed bg-black/25 border border-white/10 rounded-xl px-2.5 py-2">
          {text}
        </p>
      )}
    </div>
  );
}
