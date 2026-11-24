"use client";

import React from "react";
import { Bot, Reply, CheckCheck } from "lucide-react";

export interface StickerMeta {
  emoji: string;
  title: string;
  bg: string;
  border: string;
}

export const STICKERS: Record<string, StickerMeta> = {
  sorry_nah: {
    emoji: "🥺🙏",
    title: "I'm sorry nah",
    bg: "bg-amber-950/60 text-amber-200",
    border: "border-amber-500/50",
  },
  side_eye: {
    emoji: "👀😏",
    title: "Bombastic Side Eye",
    bg: "bg-blue-950/60 text-blue-200",
    border: "border-blue-500/50",
  },
  laughing_tears: {
    emoji: "🤣💀",
    title: "Dead Laughing",
    bg: "bg-emerald-950/60 text-emerald-200",
    border: "border-emerald-500/50",
  },
  eye_roll: {
    emoji: "🙄😒",
    title: "Seriously?",
    bg: "bg-purple-950/60 text-purple-200",
    border: "border-purple-500/50",
  },
  big_love: {
    emoji: "❤️🫂",
    title: "Sending Big Love",
    bg: "bg-rose-950/60 text-rose-200",
    border: "border-rose-500/50",
  },
  fire_roast: {
    emoji: "🔥💀",
    title: "Roasted!",
    bg: "bg-orange-950/60 text-orange-200",
    border: "border-orange-500/50",
  },
  peace_cool: {
    emoji: "✌️😎",
    title: "Peace & Cool",
    bg: "bg-teal-950/60 text-teal-200",
    border: "border-teal-500/50",
  },
  facepalm: {
    emoji: "🤦‍♂️🤦‍♀️",
    title: "Facepalm",
    bg: "bg-zinc-800/80 text-zinc-200",
    border: "border-zinc-500/50",
  },
  crying_loud: {
    emoji: "😭💔",
    title: "Crying Loud",
    bg: "bg-sky-950/60 text-sky-200",
    border: "border-sky-500/50",
  },
  celebrate: {
    emoji: "🥳🎉",
    title: "Let's Celebrate",
    bg: "bg-yellow-950/60 text-yellow-200",
    border: "border-yellow-500/50",
  },
};

export interface MessageItem {
  id?: string;
  role: "user" | "assistant" | "system";
  content: string;
  sentiment_score?: number;
  timestamp?: string | Date;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; role: string } | null;
  isInitiated?: boolean;
}

export interface MessageListProps {
  messages: MessageItem[];
  personaName?: string;
  isAngry: boolean;
  isTyping: boolean;
  initialLoading: boolean;
  highlightedMessageId: string | null;
  onStartReply: (msg: MessageItem) => void;
  onScrollToQuotedMessage: (messageId: string) => void;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
}

export function MessageList({
  messages,
  personaName = "AI-1",
  isAngry,
  isTyping,
  initialLoading,
  highlightedMessageId,
  onStartReply,
  onScrollToQuotedMessage,
  messagesEndRef,
}: MessageListProps) {
  const formatTime = (ts?: string | Date) => {
    if (!ts) return "";
    const d = new Date(ts);
    return isNaN(d.getTime())
      ? ""
      : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const renderMessageContent = (content: string) => {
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
        <div className="space-y-1.5">
          <div
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border ${meta.bg} ${meta.border} shadow-md`}
          >
            <span className="text-2xl">{meta.emoji}</span>
            <span className="text-xs font-semibold">{meta.title}</span>
          </div>
          {textWithoutSticker && <p className="whitespace-pre-wrap">{textWithoutSticker}</p>}
        </div>
      );
    }

    return <p className="whitespace-pre-wrap">{content}</p>;
  };

  return (
    <main
      className={`flex-1 overflow-y-auto p-3 md:p-5 space-y-2.5 bg-[#0b141a] transition-colors duration-700 ${
        isAngry ? "bg-red-950/20" : ""
      }`}
      style={{
        backgroundImage: `radial-gradient(circle at 50% 50%, ${
          isAngry ? "rgba(127, 29, 29, 0.08)" : "rgba(32, 44, 51, 0.25)"
        } 1px, transparent 1px)`,
        backgroundSize: "20px 20px",
      }}
    >
      {initialLoading ? (
        <div className="flex flex-col items-center justify-center h-64 text-[#8696a0] space-y-2">
          <div className="w-7 h-7 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs">Loading companion conversation...</p>
        </div>
      ) : messages.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-[#8696a0] text-center px-4">
          <Bot className="w-10 h-10 mb-2 opacity-40 text-emerald-400" />
          <p className="text-sm font-semibold text-[#e9edef]">Start chatting with {personaName}</p>
          <p className="text-xs text-[#8696a0] max-w-sm mt-1">
            Say hi, tease them, vent about your day, or send a WhatsApp sticker!
          </p>
        </div>
      ) : (
        messages.map((msg, index) => {
          const isUser = msg.role === "user";
          const isHighlighted = highlightedMessageId === msg.id;

          return (
            <div
              key={msg.id || index}
              id={`msg-${msg.id}`}
              className={`group flex items-end gap-1.5 transition-all duration-300 ${
                isUser ? "justify-end" : "justify-start"
              } ${isHighlighted ? "scale-[1.02] filter brightness-125" : ""}`}
            >
              {/* Left reply icon for user messages */}
              {isUser && (
                <button
                  onClick={() => onStartReply(msg)}
                  className="opacity-0 group-hover:opacity-100 p-1 text-[#8696a0] hover:text-[#e9edef] transition-opacity"
                  title="Reply"
                >
                  <Reply className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Chat Bubble */}
              <div
                className={`relative max-w-[85%] md:max-w-[72%] rounded-2xl px-3.5 py-2 text-[14.5px] leading-relaxed shadow-md transition-all ${
                  isUser
                    ? "bg-[#005c4b] text-[#e9edef] rounded-tr-none"
                    : isAngry
                    ? "bg-red-950/80 border border-red-700/60 text-red-100 rounded-tl-none shadow-red-950/40"
                    : "bg-[#202c33] text-[#e9edef] rounded-tl-none border border-[#2a3942]/60"
                }`}
              >
                {/* Render Quoted Reply Card */}
                {msg.replyTo && (
                  <div
                    onClick={() => onScrollToQuotedMessage(msg.replyToId || "")}
                    className="mb-1.5 px-2.5 py-1 rounded-lg bg-[#111b21]/70 border-l-4 border-emerald-400 cursor-pointer hover:bg-[#111b21] transition-colors"
                  >
                    <p className="text-[11px] font-bold text-emerald-400">
                      {msg.replyTo.role === "user" ? "You" : personaName}
                    </p>
                    <p className="text-xs text-[#8696a0] truncate">{msg.replyTo.content}</p>
                  </div>
                )}

                {renderMessageContent(msg.content)}

                {/* Timestamp & Double Blue Ticks */}
                <div className="flex items-center justify-end gap-1 mt-1">
                  <span className="text-[10px] text-[#8696a0]">{formatTime(msg.timestamp)}</span>
                  {isUser && <CheckCheck className="w-3 h-3 text-sky-400" />}
                </div>
              </div>

              {/* Right reply icon for assistant messages */}
              {!isUser && (
                <button
                  onClick={() => onStartReply(msg)}
                  className="opacity-0 group-hover:opacity-100 p-1 text-[#8696a0] hover:text-[#e9edef] transition-opacity"
                  title="Reply"
                >
                  <Reply className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })
      )}

      {/* Typing Indicator */}
      {isTyping && (
        <div className="flex items-center gap-2 justify-start">
          <div className="bg-[#202c33] border border-[#2a3942]/60 rounded-2xl rounded-tl-none px-4 py-2.5 shadow-md">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-bounce [animation-delay:-0.3s]" />
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-bounce [animation-delay:-0.15s]" />
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-bounce" />
            </div>
          </div>
        </div>
      )}

      <div ref={messagesEndRef} />
    </main>
  );
}
