"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  RotateCcw,
  Brain,
  Key,
  MoreVertical,
  ChevronDown,
  SquarePen,
  Palette,
  Activity,
  BellRing,
  Globe,
  LogOut,
  UserCircle2,
  ImagePlus,
  History,
  Download,
  Phone,
  BookOpen,
  Music2,
  Volume2,
} from "lucide-react";
import { CHAT_THEMES, ChatThemeId } from "./themes";
import { AI_AVATARS, AiAvatarId } from "./avatars";
import { APP_VERSION, APP_NAME, APP_BRAND } from "@/lib/version";
import {
  RINGTONES,
  RingtoneId,
  getSavedRingtone,
  saveRingtone,
  previewRingtone,
} from "@/lib/voice/ringtones";

export interface PersonaInfo {
  id: string;
  name: string;
  temperament: string;
}

export interface ChatHeaderProps {
  persona: PersonaInfo | null;
  allPersonas: PersonaInfo[];
  onSelectPersona: (persona: PersonaInfo) => void;
  tier: string;
  streakDays?: number;
  mood: "NEUTRAL" | "ANNOYED" | "ANGRY";
  isTyping: boolean;
  isRecordingAudio?: boolean;
  isLocked: boolean;
  isAdmin?: boolean;
  hasGeminiKey: boolean;
  onReset: () => void;
  resetting: boolean;
  onOpenMemories: () => void;
  onOpenKeyModal: () => void;
  onNewChat?: () => void;
  onStartCall?: () => void;
  onOpenTutorial?: () => void;
  onOpenConversations?: () => void;
  conversationsCount?: number;
  onSimulateRoutine?: () => void;
  onSyncWorldFeed?: () => void;
  syncingWorld?: boolean;
  themeId?: ChatThemeId;
  onSelectTheme?: (id: ChatThemeId) => void;
  aiAvatar?: AiAvatarId;
  personaNickname?: string | null;
  onOpenProfileModal?: () => void;
  hasCustomWallpaper?: boolean;
  onUploadWallpaper?: (dataUrl: string) => void;
  onClearWallpaper?: () => void;
  wallpaperDim?: number;
  onChangeWallpaperDim?: (dim: number) => void;
  pushEnabled?: boolean;
  onTogglePush?: () => void;
  memoriesCount: number;
}

export function ChatHeader({
  persona,
  allPersonas,
  onSelectPersona,
  tier,
  streakDays = 0,
  mood,
  isTyping,
  isRecordingAudio = false,
  isLocked,
  isAdmin = false,
  hasGeminiKey,
  onReset,
  resetting,
  onOpenMemories,
  onOpenKeyModal,
  onNewChat,
  onStartCall,
  onOpenTutorial,
  onOpenConversations,
  conversationsCount = 0,
  onSimulateRoutine,
  onSyncWorldFeed,
  syncingWorld = false,
  themeId = "midnight",
  onSelectTheme,
  aiAvatar = "teddy",
  personaNickname,
  onOpenProfileModal,
  hasCustomWallpaper = false,
  onUploadWallpaper,
  onClearWallpaper,
  wallpaperDim = 62,
  onChangeWallpaperDim,
  pushEnabled = false,
  onTogglePush,
  memoriesCount,
}: ChatHeaderProps) {
  const router = useRouter();
  const [showMenu, setShowMenu] = useState(false);
  const [updateCheckMsg, setUpdateCheckMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const isAngry = mood === "ANGRY";
  const theme = CHAT_THEMES[themeId] || CHAT_THEMES.midnight;

  const handleManualUpdateCheck = async () => {
    try {
      setCheckingUpdate(true);
      setUpdateCheckMsg(null);
      const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
      const data = await res.json();
      if (data?.version && data.version !== APP_VERSION) {
        window.location.reload();
      } else {
        setUpdateCheckMsg(`Up to date (v${APP_VERSION})`);
      }
    } catch {
      setUpdateCheckMsg("Could not check updates");
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    if (!showMenu) return;

    const handlePointerDown = (e: PointerEvent | MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (menuContainerRef.current && target && !menuContainerRef.current.contains(target)) {
        setShowMenu(false);
      }
    };

    const handleKeyOrFocus = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (e.type === "keydown") {
        setShowMenu(false);
        return;
      }
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) {
        setShowMenu(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("focusin", handleKeyOrFocus, true);
    document.addEventListener("keydown", handleKeyOrFocus, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("focusin", handleKeyOrFocus, true);
      document.removeEventListener("keydown", handleKeyOrFocus, true);
    };
  }, [showMenu]);

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    setShowMenu(false);
    router.push("/login");
    router.refresh();
  };

  return (
    <header
      style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      className={`min-h-[3.5rem] pb-2 px-3 sm:px-4 ${theme.barBg} border-b border-white/10 flex items-center justify-between gap-2 z-20 shrink-0 transition-colors duration-500`}
    >
      {/* Left: Avatar, Name & Status (WhatsApp-clean, never overflows) */}
      <div data-tour="header-profile" className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 rounded-xl">
        <div className="relative shrink-0">
          <div
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-lg shadow-md transition-colors ${
              isAngry
                ? "bg-red-700 text-white ring-2 ring-red-500 animate-pulse"
                : `bg-gradient-to-br ${AI_AVATARS[aiAvatar]?.bg || "from-emerald-500 to-teal-700"} text-white`
            }`}
          >
            {AI_AVATARS[aiAvatar]?.emoji || "🧸"}
          </div>
          <span
            className={`absolute bottom-0 right-0 w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border-2 border-[#202c33] ${
              isAngry ? "bg-red-500" : "bg-emerald-400"
            }`}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <h1 className="text-sm font-semibold text-[#e9edef] leading-tight truncate">
              {personaNickname || persona?.name || "Bestie AI"}
            </h1>

            {/* Persona Switcher on larger screens only; mobile uses the ⋮ menu */}
            {allPersonas.length > 1 && (
              <div className="relative group hidden md:block shrink-0">
                <select
                  value={persona?.id || ""}
                  onChange={(e) => {
                    const next = allPersonas.find((p) => p.id === e.target.value);
                    if (next) onSelectPersona(next);
                  }}
                  className="appearance-none bg-[#111b21] hover:bg-[#2a3942] text-[11px] font-medium text-emerald-400 border border-emerald-500/30 rounded px-2 py-0.5 pr-4 cursor-pointer outline-none transition-colors"
                  title="Switch Persona"
                >
                  {allPersonas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.name.toUpperCase().includes("AI-2") ? "Male" : "Female"})
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-2.5 h-2.5 text-emerald-400 absolute right-1 top-1.5 pointer-events-none" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-[#8696a0] leading-none mt-0.5 truncate">
            <span className={isRecordingAudio || isTyping ? "text-emerald-400 font-medium" : ""}>
              {isAngry
                ? "angry • cooling down"
                : isRecordingAudio
                ? "recording audio..."
                : isTyping
                ? "typing..."
                : isLocked
                ? "locked out"
                : "online"}
            </span>
            <span>•</span>
            <span className="text-emerald-300/90 font-medium">{tier}</span>
            {streakDays > 0 && (
              <>
                <span>•</span>
                <span title={`${streakDays}-day chat streak`} className="text-amber-300 font-semibold">
                  🔥 {streakDays}d
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Right: WhatsApp-tidy Actions (Call, New Chat, ⋮ Menu — everything else lives inside ⋮) */}
      <div ref={menuContainerRef} className="flex items-center gap-0.5 sm:gap-1 relative shrink-0">
        {isAdmin && !hasGeminiKey && (
          <button
            onClick={onOpenKeyModal}
            className="hidden sm:flex items-center gap-1 text-[11px] font-medium text-amber-300 bg-amber-950/60 border border-amber-500/50 px-2 py-1 rounded-lg hover:bg-amber-900/60 transition-colors"
          >
            <Key className="w-3.5 h-3.5 text-amber-400" />
            <span>Set Gemini Key</span>
          </button>
        )}

        {/* WhatsApp-positioned Live Call Button */}
        {onStartCall && (
          <button
            type="button"
            data-tour="live-call-btn"
            onClick={onStartCall}
            title="Start Live Voice Call"
            aria-label="Start Live Voice Call"
            className="p-2 rounded-full text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/15 transition-colors"
          >
            <Phone className="w-4 h-4" />
          </button>
        )}

        {/* New Chat Button */}
        {onNewChat && (
          <button
            onClick={onNewChat}
            title="Start New Conversation"
            aria-label="Start New Conversation"
            className="p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <SquarePen className="w-4 h-4" />
          </button>
        )}

        {/* More Menu Toggle (Always visible on every screen size) */}
        <button
          data-tour="menu-btn"
          onClick={() => setShowMenu((prev) => !prev)}
          className="p-2 rounded-full text-[#aebac1] hover:text-[#e9edef] hover:bg-[#374248] transition-colors shrink-0"
          title="Settings & Tools"
          aria-label="Settings & Tools"
        >
          <MoreVertical className="w-5 h-5" />
        </button>

        {/* Dropdown Menu (compact half-height, scrollable for remaining options) */}
        {showMenu && (
          <div className="absolute right-0 top-12 w-64 max-h-[48vh] overflow-y-auto overscroll-contain bg-[#233138] border border-[#2a3942] rounded-xl shadow-2xl py-2 z-50 animate-in fade-in zoom-in-95 duration-150">
            <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8696a0] border-b border-[#2a3942]">
              Bestie AI Options
            </div>

            {/* Previous Conversations (moved inside ⋮ for tidy WhatsApp header) */}
            {onOpenConversations && (
              <button
                type="button"
                onClick={() => {
                  onOpenConversations();
                  setShowMenu(false);
                }}
                className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center justify-between transition-colors border-b border-[#2a3942]"
              >
                <span className="flex items-center gap-2.5">
                  <History className="w-4 h-4 text-emerald-400" />
                  <span>Previous Conversations</span>
                </span>
                <span className="text-[10px] font-mono text-zinc-400">{conversationsCount}</span>
              </button>
            )}

            {/* Persona Switcher */}
            {allPersonas.length > 1 && (
              <div className="px-3 py-2 border-b border-[#2a3942]">
                <label className="text-xs text-[#8696a0] block mb-1">Switch Persona:</label>
                <select
                  value={persona?.id || ""}
                  onChange={(e) => {
                    const nextP = allPersonas.find((p) => p.id === e.target.value);
                    if (nextP) {
                      onSelectPersona(nextP);
                      setShowMenu(false);
                    }
                  }}
                  className="w-full text-xs font-semibold text-[#e9edef] bg-[#111b21] border border-[#2a3942] rounded-lg px-2 py-1.5 outline-none cursor-pointer"
                >
                  {allPersonas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.name.toUpperCase().includes("AI-2") ? "Male" : "Female"})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Dev Reset (Admin Only) */}
            {isAdmin && (
              <button
                onClick={() => {
                  onReset();
                  setShowMenu(false);
                }}
                disabled={resetting}
                className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
              >
                <RotateCcw className={`w-4 h-4 text-red-400 ${resetting ? "animate-spin" : ""}`} />
                <span>Dev Reset (Clear Cooldown)</span>
              </button>
            )}

            {/* Profile & AI Avatar */}
            {onOpenProfileModal && (
              <button
                onClick={() => {
                  onOpenProfileModal();
                  setShowMenu(false);
                }}
                className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
              >
                <UserCircle2 className="w-4 h-4 text-sky-400" />
                <span>My Profile &amp; AI Avatar</span>
              </button>
            )}

            {/* Learned Memories */}
            <button
              onClick={() => {
                onOpenMemories();
                setShowMenu(false);
              }}
              className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
            >
              <Brain className="w-4 h-4 text-emerald-400" />
              <span>View Learned Memories ({memoriesCount})</span>
            </button>

            {/* Chat Theme Selector */}
            {onSelectTheme && (
              <div className="px-3 py-2 border-b border-[#2a3942]">
                <label className="text-xs text-[#8696a0] flex items-center gap-1.5 mb-2">
                  <Palette className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Chat Theme:</span>
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(Object.keys(CHAT_THEMES) as ChatThemeId[]).map((id) => {
                    const t = CHAT_THEMES[id];
                    const active = themeId === id && !hasCustomWallpaper;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSelectTheme(id)}
                        title={t.name}
                        className={`h-7 rounded-lg bg-gradient-to-br ${t.swatch} transition-all ${
                          active ? "ring-2 ring-white scale-105" : "opacity-70 hover:opacity-100"
                        }`}
                      />
                    );
                  })}
                </div>
                {onUploadWallpaper && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <label className="flex-1 cursor-pointer px-2.5 py-1.5 rounded-lg bg-[#111b21] hover:bg-[#1a2830] border border-[#2a3942] text-[11px] text-zinc-200 flex items-center justify-center gap-1.5">
                      <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Gallery Wallpaper</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          const img = new Image();
                          img.onload = () => {
                            const maxDim = 1080;
                            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                            const canvas = document.createElement("canvas");
                            canvas.width = Math.round(img.width * scale);
                            canvas.height = Math.round(img.height * scale);
                            const ctx = canvas.getContext("2d");
                            ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
                            onUploadWallpaper(canvas.toDataURL("image/jpeg", 0.72));
                            setShowMenu(false);
                          };
                          img.src = URL.createObjectURL(file);
                        }}
                      />
                    </label>
                    {hasCustomWallpaper && onClearWallpaper && (
                      <button
                        type="button"
                        onClick={() => {
                          onClearWallpaper();
                          setShowMenu(false);
                        }}
                        className="px-2 py-1.5 rounded-lg bg-red-950/50 hover:bg-red-900/60 text-[11px] text-red-300"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                )}
                {hasCustomWallpaper && onChangeWallpaperDim && (
                  <div className="mt-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-[#8696a0]">
                      <span>Bright</span>
                      <span>Wallpaper Darkness</span>
                      <span>Dark</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={88}
                      value={wallpaperDim}
                      onChange={(e) => onChangeWallpaperDim(Number(e.target.value))}
                      className="w-full h-1.5 bg-[#111b21] rounded-lg appearance-none cursor-pointer accent-emerald-400"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Call Ringtone Picker */}
            <div className="px-3 py-2 border-b border-[#111b21] space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-[#8696a0]">
                <span className="flex items-center gap-1.5">
                  <Music2 className="w-3.5 h-3.5 text-emerald-400" />
                  Call Ringtone
                </span>
                <button
                  type="button"
                  onClick={() => previewRingtone(getSavedRingtone())}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#111b21] hover:bg-emerald-500/20 text-emerald-300 transition-colors"
                >
                  <Volume2 className="w-3 h-3" />
                  Test
                </button>
              </div>
              <select
                defaultValue={typeof window !== "undefined" ? getSavedRingtone() : "classic"}
                onChange={(e) => {
                  const id = e.target.value as RingtoneId;
                  saveRingtone(id);
                  previewRingtone(id);
                }}
                aria-label="Call Ringtone"
                className="w-full bg-[#111b21] border border-white/10 rounded-lg px-2 py-1 text-xs text-[#e9edef] outline-none"
              >
                {RINGTONES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Notifications Toggle */}
            {onTogglePush && (
              <button
                onClick={() => {
                  onTogglePush();
                  setShowMenu(false);
                }}
                className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors border-b border-[#111b21]"
              >
                <BellRing className={`w-4 h-4 ${pushEnabled ? "text-emerald-400" : "text-zinc-400"}`} />
                <span>{pushEnabled ? "Check-In Alerts: ON" : "Enable Check-In Alerts"}</span>
              </button>
            )}

            {/* Admin-Only Tools */}
            {isAdmin && (
              <>
                {/* Simulate Routine Check-In */}
                {onSimulateRoutine && (
                  <button
                    onClick={() => {
                      onSimulateRoutine();
                      setShowMenu(false);
                    }}
                    className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
                  >
                    <BellRing className="w-4 h-4 text-sky-400" />
                    <span>Simulate Routine Check-In</span>
                  </button>
                )}

                {/* Sync World Feed */}
                {onSyncWorldFeed && (
                  <button
                    onClick={() => {
                      onSyncWorldFeed();
                      setShowMenu(false);
                    }}
                    disabled={syncingWorld}
                    className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors disabled:opacity-50"
                  >
                    <Globe className={`w-4 h-4 text-cyan-400 ${syncingWorld ? "animate-spin" : ""}`} />
                    <span>{syncingWorld ? "Syncing World Feed..." : "Sync World Feed"}</span>
                  </button>
                )}

                {/* Admin Telemetry Link */}
                <Link
                  href="/admin"
                  onClick={() => setShowMenu(false)}
                  className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
                >
                  <Activity className="w-4 h-4 text-purple-400" />
                  <span>Admin Telemetry</span>
                </Link>

                {/* Gemini API Key */}
                <button
                  onClick={() => {
                    onOpenKeyModal();
                    setShowMenu(false);
                  }}
                  className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
                >
                  <Key className="w-4 h-4 text-amber-400" />
                  <span>Configure Gemini API Key</span>
                </button>
              </>
            )}

            {/* Check for Updates & Version */}
            <div className="border-t border-[#2a3942] mt-1 pt-1">
              {onOpenTutorial && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenTutorial();
                    setShowMenu(false);
                  }}
                  className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center gap-2.5 transition-colors"
                >
                  <BookOpen className="w-4 h-4 text-sky-400" />
                  <span>App Guide / Tutorial</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleManualUpdateCheck}
                disabled={checkingUpdate}
                className="w-full px-3 py-2 text-left text-xs text-[#e9edef] hover:bg-[#111b21] flex items-center justify-between transition-colors disabled:opacity-50"
              >
                <span className="flex items-center gap-2.5">
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>{checkingUpdate ? "Checking..." : "Check for updates"}</span>
                </span>
                <span className="text-[10px] font-mono text-zinc-400">v{APP_VERSION}</span>
              </button>
              {updateCheckMsg && (
                <div className="px-3 pb-1.5 text-[10px] text-emerald-400">{updateCheckMsg}</div>
              )}
              <div className="px-3 pb-1.5 text-[10px] text-[#8696a0]">
                {APP_NAME} · v{APP_VERSION} • Built by {APP_BRAND}
              </div>
            </div>

            {/* Logout */}
            <button
              onClick={handleLogout}
              className="w-full px-3 py-2 text-left text-xs text-red-300 hover:bg-red-950/40 flex items-center gap-2.5 transition-colors border-t border-[#2a3942] mt-1 pt-2"
            >
              <LogOut className="w-4 h-4 text-red-400" />
              <span>Sign Out</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
