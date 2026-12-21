"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import { Send, Smile, Sparkles, X, HeartHandshake, Search, Paperclip, FileText, Film, Mic, Trash2, Check, Pencil } from "lucide-react";
import { MessageItem, STICKERS } from "./MessageList";
import { CHAT_THEMES, ChatThemeId, emojiToTwemojiUrl } from "./themes";
import { WavVoiceRecorder } from "@/lib/audio/wavRecorder";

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

export interface PendingAttachment {
  name: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
  previewUrl?: string;
}

const FORMAT_BUTTONS = [
  { marker: "*", label: "B", title: "Bold (*text*)", className: "font-bold" },
  { marker: "_", label: "I", title: "Italic (_text_)", className: "italic font-serif" },
  { marker: "~", label: "S", title: "Strikethrough (~text~)", className: "line-through" },
  { marker: "```", label: "</>", title: "Monospace (```text```)", className: "font-mono text-xs" },
];

export interface ChatInputProps {
  input: string;
  setInput: (value: string) => void;
  isLocked: boolean;
  isQuotaExhausted?: boolean;
  loading: boolean;
  replyingTo: MessageItem | null;
  onCancelReply: () => void;
  editingMessage?: MessageItem | null;
  onCancelEdit?: () => void;
  onSubmitEdit?: (messageId: string, newContent: string) => Promise<void> | void;
  onSendMessage: (
    e?: React.FormEvent,
    attachment?: PendingAttachment | null,
    attachments?: PendingAttachment[]
  ) => void;
  onSendSticker: (stickerKey: string) => void;
  themeId?: ChatThemeId;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}

export function ChatInput({
  input,
  setInput,
  isLocked,
  isQuotaExhausted = false,
  loading,
  replyingTo,
  onCancelReply,
  editingMessage = null,
  onCancelEdit,
  onSubmitEdit,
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
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [waveBars, setWaveBars] = useState<number[]>(() => Array(20).fill(0.12));
  const [micActive, setMicActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wavRecorderRef = useRef<WavVoiceRecorder | null>(null);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [hasSelection, setHasSelection] = useState(false);

  /** Wraps the selected text with a WhatsApp marker (*bold*, _italic_, ~strike~, ```mono```). */
  const applyFormat = (marker: string) => {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end <= start) return;
    const selected = input.slice(start, end);
    const core = selected.trim();
    if (!core) return;
    const lead = selected.slice(0, selected.indexOf(core));
    const trail = selected.slice(selected.indexOf(core) + core.length);

    // Tapping the same button again removes the formatting (toggle)
    const alreadyWrapped =
      core.length > marker.length * 2 && core.startsWith(marker) && core.endsWith(marker);
    const replacement = alreadyWrapped
      ? lead + core.slice(marker.length, core.length - marker.length) + trail
      : lead + marker + core + marker + trail;

    const next = input.slice(0, start) + replacement + input.slice(end);
    setInput(next);
    requestAnimationFrame(() => {
      el.focus();
      const selStart = start + lead.length;
      const selEnd = start + replacement.length - trail.length;
      el.setSelectionRange(selStart, selEnd);
      setHasSelection(selEnd > selStart);
    });
  };

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      wavRecorderRef.current?.cancel();
      wavRecorderRef.current = null;
    };
  }, []);

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const clearRecordTimer = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  };

  const startRecording = async () => {
    setAttachError(null);
    try {
      const recorder = new WavVoiceRecorder();
      wavRecorderRef.current = recorder;
      setWaveBars(Array(20).fill(0.1));
      setMicActive(false);
      await recorder.start((level) => {
        if (level > 0.14) setMicActive(true);
        setWaveBars((prev) => [...prev.slice(1), level]);
      });
      setRecordSeconds(0);
      setIsRecording(true);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err: any) {
      setAttachError(err?.message || "Microphone permission denied or unavailable.");
      wavRecorderRef.current?.cancel();
      wavRecorderRef.current = null;
      clearRecordTimer();
    }
  };

  const cancelRecording = () => {
    wavRecorderRef.current?.cancel();
    wavRecorderRef.current = null;
    clearRecordTimer();
    setIsRecording(false);
    setRecordSeconds(0);
    setMicActive(false);
  };

  const finishAndSendRecording = async () => {
    if (isProcessingVoice) return;
    const rec = wavRecorderRef.current;
    wavRecorderRef.current = null;
    clearRecordTimer();
    setIsRecording(false);
    const fallbackDuration = recordSeconds;
    setRecordSeconds(0);
    setMicActive(false);

    if (!rec) return;

    setIsProcessingVoice(true);
    try {
      const result = await rec.stop();
      if (!result || result.blob.size === 0) {
        setAttachError("Could not capture audio. Please try again.");
        return;
      }
      if (!result.hasSound) {
        setAttachError("Mic didn't pick up your voice — check mic volume/mute and try again.");
        return;
      }
      if (result.blob.size > 3.5 * 1024 * 1024) {
        setAttachError("Voice note is too long (max ~1.5 min).");
        return;
      }

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = reject;
        reader.readAsDataURL(result.blob);
      });
      const base64 = dataUrl.split(",")[1] || "";
      if (!base64) return;

      const durationLabel = formatDuration(Math.max(result.durationSeconds, fallbackDuration || 1));
      onSendMessage(undefined, {
        name: `Voice note (${durationLabel})`,
        mimeType: "audio/wav",
        dataBase64: base64,
        previewUrl: dataUrl,
      });
    } catch {
      setAttachError("Could not save voice note. Please try again.");
    } finally {
      setIsProcessingVoice(false);
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedFiles = Array.from(e.target.files || []);
    e.target.value = "";
    if (pickedFiles.length === 0) return;
    setAttachError(null);

    try {
      const imageFiles = pickedFiles.filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length > 0) {
        const existingImages = attachments.filter((a) => a.mimeType.startsWith("image/"));
        const remainingSlots = Math.max(0, 4 - existingImages.length);
        if (remainingSlots === 0) {
          setAttachError("You can attach up to 4 images per message.");
          return;
        }

        const toProcess = imageFiles.slice(0, remainingSlots);
        if (imageFiles.length > remainingSlots) {
          setAttachError(`Only the first ${remainingSlots} image(s) were added (max 4 per message).`);
        }

        const processedImages: PendingAttachment[] = [];
        for (const file of toProcess) {
          if (file.size > 12 * 1024 * 1024) {
            setAttachError(`${file.name} is too large (max 12 MB before compression).`);
            continue;
          }
          const objectUrl = URL.createObjectURL(file);
          try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const img = new Image();
              img.onload = () => {
                // Keep 1600px max dimension & 0.85 JPEG quality so screenshot text & diagrams remain sharp for OCR
                const maxDim = 1600;
                const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                const ctx = canvas.getContext("2d");
                ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/jpeg", 0.85));
              };
              img.onerror = reject;
              img.src = objectUrl;
            });
            const base64 = dataUrl.split(",")[1];
            processedImages.push({
              name: file.name,
              mimeType: "image/jpeg",
              dataBase64: base64,
              previewUrl: dataUrl,
            });
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        }

        if (processedImages.length > 0) {
          setAttachments([...existingImages, ...processedImages]);
        }
        return;
      }

      const file = pickedFiles[0];
      if (file.type.startsWith("text/") || /\.(txt|md|csv|json)$/i.test(file.name)) {
        const textContent = await file.text();
        setAttachments([{ name: file.name, mimeType: file.type || "text/plain", textContent }]);
        return;
      }

      if (file.size > 3.5 * 1024 * 1024) {
        setAttachError("File must be under 3.5 MB.");
        return;
      }

      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      setAttachments([{ name: file.name, mimeType: file.type || "application/octet-stream", dataBase64: base64 }]);
    } catch {
      setAttachError("Could not read that file. Please try a supported JPG, PNG, WebP, or document.");
    }
  };

  const filteredEmojis = useMemo(() => {
    const q = emojiSearch.trim().toLowerCase();
    return EMOJI_CATALOG.filter((e) => {
      const catMatch = emojiCategory === "all" || e.cat === emojiCategory;
      const queryMatch = !q || e.tags.includes(q) || e.char.includes(q);
      return catMatch && queryMatch;
    });
  }, [emojiCategory, emojiSearch]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isQuotaExhausted) {
      e.preventDefault();
      return;
    }
    // Desktop shortcuts like WhatsApp Web: Ctrl/Cmd+B bold, Ctrl/Cmd+I italic, Ctrl/Cmd+Shift+X strike
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === "b" && !e.shiftKey) {
        e.preventDefault();
        applyFormat("*");
        return;
      }
      if (key === "i" && !e.shiftKey) {
        e.preventDefault();
        applyFormat("_");
        return;
      }
      if (key === "x" && e.shiftKey) {
        e.preventDefault();
        applyFormat("~");
        return;
      }
    }
    const isTouchDevice =
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches;
    if (isTouchDevice) {
      // On mobile phones, Return/Enter creates a new paragraph; use the Send button to send
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (editingMessage?.id && onSubmitEdit) {
        const trimmed = input.trim();
        if (trimmed) onSubmitEdit(editingMessage.id, trimmed);
        return;
      }
      onSendMessage();
    }
  };

  const handleInsertEmoji = (emoji: string) => {
    setInput(input + emoji);
    inputRef.current?.focus();
  };

  return (
    <footer
      style={{ paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}
      className={`shrink-0 ${theme.barBg} border-t border-white/10 z-20 transition-colors duration-500`}
    >
      <div className="max-w-3xl mx-auto w-full">
        {/* WhatsApp-Style Editing Message Banner */}
        {editingMessage && (
          <div className="mx-3 mt-2 px-3 py-2 rounded-xl bg-emerald-950/60 border border-emerald-500/35 flex items-center justify-between">
            <div className="border-l-2 border-emerald-400 pl-2.5 overflow-hidden">
              <p className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                <Pencil className="w-3 h-3" />
                Editing message
              </p>
              <p className="text-xs text-zinc-300 truncate max-w-md">{editingMessage.content}</p>
            </div>
            <button
              type="button"
              onClick={onCancelEdit}
              className="p-1 text-zinc-400 hover:text-white rounded-full"
              title="Cancel edit"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Replying-To Card Preview */}
        {!editingMessage && replyingTo && (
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

        {/* Pending Attachment Chips (Supports 1-4 Images or a Document/Video) */}
        {attachments.length > 0 && (
          <div className="mx-3 mt-2 px-3 py-2 rounded-xl bg-black/40 border border-white/15 flex items-center gap-2 overflow-x-auto">
            {attachments.map((att, idx) => (
              <div
                key={`${att.name}-${idx}`}
                className="relative flex items-center gap-2 px-2 py-1 rounded-lg bg-white/5 border border-white/10 shrink-0 max-w-[190px]"
              >
                {att.previewUrl ? (
                  <img src={att.previewUrl} alt={att.name} className="w-10 h-10 rounded-md object-cover shrink-0" />
                ) : att.mimeType.startsWith("video/") ? (
                  <Film className="w-5 h-5 text-emerald-400 shrink-0" />
                ) : (
                  <FileText className="w-5 h-5 text-emerald-400 shrink-0" />
                )}
                <span className="text-xs text-zinc-200 truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-0.5 rounded-full text-zinc-400 hover:text-white shrink-0"
                  title="Remove attachment"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {isProcessingVoice && (
          <div className="mx-3 mt-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <span>Processing voice note...</span>
          </div>
        )}
        {attachError && (
          <div className="mx-3 mt-1.5 text-[11px] text-red-300">{attachError}</div>
        )}

        {/* ChatGPT-style Rounded Pill Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isRecording) {
              finishAndSendRecording();
              return;
            }
            if (editingMessage?.id && onSubmitEdit) {
              const trimmed = input.trim();
              if (!trimmed) return;
              onSubmitEdit(editingMessage.id, trimmed);
              return;
            }
            if (!input.trim() && attachments.length === 0) return;
            const currentAttachments = [...attachments];
            setAttachments([]);
            onSendMessage(e, currentAttachments[0] || null, currentAttachments);
          }}
          className="p-3 sm:px-4 sm:py-3.5"
        >
          {isRecording ? (
            <div className="flex items-center justify-between gap-2.5 rounded-3xl px-3.5 py-2.5 border border-emerald-500/40 bg-[#142329]">
              <div className="flex items-center gap-2 shrink-0">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                <span className="text-xs font-mono font-semibold text-white">
                  {formatDuration(recordSeconds)}
                </span>
              </div>
              {/* WhatsApp-style Live Audio Waveform Meter */}
              <div className="flex-1 flex items-center justify-center gap-[3px] h-7 overflow-hidden px-1">
                {waveBars.map((lvl, idx) => (
                  <span
                    key={idx}
                    style={{ height: `${Math.round(Math.max(18, lvl * 100))}%` }}
                    className={`w-[3px] rounded-full transition-all duration-75 ${
                      micActive ? "bg-emerald-400" : "bg-zinc-500"
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={cancelRecording}
                  className="p-2 rounded-full text-red-300 hover:text-red-200 hover:bg-red-500/20 transition-colors"
                  title="Discard voice note"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={finishAndSendRecording}
                  className="p-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white transition-all active:scale-90"
                  title="Send voice note"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
          <div
            className={`relative flex items-end gap-2 rounded-3xl px-3 py-2 border transition-colors ${
              isLocked
                ? "bg-red-950/25 border-red-500/40"
                : editingMessage
                ? "bg-emerald-950/30 border-emerald-500/50"
                : theme.inputBg
            }`}
          >
            {/* WhatsApp-style formatting bar: appears when you select text in the box */}
            {hasSelection && !isQuotaExhausted && (
              <div className="absolute -top-11 left-1/2 -translate-x-1/2 z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-[#233138] border border-white/15 shadow-xl">
                {FORMAT_BUTTONS.map((btn) => (
                  <button
                    key={btn.marker}
                    type="button"
                    title={btn.title}
                    aria-label={btn.title}
                    onPointerDown={(e) => e.preventDefault()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyFormat(btn.marker)}
                    className={`min-w-[34px] h-8 px-2 rounded-full text-sm text-zinc-100 hover:bg-white/10 active:bg-white/20 ${btn.className}`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            )}
            {/* Emoji / Sticker Tray Button */}
            <button
              type="button"
              disabled={isQuotaExhausted}
              onClick={() => setShowPicker((prev) => !prev)}
              className={`p-2 rounded-full transition-colors shrink-0 disabled:opacity-30 ${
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
              data-tour="chat-input"
              rows={1}
              disabled={isQuotaExhausted}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 144)}px`;
              }}
              onSelect={(e) => {
                const el = e.currentTarget;
                setHasSelection(el.selectionEnd > el.selectionStart);
              }}
              onBlur={() => setHasSelection(false)}
              onKeyDown={handleKeyDown}
              placeholder={
                isQuotaExhausted
                  ? "Free-tier quota reached. Waiting for renewal..."
                  : editingMessage
                  ? "Edit your message..."
                  : isLocked
                  ? "Type an apology ('I'm sorry nah')..."
                  : "Message Bestie AI..."
              }
              className="flex-1 text-base sm:text-sm leading-5 bg-transparent text-zinc-100 placeholder-zinc-500 py-2 focus:outline-none resize-none max-h-36 overflow-y-auto disabled:opacity-50"
            />

            {!editingMessage && (
              <div data-tour="media-voice-tools" className="flex items-center shrink-0 rounded-full">
                {/* Media Attachment Button (Supports up to 4 images at once) */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*,.pdf,.txt,.md,.csv,.json"
                  onChange={handleFilePicked}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isQuotaExhausted}
                  onClick={() => fileInputRef.current?.click()}
                  className="p-2 rounded-full text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors shrink-0 disabled:opacity-30"
                  title="Attach Photos (up to 4), Video, or Document"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                {/* Voice Note Button */}
                <button
                  type="button"
                  disabled={isQuotaExhausted}
                  onClick={startRecording}
                  className="p-2 rounded-full text-zinc-400 hover:text-emerald-400 hover:bg-white/5 transition-colors shrink-0 disabled:opacity-30"
                  title="Record Voice Note"
                >
                  <Mic className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Send / Save Edit Button */}
            <button
              type="submit"
              disabled={isQuotaExhausted || loading || (!input.trim() && attachments.length === 0)}
              className={`p-2 rounded-full text-white font-medium transition-all disabled:opacity-30 disabled:scale-100 active:scale-90 shrink-0 ${
                editingMessage
                  ? "bg-emerald-500 hover:bg-emerald-400 text-white"
                  : isLocked
                  ? "bg-red-600 hover:bg-red-500"
                  : "bg-white text-black hover:bg-zinc-200 disabled:bg-zinc-600 disabled:text-zinc-300"
              }`}
              title={editingMessage ? "Save Edit" : isLocked ? "Send Apology" : "Send Message"}
            >
              {editingMessage ? (
                <Check className="w-4 h-4 text-white" />
              ) : isLocked ? (
                <HeartHandshake className="w-4 h-4 text-white" />
              ) : (
                <Send className="w-4 h-4 text-black" />
              )}
            </button>
          </div>
          )}
        </form>
      </div>
    </footer>
  );
}
