"use client";

import React, { useState, useMemo } from "react";
import { Send, Smile, Sparkles, X, HeartHandshake, Search } from "lucide-react";
import { MessageItem, STICKERS } from "./MessageList";
import { CHAT_THEMES, ChatThemeId, emojiToTwemojiUrl } from "./themes";

function EmojiGraphic({ emoji, sizeClass = "w-6 h-6" }: { emoji: string; sizeClass?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <span className="text-xl leading-none">{emoji}</span>;
  }
  return (
    <img
      src={emojiToTwemojiUrl(emoji)}
      alt={emoji}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${sizeClass} object-contain pointer-events-none select-none`}
    />
  );
}

interface EmojiItem {
  char: string;
  tags: string;
  cat: "faces" | "hands" | "hearts" | "vibes" | "study";
}

export const EMOJI_CATALOG: EmojiItem[] = [
  // Faces
  { char: "😂", tags: "laughing tears funny lol", cat: "faces" },
  { char: "🤣", tags: "rofl laughing floor funny", cat: "faces" },
  { char: "😭", tags: "crying sad tears sob", cat: "faces" },
  { char: "💀", tags: "dead skull lmao", cat: "faces" },
  { char: "🥺", tags: "pleading puppy eyes sorry", cat: "faces" },
  { char: "😊", tags: "smile happy blush", cat: "faces" },
  { char: "😁", tags: "grin happy cheese", cat: "faces" },
  { char: "😅", tags: "sweat nervous awkward", cat: "faces" },
  { char: "😉", tags: "wink flirt banter", cat: "faces" },
  { char: "😎", tags: "cool sunglasses chill", cat: "faces" },
  { char: "🙄", tags: "eye roll annoyed whatever", cat: "faces" },
  { char: "😒", tags: "unamused side eye", cat: "faces" },
  { char: "😤", tags: "angry huff mad", cat: "faces" },
  { char: "😡", tags: "furious mad angry", cat: "faces" },
  { char: "🤯", tags: "mind blown shock", cat: "faces" },
  { char: "🤔", tags: "thinking hmm wonder", cat: "faces" },
  { char: "🤫", tags: "shh secret quiet", cat: "faces" },
  { char: "🙃", tags: "upside down sarcasm", cat: "faces" },
  { char: "😴", tags: "sleeping tired night", cat: "faces" },
  { char: "🥳", tags: "party celebrate birthday", cat: "faces" },
  { char: "🫠", tags: "melting awkward", cat: "faces" },
  { char: "🫡", tags: "salute respect yes sir", cat: "faces" },
  { char: "😬", tags: "grimace yikes awkward", cat: "faces" },
  { char: "🤡", tags: "clown joke fool", cat: "faces" },

  // Hands & Gestures
  { char: "🙏", tags: "please pray thank you abeg", cat: "hands" },
  { char: "🤝", tags: "handshake deal agree", cat: "hands" },
  { char: "👍", tags: "thumbs up good yes ok", cat: "hands" },
  { char: "👎", tags: "thumbs down bad no", cat: "hands" },
  { char: "👏", tags: "clap bravo applause", cat: "hands" },
  { char: "🙌", tags: "raise hands praise", cat: "hands" },
  { char: "✌️", tags: "peace victory chill", cat: "hands" },
  { char: "🤞", tags: "fingers crossed luck", cat: "hands" },
  { char: "🫶", tags: "heart hands love", cat: "hands" },
  { char: "💪", tags: "strong muscle gym power", cat: "hands" },
  { char: "🤦", tags: "facepalm smh", cat: "hands" },
  { char: "🤷", tags: "shrug idk", cat: "hands" },
  { char: "👋", tags: "wave hi hello bye", cat: "hands" },
  { char: "👉", tags: "point right", cat: "hands" },
  { char: "👇", tags: "point down", cat: "hands" },
  { char: "☝️", tags: "point up idea", cat: "hands" },

  // Hearts
  { char: "❤️", tags: "red heart love", cat: "hearts" },
  { char: "🧡", tags: "orange heart", cat: "hearts" },
  { char: "💛", tags: "yellow heart", cat: "hearts" },
  { char: "💚", tags: "green heart", cat: "hearts" },
  { char: "💙", tags: "blue heart", cat: "hearts" },
  { char: "💜", tags: "purple heart", cat: "hearts" },
  { char: "🖤", tags: "black heart", cat: "hearts" },
  { char: "🤍", tags: "white heart", cat: "hearts" },
  { char: "💔", tags: "broken heart hurt", cat: "hearts" },
  { char: "💘", tags: "heart arrow passion", cat: "hearts" },
  { char: "🫂", tags: "hug comfort", cat: "hearts" },
  { char: "💖", tags: "sparkle heart", cat: "hearts" },

  // Vibes & Reactions
  { char: "🔥", tags: "fire lit hot roast", cat: "vibes" },
  { char: "💯", tags: "100 percent real facts", cat: "vibes" },
  { char: "✨", tags: "sparkles magic shine", cat: "vibes" },
  { char: "⚡", tags: "lightning fast energy", cat: "vibes" },
  { char: "👀", tags: "eyes look tea", cat: "vibes" },
  { char: "🎉", tags: "confetti party celebrate", cat: "vibes" },
  { char: "🚀", tags: "rocket launch ship", cat: "vibes" },
  { char: "👑", tags: "crown king queen boss", cat: "vibes" },
  { char: "💬", tags: "chat talk bubble", cat: "vibes" },
  { char: "🌙", tags: "moon night late", cat: "vibes" },
  { char: "☀️", tags: "sun morning day", cat: "vibes" },
  { char: "🌟", tags: "star favorite", cat: "vibes" },

  // Study & Work
  { char: "📚", tags: "books study assignment", cat: "study" },
  { char: "📝", tags: "memo notes write", cat: "study" },
  { char: "💡", tags: "idea lightbulb", cat: "study" },
  { char: "🧠", tags: "brain smart think", cat: "study" },
  { char: "💻", tags: "laptop code work", cat: "study" },
  { char: "🎯", tags: "target goal focus", cat: "study" },
  { char: "✅", tags: "check done pass", cat: "study" },
  { char: "❌", tags: "cross wrong no", cat: "study" },
  { char: "📌", tags: "pin important", cat: "study" },
  { char: "📊", tags: "chart data report", cat: "study" },
];

const CATEGORY_TABS: Array<{ id: "all" | EmojiItem["cat"]; label: string }> = [
  { id: "all", label: "All" },
  { id: "faces", label: "Faces" },
  { id: "hands", label: "Hands" },
  { id: "hearts", label: "Hearts" },
  { id: "vibes", label: "Vibes" },
  { id: "study", label: "Study" },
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
  themeId?: ChatThemeId;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}

export function ChatInput({
  input,
  setInput,
  isLocked,
  replyingTo,
  onCancelReply,
  onSendMessage,
  onSendSticker,
  themeId = "midnight",
  inputRef,
}: ChatInputProps) {
  const theme = CHAT_THEMES[themeId] || CHAT_THEMES.midnight;
  const [showPicker, setShowPicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<"emojis" | "stickers">("emojis");
  const [emojiCategory, setEmojiCategory] = useState<"all" | EmojiItem["cat"]>("all");
  const [emojiSearch, setEmojiSearch] = useState("");

  const filteredEmojis = useMemo(() => {
    const q = emojiSearch.trim().toLowerCase();
    return EMOJI_CATALOG.filter((e) => {
      const catMatch = emojiCategory === "all" || e.cat === emojiCategory;
      const queryMatch = !q || e.tags.includes(q) || e.char.includes(q);
      return catMatch && queryMatch;
    });
  }, [emojiCategory, emojiSearch]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const isTouchDevice =
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches;
    if (isTouchDevice) {
      // On mobile phones, Return/Enter creates a new paragraph; use the Send button to send
      return;
    }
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
    <footer className={`shrink-0 ${theme.barBg} border-t border-white/10 z-20 transition-colors duration-500 pb-[env(safe-area-inset-bottom)]`}>
      <div className="max-w-3xl mx-auto w-full">
        {/* Replying-To Card Preview */}
        {replyingTo && (
          <div className="mx-3 mt-2 px-3 py-2 rounded-xl bg-[#242424] border border-white/10 flex items-center justify-between">
            <div className="border-l-2 border-emerald-400 pl-2.5 overflow-hidden">
              <p className="text-[11px] font-semibold text-emerald-400">
                Replying to {replyingTo.role === "user" ? "yourself" : "companion"}
              </p>
              <p className="text-xs text-zinc-400 truncate max-w-md">{replyingTo.content}</p>
            </div>
            <button
              onClick={onCancelReply}
              className="p-1 text-zinc-400 hover:text-white rounded-full"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Upgraded Emoji & Sticker Tray Drawer */}
        {showPicker && (
          <div className="mx-3 mt-2 p-3 rounded-2xl bg-[#212121] border border-white/10 shadow-2xl animate-in slide-in-from-bottom-2 duration-200 select-none">
            <div className="flex items-center justify-between gap-3 mb-2.5 border-b border-white/10 pb-2">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setPickerTab("emojis")}
                  className={`text-xs font-semibold pb-1 flex items-center gap-1.5 transition-colors ${
                    pickerTab === "emojis"
                      ? "text-emerald-400 border-b-2 border-emerald-400"
                      : "text-zinc-400 hover:text-zinc-200"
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
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Stickers</span>
                </button>
              </div>

              {pickerTab === "emojis" && (
                <div className="relative flex-1 max-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={emojiSearch}
                    onChange={(e) => setEmojiSearch(e.target.value)}
                    placeholder="Search emoji..."
                    className="w-full bg-[#171717] border border-white/10 rounded-lg pl-7 pr-2 py-1 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-emerald-500/60"
                  />
                </div>
              )}
            </div>

            {pickerTab === "emojis" ? (
              <>
                {/* Category Filter Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-1.5">
                  {CATEGORY_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setEmojiCategory(tab.id)}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors shrink-0 ${
                        emojiCategory === tab.id
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                          : "bg-[#171717] text-zinc-400 hover:text-zinc-200 border border-white/5"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Emoji Grid */}
                {filteredEmojis.length === 0 ? (
                  <p className="text-xs text-zinc-500 text-center py-4">No matching emojis found.</p>
                ) : (
                  <div className="grid grid-cols-8 sm:grid-cols-12 gap-1 max-h-40 overflow-y-auto pr-1">
                    {filteredEmojis.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleInsertEmoji(item.char)}
                        title={item.tags}
                        className="p-1.5 rounded-lg hover:bg-white/10 active:scale-125 transition-transform flex items-center justify-center select-none"
                      >
                        <EmojiGraphic emoji={item.char} sizeClass="w-6 h-6" />
                      </button>
                    ))}
                  </div>
                )}
              </>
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

        {/* ChatGPT-style Rounded Pill Input Form */}
        <form onSubmit={onSendMessage} className="p-3 sm:px-4 sm:py-3.5">
          <div
            className={`flex items-end gap-2 rounded-3xl px-3 py-2 border transition-colors ${
              isLocked
                ? "bg-red-950/25 border-red-500/40"
                : theme.inputBg
            }`}
          >
            {/* Emoji / Sticker Tray Button */}
            <button
              type="button"
              onClick={() => setShowPicker((prev) => !prev)}
              className={`p-2 rounded-full transition-colors shrink-0 ${
                showPicker
                  ? "text-emerald-400 bg-white/10"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
              }`}
              title="Emojis & Stickers"
            >
              <Smile className="w-5 h-5" />
            </button>

            {/* Text Area */}
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 144)}px`;
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                isLocked
                  ? "Type an apology ('I'm sorry nah')..."
                  : "Message Bestie AI..."
              }
              className="flex-1 text-base sm:text-sm leading-5 bg-transparent text-zinc-100 placeholder-zinc-500 py-2 focus:outline-none resize-none max-h-36 overflow-y-auto"
            />

            {/* Send Button */}
            <button
              type="submit"
              disabled={!input.trim()}
              className={`p-2 rounded-full text-white font-medium transition-all disabled:opacity-30 disabled:scale-100 active:scale-90 shrink-0 ${
                isLocked
                  ? "bg-red-600 hover:bg-red-500"
                  : "bg-white text-black hover:bg-zinc-200 disabled:bg-zinc-600 disabled:text-zinc-300"
              }`}
              title={isLocked ? "Send Apology" : "Send Message"}
            >
              {isLocked ? (
                <HeartHandshake className="w-4 h-4 text-white" />
              ) : (
                <Send className="w-4 h-4 text-black" />
              )}
            </button>
          </div>
        </form>
      </div>
    </footer>
  );
}
