"use client";

import React, { useState } from "react";
import { Send, Smile, Sparkles, X, HeartHandshake } from "lucide-react";
import { MessageItem, STICKERS } from "./MessageList";

export const EMOJI_LIST = [
  "😂", "😭", "💀", "🥺", "❤️", "🫂", "🙄", "🙏", "🙃", "😤", "💔", "👍",
  "🔥", "💯", "🤦‍♂️", "🥳", "🤔", "😴", "🤐", "😒", "😜", "🤤", "🤡", "💩",
  "✌️", "✨", "🪄", "🎯", "🚀", "💬", "👀", "🤝", "🤷‍♂️", "👑", "🌸", "⚡"
];

export interface ChatInputProps {
  input: string;
  setInput: (value: string) => void;
  isLocked: boolean;
  loading: boolean;
  replyingTo: MessageItem | null;
  onCancelReply: () => void;
  onSendMessage: (e?: React.FormEvent) => void;
  onSendSticker: (stickerKey: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}

export function ChatInput({
  input,
  setInput,
  isLocked,
  loading,
  replyingTo,
  onCancelReply,
  onSendMessage,
  onSendSticker,
  inputRef,
}: ChatInputProps) {
  const [showPicker, setShowPicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<"emojis" | "stickers">("emojis");

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSendMessage();
    }
  };

  const handleInsertEmoji = (emoji: string) => {
    setInput(input + emoji);
    inputRef.current?.focus();
  };

  return (
    <footer className="shrink-0 bg-[#202c33] border-t border-[#2a3942] z-20">
      {/* Replying-To Card Preview */}
      {replyingTo && (
        <div className="px-4 py-2 bg-[#182229] border-b border-[#2a3942] flex items-center justify-between">
          <div className="border-l-4 border-emerald-400 pl-2.5 overflow-hidden">
            <p className="text-[11px] font-bold text-emerald-400">
              Replying to {replyingTo.role === "user" ? "yourself" : "companion"}
            </p>
            <p className="text-xs text-[#8696a0] truncate max-w-md">{replyingTo.content}</p>
          </div>
          <button
            onClick={onCancelReply}
            className="p-1 text-[#8696a0] hover:text-[#e9edef] rounded-full"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Emoji & Sticker Tray Drawer */}
      {showPicker && (
        <div className="px-3 pt-3 pb-2.5 bg-[#182229] border-b border-[#2a3942] animate-in slide-in-from-bottom-2 duration-200 select-none">
          <div className="flex items-center gap-4 mb-2.5 border-b border-[#2a3942] pb-1.5 px-1">
            <button
              type="button"
              onClick={() => setPickerTab("emojis")}
              className={`text-xs font-semibold pb-1 flex items-center gap-1.5 transition-colors ${
                pickerTab === "emojis"
                  ? "text-emerald-400 border-b-2 border-emerald-400"
                  : "text-[#8696a0] hover:text-[#e9edef]"
              }`}
            >
              <Smile className="w-4 h-4" />
              <span>Emojis</span>
            </button>
            <button
              type="button"
              onClick={() => setPickerTab("stickers")}
              className={`text-xs font-semibold pb-1 flex items-center gap-1.5 transition-colors ${
                pickerTab === "stickers"
                  ? "text-emerald-400 border-b-2 border-emerald-400"
                  : "text-[#8696a0] hover:text-[#e9edef]"
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>WhatsApp Stickers</span>
            </button>
          </div>

          {pickerTab === "emojis" ? (
            <div className="grid grid-cols-9 sm:grid-cols-12 gap-1.5 max-h-36 overflow-y-auto pr-1">
              {EMOJI_LIST.map((emoji, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleInsertEmoji(emoji)}
                  className="text-xl p-1.5 rounded-lg hover:bg-[#202c33] active:scale-125 transition-transform text-center select-none"
                >
                  {emoji}
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 max-h-44 overflow-y-auto pr-1">
              {Object.entries(STICKERS).map(([key, item]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    onSendSticker(key);
                    setShowPicker(false);
                  }}
                  className={`flex items-center gap-2 p-2 rounded-xl border ${item.bg} ${item.border} hover:brightness-125 active:scale-95 transition-all text-left shadow-sm`}
                >
                  <span className="text-xl shrink-0">{item.emoji}</span>
                  <span className="text-[11px] font-semibold leading-tight">{item.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Input Form */}
      <form onSubmit={onSendMessage} className="p-2 sm:p-3 flex items-end gap-2">
        {/* Emoji / Sticker Tray Button */}
        <button
          type="button"
          onClick={() => setShowPicker((prev) => !prev)}
          className={`p-2.5 rounded-full transition-colors ${
            showPicker
              ? "text-emerald-400 bg-[#2a3942]"
              : "text-[#8696a0] hover:text-[#e9edef] hover:bg-[#374248]"
          }`}
          title="Emojis & Stickers"
        >
          <Smile className="w-5 h-5" />
        </button>

        {/* Text Area */}
        <div className="flex-1 relative">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isLocked
                ? "Locked out! Type an apology ('I'm sorry nah', 'my bad', 'sorry please')..."
                : "Type a WhatsApp message..."
            }
            className={`w-full text-sm bg-[#2a3942] text-[#e9edef] placeholder-[#8696a0] rounded-2xl px-4 py-2.5 focus:outline-none resize-none max-h-32 transition-colors ${
              isLocked
                ? "border border-red-500/50 focus:ring-1 focus:ring-red-500 bg-red-950/20"
                : "focus:ring-1 focus:ring-emerald-500"
            }`}
          />
        </div>

        {/* Send Button */}
        <button
          type="submit"
          disabled={!input.trim()}
          className={`p-2.5 rounded-full text-white font-medium shadow-md transition-all disabled:opacity-40 disabled:scale-100 active:scale-90 ${
            isLocked
              ? "bg-red-700 hover:bg-red-600"
              : "bg-emerald-600 hover:bg-emerald-500"
          }`}
          title={isLocked ? "Send Apology" : "Send Message"}
        >
          {isLocked ? <HeartHandshake className="w-5 h-5" /> : <Send className="w-5 h-5" />}
        </button>
      </form>
    </footer>
  );
}
