"use client";

import React, { useState, useRef, useLayoutEffect } from "react";
import { Bot, Reply, Sparkles, History, ThumbsUp, ThumbsDown, SmilePlus, Pencil, Check, X, Loader2, FileText, Film, Trash2, ChevronDown, Copy, PhoneIncoming, PhoneOutgoing, PhoneMissed, PhoneOff, Mic } from "lucide-react";
import { CHAT_THEMES, ChatThemeId } from "./themes";
import { AI_AVATARS, AiAvatarId } from "./avatars";
import { AiVoiceNotePlayer } from "./AiVoiceNotePlayer";
import { getPersonaVoiceProfile } from "@/lib/voice/voices";

export const QUICK_REACTIONS = ["❤️", "😂", "😭", "🔥", "👀", "🫶"];

export interface MessageItem {
  id?: string;
  role: "user" | "assistant" | "system";
  content: string;
  sentiment_score?: number;
  userReaction?: string | null;
  aiReaction?: string | null;
  attachmentType?: string | null;
  attachmentName?: string | null;
  attachmentPreview?: string | null;
  timestamp?: string | Date;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; role: string } | null;
}

export const STICKERS: Record<
  string,
  { emoji: string; title: string; bg: string; border: string }
> = {
  sorry_nah: {
    emoji: "🥺🙏",
    title: "Sorry Nah...",
    bg: "bg-amber-950/60 text-amber-200",
    border: "border-amber-500/40",
  },
  side_eye: {
    emoji: "👀😒",
    title: "Bombastic Side Eye",
    bg: "bg-slate-800/80 text-slate-200",
    border: "border-slate-500/40",
  },
  laughing_tears: {
    emoji: "🤣💀",
    title: "I'm Weak!",
    bg: "bg-emerald-950/60 text-emerald-200",
    border: "border-emerald-500/40",
  },
  eye_roll: {
    emoji: "🙄🙃",
    title: "Whatever...",
    bg: "bg-zinc-800/80 text-zinc-200",
    border: "border-zinc-500/40",
  },
  big_love: {
    emoji: "❤️🫂",
    title: "Big Hugs!",
    bg: "bg-rose-950/60 text-rose-200",
    border: "border-rose-500/40",
  },
  fire_roast: {
    emoji: "🔥🔥",
    title: "Emotional Damage!",
    bg: "bg-orange-950/60 text-orange-200",
    border: "border-orange-500/40",
  },
  peace_cool: {
    emoji: "✌️😎",
    title: "We Good!",
    bg: "bg-cyan-950/60 text-cyan-200",
    border: "border-cyan-500/40",
  },
  facepalm: {
    emoji: "🤦‍♂️💨",
    title: "Not Again...",
    bg: "bg-purple-950/60 text-purple-200",
    border: "border-purple-500/40",
  },
  crying_loud: {
    emoji: "😭😭",
    title: "Why Me?!",
    bg: "bg-blue-950/60 text-blue-200",
    border: "border-blue-500/40",
  },
  celebrate: {
    emoji: "🥳🎉",
    title: "Let's Go!!",
    bg: "bg-yellow-950/60 text-yellow-200",
    border: "border-yellow-500/40",
  },
};

export interface MessageListProps {
  messages: MessageItem[];
  personaName: string;
  isAngry: boolean;
  isTyping: boolean;
  isRecordingAudio?: boolean;
  initialLoading: boolean;
  highlightedMessageId: string | null;
  onStartReply: (msg: MessageItem) => void;
  onScrollToQuotedMessage: (messageId: string) => void;
  onLoadHistory?: () => void;
  hasStoredHistory?: boolean;
  hasMoreMessages?: boolean;
  loadingOlder?: boolean;
  onLoadOlderMessages?: () => void;
  onStartEdit?: (msg: MessageItem) => void;
  onDeleteAttachment?: (messageId: string) => void;
  onReactMessage?: (messageId: string, emoji: string) => void;
  onFeedbackReply?: (messageId: string, rating: "UP" | "DOWN") => void;
  feedbackMap?: Record<string, "UP" | "DOWN">;
  themeId?: ChatThemeId;
  aiAvatar?: AiAvatarId;
  customWallpaper?: string | null;
  wallpaperDim?: number;
  userDisplayName?: string;
  researchStatus?: string | null;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * WhatsApp-compatible inline formatter (used for BOTH user and AI bubbles):
 *   *bold*  **bold**  _italic_  ~strike~  ~~strike~~  `code`  ```mono```
 *   [label](https://link) and bare https:// links
 * Markers only count at word boundaries (like WhatsApp), so snake_case, 2*3*4 or emails stay untouched.
 * No regex lookbehind is used, so older iPhone Safari versions don't crash.
 */
const INLINE_FORMAT_RE =
  /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|```([^`\n]+?)```|`([^`\n]+)`|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*|_([^_\n]+?)_|~~([^~\n]+?)~~|~([^~\n]+?)~|(https?:\/\/[^\s<]+)/g;

const WORD_CHAR_RE = /[A-Za-z0-9]/;

function isBoundaryOk(text: string, start: number, end: number, inner: string): boolean {
  if (!inner || /^\s/.test(inner) || /\s$/.test(inner)) return false;
  const before = start > 0 ? text[start - 1] : "";
  const after = end < text.length ? text[end] : "";
  if (before && WORD_CHAR_RE.test(before)) return false;
  if (after && WORD_CHAR_RE.test(after)) return false;
  return true;
}

export function renderInlineFormatting(text: string, keyPrefix = "f"): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = new RegExp(INLINE_FORMAT_RE.source, "g");
  let buffer = "";
  let cursor = 0;
  let k = 0;
  let m: RegExpExecArray | null;

  const flush = () => {
    if (buffer) {
      out.push(<React.Fragment key={`${keyPrefix}-t${k++}`}>{buffer}</React.Fragment>);
      buffer = "";
    }
  };

  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    const [, linkLabel, linkUrl, mono, code, bold2, bold1, italic, strike2, strike1, bareUrl] = m;
    const key = `${keyPrefix}-${k++}`;
    let node: React.ReactNode = null;

    if (linkLabel && linkUrl) {
      node = (
        <a
          key={key}
          href={linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-emerald-300 underline decoration-emerald-400/50 hover:text-emerald-200 break-words"
        >
          {linkLabel}
        </a>
      );
    } else if (bareUrl) {
      const cleanUrl = bareUrl.replace(/[.,:;!?)"'\]]+$/, "");
      const trailing = bareUrl.slice(cleanUrl.length);
      node = (
        <React.Fragment key={key}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-300 underline decoration-emerald-400/50 hover:text-emerald-200 break-all"
          >
            {cleanUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    } else if (mono !== undefined && isBoundaryOk(text, start, end, mono)) {
      node = (
        <code key={key} className="px-1 rounded bg-black/30 font-mono text-[13px]">
          {mono}
        </code>
      );
    } else if (code !== undefined && code.trim()) {
      node = (
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 font-mono text-[12.5px] text-emerald-300"
        >
          {code}
        </code>
      );
    } else if ((bold2 ?? bold1) !== undefined && isBoundaryOk(text, start, end, (bold2 ?? bold1) as string)) {
      node = (
        <strong key={key} className="font-bold">
          {renderInlineFormatting((bold2 ?? bold1) as string, key)}
        </strong>
      );
    } else if (italic !== undefined && isBoundaryOk(text, start, end, italic)) {
      node = (
        <em key={key} className="italic">
          {renderInlineFormatting(italic, key)}
        </em>
      );
    } else if ((strike2 ?? strike1) !== undefined && isBoundaryOk(text, start, end, (strike2 ?? strike1) as string)) {
      node = (
        <s key={key} className="line-through opacity-80">
          {renderInlineFormatting((strike2 ?? strike1) as string, key)}
        </s>
      );
    }

    if (node === null) {
      // Not a valid WhatsApp marker here -> keep the first char as plain text and keep scanning after it
      buffer += text.slice(cursor, start + 1);
      cursor = start + 1;
      re.lastIndex = start + 1;
      continue;
    }

    buffer += text.slice(cursor, start);
    flush();
    out.push(node);
    cursor = end;
  }

  buffer += text.slice(cursor);
  flush();
  return out;
}

/**
 * Block renderer: paragraphs, > quotes, - / * / 1. lists, ``` code blocks (both),
 * plus # headings for AI replies only (WhatsApp users don't get headings).
 */
function MarkdownBody({ content, variant = "ai" }: { content: string; variant?: "ai" | "user" }) {
  const isUserVariant = variant === "user";
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div
      className={
        isUserVariant
          ? "space-y-1 text-[14.5px] leading-relaxed break-words"
          : "space-y-2.5 text-[14.5px] leading-7 text-zinc-100 break-words"
      }
    >
      {segments.map((seg, segIdx) => {
        if (seg.startsWith("```") && seg.endsWith("```") && seg.length > 6 && seg.includes("\n")) {
          const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, "").replace(/^\n/, "");
          return (
            <pre
              key={segIdx}
              className="p-3 rounded-xl bg-black/50 border border-white/10 overflow-x-auto font-mono text-xs leading-relaxed"
            >
              <code>{inner}</code>
            </pre>
          );
        }

        const lines = seg.split("\n");
        return (
          <div key={segIdx} className={isUserVariant ? "space-y-0.5" : "space-y-1.5"}>
            {lines.map((line, idx) => {
              const trimmed = line.trim();
              const lk = `${segIdx}-${idx}`;
              if (!trimmed) return <div key={idx} className="h-1" />;

              if (!isUserVariant) {
                if (trimmed.startsWith("### ")) {
                  return (
                    <h4 key={idx} className="text-sm font-bold text-white pt-1.5">
                      {renderInlineFormatting(trimmed.slice(4), lk)}
                    </h4>
                  );
                }
                if (trimmed.startsWith("## ")) {
                  return (
                    <h3 key={idx} className="text-base font-bold text-white pt-2">
                      {renderInlineFormatting(trimmed.slice(3), lk)}
                    </h3>
                  );
                }
                if (trimmed.startsWith("# ")) {
                  return (
                    <h2 key={idx} className="text-lg font-bold text-white pt-2">
                      {renderInlineFormatting(trimmed.slice(2), lk)}
                    </h2>
                  );
                }
              }

              // WhatsApp quote: "> text"
              if (/^>\s?/.test(trimmed)) {
                return (
                  <div key={idx} className="border-l-[3px] border-emerald-400/70 pl-2.5 opacity-90">
                    {renderInlineFormatting(trimmed.replace(/^>\s?/, ""), lk)}
                  </div>
                );
              }

              if (/^[-*•]\s+/.test(trimmed)) {
                return (
                  <div key={idx} className="flex items-start gap-2 pl-1.5">
                    <span className={`${isUserVariant ? "" : "text-emerald-400"} mt-[0.2em] text-xs`}>•</span>
                    <span className="flex-1">{renderInlineFormatting(trimmed.replace(/^[-*•]\s+/, ""), lk)}</span>
                  </div>
                );
              }

              const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={idx} className="flex items-start gap-2 pl-1">
                    <span className={`font-semibold shrink-0 ${isUserVariant ? "" : "text-emerald-400"}`}>{numMatch[1]}</span>
                    <span className="flex-1">{renderInlineFormatting(numMatch[2], lk)}</span>
                  </div>
                );
              }

              return (
                <p key={idx} className="whitespace-pre-wrap">
                  {renderInlineFormatting(line, lk)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function MessageList({
  messages,
  personaName = "AI-1",
  isAngry,
  isTyping,
  isRecordingAudio = false,
  initialLoading,
  highlightedMessageId,
  onStartReply,
  onScrollToQuotedMessage,
  onLoadHistory,
  hasStoredHistory,
  hasMoreMessages = false,
  loadingOlder = false,
  onLoadOlderMessages,
  onStartEdit,
  onDeleteAttachment,
  onReactMessage,
  onFeedbackReply,
  feedbackMap = {},
  themeId = "midnight",
  aiAvatar = "teddy",
  customWallpaper = null,
  wallpaperDim = 62,
  userDisplayName = "You",
  researchStatus = null,
  messagesEndRef,
}: MessageListProps) {
  const theme = CHAT_THEMES[themeId] || CHAT_THEMES.midnight;
  const [swipingId, setSwipingId] = React.useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = React.useState<number>(0);
  const [openReactId, setOpenReactId] = useState<string | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyMessage = async (key: string, rawText: string) => {
    const clean = stripInternalMarkers(rawText || "").trim();
    if (!clean) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(clean);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = clean;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {}
    }
    setCopiedId(key);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === key ? null : prev));
    }, 1600);
  };

  const mainRef = useRef<HTMLElement | null>(null);
  const prevScrollHeightRef = useRef<number | null>(null);
  const prevFirstIdRef = useRef<string | undefined>(undefined);

  const scrollToLatest = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useLayoutEffect(() => {
    const el = mainRef.current;
    const firstId = messages[0]?.id;
    if (
      el &&
      prevScrollHeightRef.current !== null &&
      firstId &&
      prevFirstIdRef.current &&
      firstId !== prevFirstIdRef.current
    ) {
      el.scrollTop = el.scrollHeight - prevScrollHeightRef.current;
      prevScrollHeightRef.current = null;
    }
    prevFirstIdRef.current = firstId;
  }, [messages]);

  const handleMainScroll = () => {
    const el = mainRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollDown(distanceFromBottom > 140);
    if (!hasMoreMessages || loadingOlder || !onLoadOlderMessages) return;
    if (el.scrollTop <= 60) {
      prevScrollHeightRef.current = el.scrollHeight;
      onLoadOlderMessages();
    }
  };
  const touchStartRef = React.useRef<{ x: number; y: number; id: string } | null>(null);

  const handleTouchStart = (e: React.TouchEvent, msgId: string) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY, id: msgId };
    setSwipingId(msgId);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    // Ignore vertical scroll gestures
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dx) < 16) return;
    const clamped = Math.max(-56, Math.min(56, dx));
    setSwipeOffset(clamped);
  };

  const handleTouchEnd = (msg: MessageItem) => {
    if (Math.abs(swipeOffset) >= 40) {
      onStartReply(msg);
    }
    touchStartRef.current = null;
    setSwipingId(null);
    setSwipeOffset(0);
  };
  const formatTime = (ts?: string | Date) => {
    if (!ts) return "";
    const d = new Date(ts);
    return isNaN(d.getTime())
      ? ""
      : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const stripInternalMarkers = (raw: string) =>
    raw.replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "").trim();

  const parseImagePreviews = (preview?: string | null): string[] => {
    if (!preview) return [];
    if (preview.startsWith("[")) {
      try {
        const arr = JSON.parse(preview);
        if (Array.isArray(arr)) {
          return arr.filter((u): u is string => typeof u === "string" && u.startsWith("data:image/"));
        }
      } catch {
        return [];
      }
    }
    if (preview.startsWith("data:image/")) return [preview];
    return [];
  };

  const renderMessageContent = (rawContent: string, isUser: boolean) => {
    const content = stripInternalMarkers(rawContent);
    const stickerRegex = /\[STICKER:([a-z0-9_]+)\]/gi;
    const match = stickerRegex.exec(content);

    if (match && match[1]) {
      const stickerKey = match[1].toLowerCase();
      const meta = STICKERS[stickerKey] || {
        emoji: "✨",
        title: stickerKey,
        bg: "bg-zinc-800 text-zinc-200",
        border: "border-zinc-600",
      };
      const textWithoutSticker = content.replace(match[0], "").trim();

      return (
        <div className="space-y-2">
          <div
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border ${meta.bg} ${meta.border} shadow-sm`}
          >
            <span className="text-2xl">{meta.emoji}</span>
            <span className="text-xs font-semibold">{meta.title}</span>
          </div>
          {textWithoutSticker &&
            (isUser ? (
              <MarkdownBody content={textWithoutSticker} variant="user" />
            ) : (
              <MarkdownBody content={textWithoutSticker} />
            ))}
        </div>
      );
    }

    return isUser ? (
      <MarkdownBody content={content} variant="user" />
    ) : (
      <MarkdownBody content={content} />
    );
  };

  return (
    <main
      ref={mainRef}
      onScroll={handleMainScroll}
      className={`flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-4 py-6 transition-all duration-700 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden ${
        isAngry
          ? "bg-gradient-to-br from-red-950 via-[#1f0909] to-[#120606]"
          : customWallpaper
          ? "bg-[#0b1120]"
          : theme.mainBg
      }`}
      style={
        isAngry
          ? undefined
          : customWallpaper
          ? (() => {
              const dim = Math.max(0, Math.min(90, wallpaperDim ?? 62)) / 100;
              return {
                backgroundImage: `linear-gradient(rgba(8, 12, 20, ${dim}), rgba(8, 12, 20, ${Math.min(
                  0.95,
                  dim + 0.08
                )})), url(${customWallpaper})`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              };
            })()
          : theme.ambientStyle
      }
    >
      <div className="max-w-3xl mx-auto min-h-full flex flex-col justify-end space-y-4">
        {messages.length > 0 && hasMoreMessages && (
          <div className="flex justify-center py-2">
            {loadingOlder ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Loading older messages...
              </span>
            ) : (
              onLoadOlderMessages && (
                <button
                  type="button"
                  onClick={() => {
                    if (mainRef.current) {
                      prevScrollHeightRef.current = mainRef.current.scrollHeight;
                    }
                    onLoadOlderMessages();
                  }}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200 px-3 py-1 rounded-full bg-white/5 border border-white/10"
                >
                  Load older messages
                </button>
              )
            )}
          </div>
        )}
        {initialLoading ? (
          <div className="flex flex-col items-center justify-center my-auto h-64 text-zinc-400 space-y-2">
            <div className="w-7 h-7 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs">Preparing your workspace...</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center my-auto min-h-[52vh] text-center px-4 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Sparkles className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-semibold text-white">
                What&apos;s on your mind?
              </h2>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Chat casually with {personaName}, test banter &amp; nicknames, or paste an assignment for structured help.
              </p>
            </div>

            {hasStoredHistory && onLoadHistory && (
              <button
                type="button"
                onClick={onLoadHistory}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#242424] hover:bg-[#2e2e2e] text-zinc-300 border border-white/10 transition-colors"
              >
                <History className="w-3.5 h-3.5 text-emerald-400" />
                <span>Load previous conversation</span>
              </button>
            )}
          </div>
        ) : (
          messages.map((msg, index) => {
            const isUser = msg.role === "user";
            const isHighlighted = highlightedMessageId === msg.id;

            // WhatsApp-style Voice Call Log Card (answered with duration, declined, or missed)
            if (typeof msg.content === "string" && msg.content.startsWith("[[CALL_LOG:") && msg.content.endsWith("]]")) {
              let callData: { direction?: string; status?: string; durationSec?: number } = {};
              try {
                callData = JSON.parse(msg.content.slice("[[CALL_LOG:".length, -2));
              } catch {}
              const direction = callData.direction === "outgoing" ? "outgoing" : "incoming";
              const status =
                callData.status === "declined" || callData.status === "missed" ? callData.status : "answered";
              const dur = Math.max(0, Math.round(Number(callData.durationSec) || 0));
              const durText =
                dur >= 60
                  ? `${Math.floor(dur / 60)} min${dur % 60 > 0 ? ` ${dur % 60} sec` : ""}`
                  : `${Math.max(1, dur)} sec`;

              const isMissedOrDeclined = status === "missed" || status === "declined";
              const title =
                status === "missed"
                  ? "Missed voice call"
                  : status === "declined"
                  ? "Voice call • Declined"
                  : direction === "outgoing"
                  ? "Outgoing voice call"
                  : "Incoming voice call";
              const subtitle =
                status === "missed"
                  ? `${personaName} called • No answer`
                  : status === "declined"
                  ? `${personaName} called • You declined`
                  : durText;

              return (
                <div
                  key={msg.id || `call-${index}`}
                  className={`flex ${direction === "outgoing" ? "justify-end" : "justify-start"} my-1`}
                >
                  <div
                    className={`inline-flex items-center gap-3 px-3.5 py-2.5 rounded-2xl border backdrop-blur-md shadow-sm max-w-[82%] ${
                      isMissedOrDeclined
                        ? "bg-red-950/35 border-red-500/30"
                        : direction === "outgoing"
                        ? "bg-emerald-950/45 border-emerald-500/30"
                        : "bg-white/5 border-white/15"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                        isMissedOrDeclined
                          ? "bg-red-500/20 text-red-400"
                          : "bg-emerald-500/20 text-emerald-400"
                      }`}
                    >
                      {status === "missed" ? (
                        <PhoneMissed className="w-4 h-4" />
                      ) : status === "declined" ? (
                        <PhoneOff className="w-4 h-4" />
                      ) : direction === "outgoing" ? (
                        <PhoneOutgoing className="w-4 h-4" />
                      ) : (
                        <PhoneIncoming className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className={`text-xs font-semibold ${isMissedOrDeclined ? "text-red-200" : "text-zinc-100"}`}>
                        {title}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {subtitle} • {formatTime(msg.timestamp)}
                      </p>
                    </div>
                  </div>
                </div>
              );
            }

            if (isUser) {
              const rowKey = msg.id || `user-${index}`;
              const offset = swipingId === rowKey ? swipeOffset : 0;
              return (
                <div
                  key={rowKey}
                  id={`msg-${msg.id}`}
                  onTouchStart={(e) => handleTouchStart(e, rowKey)}
                  onTouchMove={handleTouchMove}
                  onTouchEnd={() => handleTouchEnd(msg)}
                  style={offset !== 0 ? { transform: `translateX(${offset}px)` } : undefined}
                  className={`group flex items-end justify-end gap-2 transition-transform duration-150 ${
                    isHighlighted ? "scale-[1.01] brightness-125" : ""
                  }`}
                >
                  <div className="flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    {onStartEdit &&
                      msg.id &&
                      !String(msg.id).startsWith("user-") &&
                      !String(msg.id).startsWith("temp-") &&
                      msg.attachmentType !== "audio" && (
                        <button
                          type="button"
                          onClick={() => onStartEdit(msg)}
                          className="p-1 text-zinc-400 hover:text-zinc-200 transition-colors"
                          title="Edit message"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => handleCopyMessage(msg.id || `user-${index}`, msg.content)}
                      className={`p-1 transition-colors ${
                        copiedId === (msg.id || `user-${index}`)
                          ? "text-emerald-400"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                      title={copiedId === (msg.id || `user-${index}`) ? "Copied!" : "Copy message"}
                      aria-label="Copy message"
                    >
                      {copiedId === (msg.id || `user-${index}`) ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => onStartReply(msg)}
                      className="p-1 text-zinc-400 hover:text-zinc-200 transition-colors"
                      title="Reply"
                    >
                      <Reply className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className={`max-w-[82%] md:max-w-[70%] rounded-3xl rounded-br-md px-4 py-2.5 select-text ${theme.userBubble}`}>
                    {msg.replyTo && (
                      <div
                        onClick={() => onScrollToQuotedMessage(msg.replyToId || "")}
                        className="mb-1.5 px-2.5 py-1 rounded-lg bg-black/30 border-l-2 border-emerald-400 cursor-pointer hover:bg-black/50 transition-colors"
                      >
                        <p className="text-[11px] font-semibold text-emerald-400">
                          {msg.replyTo.role === "user" ? userDisplayName || "You" : personaName}
                        </p>
                        <p className="text-xs text-zinc-400 truncate">{stripInternalMarkers(msg.replyTo.content)}</p>
                      </div>
                    )}
                    <>
                        {(msg.attachmentType === "audio" || msg.attachmentPreview?.startsWith("data:audio/")) && msg.attachmentPreview ? (
                          <div className="mb-1.5 space-y-1">
                            <audio
                              controls
                              preload="metadata"
                              src={msg.attachmentPreview}
                              className="h-9 max-w-[230px] rounded-lg"
                            />
                            {msg.content && !msg.content.startsWith("Sent Voice note") && (
                              <p className="text-[10px] uppercase tracking-wider text-white/60 font-semibold">
                                Voice transcript
                              </p>
                            )}
                          </div>
                        ) : msg.attachmentPreview ? (
                          (() => {
                            const imgList = parseImagePreviews(msg.attachmentPreview);
                            if (imgList.length === 0) return null;
                            return (
                              <div className="relative mb-2 group/img">
                                <div
                                  className={
                                    imgList.length > 1
                                      ? "grid grid-cols-2 gap-1.5"
                                      : ""
                                  }
                                >
                                  {imgList.map((src, imgIdx) => (
                                    <img
                                      key={imgIdx}
                                      src={src}
                                      alt={msg.attachmentName || `Image ${imgIdx + 1}`}
                                      className={`rounded-2xl object-cover border border-white/15 ${
                                        imgList.length > 1
                                          ? "max-h-36 w-full"
                                          : "max-h-56 w-auto"
                                      }`}
                                    />
                                  ))}
                                </div>
                                {onDeleteAttachment &&
                                  msg.id &&
                                  !String(msg.id).startsWith("temp-") &&
                                  !String(msg.id).startsWith("user-") && (
                                    <button
                                      type="button"
                                      onClick={() => onDeleteAttachment(msg.id!)}
                                      className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/70 text-zinc-300 hover:text-red-300 opacity-80 sm:opacity-0 sm:group-hover/img:opacity-100 transition-opacity"
                                      title="Delete image from chat"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                              </div>
                            );
                          })()
                        ) : null}
                        {!msg.attachmentPreview && msg.attachmentName && (
                          <div className="mb-2 px-2.5 py-1.5 rounded-xl bg-black/25 border border-white/15 inline-flex items-center gap-1.5 text-xs text-white/90">
                            {msg.attachmentType === "video" ? (
                              <Film className="w-3.5 h-3.5 text-emerald-300" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-emerald-300" />
                            )}
                            <span className="truncate max-w-[180px]">{msg.attachmentName}</span>
                          </div>
                        )}
                        {renderMessageContent(msg.content, true)}
                      </>
                    <div className="flex items-center justify-end gap-1.5 mt-1">
                      {(msg.aiReaction || msg.userReaction) && (
                        <span className="text-xs px-1.5 py-0.5 rounded-full bg-black/30 border border-white/10">
                          {msg.aiReaction || msg.userReaction}
                        </span>
                      )}
                      <span className="text-[10px] text-white/60 leading-none">
                        {formatTime(msg.timestamp)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            }

            const aiRowKey = msg.id || `ai-${index}`;
            const aiOffset = swipingId === aiRowKey ? swipeOffset : 0;
            return (
              <div
                key={aiRowKey}
                id={`msg-${msg.id}`}
                onTouchStart={(e) => handleTouchStart(e, aiRowKey)}
                onTouchMove={handleTouchMove}
                onTouchEnd={() => handleTouchEnd(msg)}
                style={aiOffset !== 0 ? { transform: `translateX(${aiOffset}px)` } : undefined}
                className={`group flex items-start gap-3.5 transition-transform duration-150 ${
                  isHighlighted ? "scale-[1.01] brightness-125" : ""
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 border text-sm ${
                    isAngry
                      ? "bg-red-900/60 border-red-500/40 text-red-200"
                      : `bg-gradient-to-br ${AI_AVATARS[aiAvatar]?.bg || "from-emerald-500 to-teal-700"} border-white/20`
                  }`}
                >
                  {AI_AVATARS[aiAvatar]?.emoji || <Bot className="w-4 h-4" />}
                </div>

                <div className={`flex-1 min-w-0 select-text ${isAngry ? "bg-red-950/50 border border-red-700/40 rounded-2xl px-4 py-3" : theme.aiBubble}`}>
                  {msg.replyTo && (
                    <div
                      onClick={() => onScrollToQuotedMessage(msg.replyToId || "")}
                      className="mb-2 px-3 py-1.5 rounded-xl bg-[#242424] border-l-2 border-emerald-400 cursor-pointer hover:bg-[#2c2c2c] transition-colors inline-block max-w-full"
                    >
                      <p className="text-[11px] font-semibold text-emerald-400">
                        {msg.replyTo.role === "user" ? userDisplayName || "You" : personaName}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">{msg.replyTo.content}</p>
                    </div>
                  )}

                  {msg.attachmentType === "audio" ? (
                    (() => {
                      const voiceProfile = getPersonaVoiceProfile(
                        msg.attachmentName === "male"
                          ? "AI-2"
                          : msg.attachmentName === "female"
                          ? "AI-1"
                          : personaName
                      );
                      return (
                        <AiVoiceNotePlayer
                          text={stripInternalMarkers(msg.content)}
                          voiceId={voiceProfile.voiceId}
                          genderLabel={voiceProfile.genderLabel}
                          initialAudioUrl={msg.attachmentPreview || null}
                        />
                      );
                    })()
                  ) : (
                    renderMessageContent(msg.content, false)
                  )}

                  <div className="flex items-center flex-wrap gap-2 mt-1.5">
                    <span className="text-[10px] text-zinc-400/80">{formatTime(msg.timestamp)}</span>

                    {msg.userReaction && (
                      <span className="text-xs px-1.5 py-0.5 rounded-full bg-white/10 border border-white/15">
                        {msg.userReaction}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyMessage(msg.id || `ai-${index}`, msg.content)}
                      className={`text-[11px] flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity ${
                        copiedId === (msg.id || `ai-${index}`)
                          ? "text-emerald-400"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                      title="Copy message"
                      aria-label="Copy message"
                    >
                      {copiedId === (msg.id || `ai-${index}`) ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => onStartReply(msg)}
                      className="text-[11px] text-zinc-400 hover:text-zinc-200 flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                    >
                      <Reply className="w-3 h-3" />
                      <span>Reply</span>
                    </button>

                    {onReactMessage && msg.id && (
                      <button
                        type="button"
                        onClick={() => setOpenReactId(openReactId === msg.id ? null : msg.id!)}
                        className="text-[11px] text-zinc-400 hover:text-zinc-200 flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        title="React with emoji"
                      >
                        <SmilePlus className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {onFeedbackReply && msg.id && (
                      <div className="flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => onFeedbackReply(msg.id!, "UP")}
                          title="Good reply"
                          className={`p-0.5 rounded transition-colors ${
                            feedbackMap[msg.id] === "UP"
                              ? "text-emerald-400"
                              : "text-zinc-500 hover:text-emerald-300"
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onFeedbackReply(msg.id!, "DOWN")}
                          title="Off vibe / botish"
                          className={`p-0.5 rounded transition-colors ${
                            feedbackMap[msg.id] === "DOWN"
                              ? "text-red-400"
                              : "text-zinc-500 hover:text-red-300"
                          }`}
                        >
                          <ThumbsDown className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  {openReactId === msg.id && onReactMessage && msg.id && (
                    <div className="mt-2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#182229] border border-white/15 shadow-lg">
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            onReactMessage(msg.id!, msg.userReaction === emoji ? "" : emoji);
                            setOpenReactId(null);
                          }}
                          className="text-base hover:scale-125 transition-transform px-1"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {/* Snap/WhatsApp-style Avatar Pop-up Typing or Recording Audio Indicator */}
        {(isTyping || isRecordingAudio) && (
          <div className="flex items-end gap-2.5 justify-start animate-in fade-in slide-in-from-bottom-2 duration-200">
            <div
              className={`w-10 h-10 rounded-full bg-gradient-to-br ${
                AI_AVATARS[aiAvatar]?.bg || "from-emerald-500 to-teal-700"
              } border-2 border-white/30 shadow-lg flex items-center justify-center text-xl shrink-0 animate-bounce`}
            >
              {AI_AVATARS[aiAvatar]?.emoji || "🧸"}
            </div>
            <div className="px-3.5 py-2 rounded-2xl rounded-bl-sm bg-white/10 border border-white/15 backdrop-blur-md flex flex-col gap-1 max-w-[82%] sm:max-w-[70%]">
              <div className="flex items-center gap-1.5">
                {isRecordingAudio ? (
                  <>
                    <Mic className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
                    <span className="text-[11px] font-medium text-emerald-300 mr-1">
                      {personaName} is recording audio
                    </span>
                  </>
                ) : (
                  <span className="text-[11px] font-medium text-zinc-200 mr-1">{personaName}</span>
                )}
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:-0.3s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:-0.15s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" />
              </div>
              {!isRecordingAudio && researchStatus && (
                <span className="text-[12px] italic text-zinc-300/90 leading-snug">
                  {researchStatus}
                </span>
              )}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* WhatsApp-style floating scroll-to-bottom arrow when reading older chat history */}
      {showScrollDown && (
        <button
          type="button"
          onClick={scrollToLatest}
          aria-label="Scroll to latest message"
          title="Jump to latest chat"
          className="fixed bottom-24 right-4 z-30 w-10 h-10 rounded-full bg-[#202c33]/95 hover:bg-[#2a3942] border border-white/15 text-emerald-400 shadow-2xl flex items-center justify-center backdrop-blur-md transition-all active:scale-95"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      )}
    </main>
  );
}
