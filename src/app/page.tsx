"use client";

import React, { useState, useEffect, useRef } from "react";
import { Sparkles, Brain, Key, X, ExternalLink, Trash2, Pencil, Check } from "lucide-react";
import { ChatHeader, PersonaInfo } from "@/components/chat/ChatHeader";
import { MessageList, MessageItem } from "@/components/chat/MessageList";
import { LockoutBanner } from "@/components/chat/LockoutBanner";
import { QuotaBanner } from "@/components/chat/QuotaBanner";
import { LiveCallModal } from "@/components/chat/LiveCallModal";
import { IncomingCallModal } from "@/components/chat/IncomingCallModal";
import { OnboardingTourModal, TOUR_STORAGE_KEY } from "@/components/chat/OnboardingTourModal";
import { PermissionsSetupModal, PERMISSIONS_STORAGE_KEY } from "@/components/chat/PermissionsSetupModal";
import {
  detectScheduledCallFromTurn,
  loadScheduledCall,
  saveScheduledCall,
  ScheduledCallPlan,
} from "@/lib/voice/callScheduler";
import {
  getPersonaVoiceProfile,
  shouldReplyWithVoiceNote,
  shouldProactiveDropVoiceNote,
  getSavedVoiceEngine,
} from "@/lib/voice/voices";
import { detectOpenLoopFromMessage, loadOpenLoop, saveOpenLoop, OpenLoopPlan } from "@/lib/brain/openLoopScheduler";
import { isTierLevelUp, readDailyStreak, recordDailyStreak } from "@/lib/retention/bondStreak";
import { ChatInput, PendingAttachment } from "@/components/chat/ChatInput";
import { CHAT_THEMES, ChatThemeId } from "@/components/chat/themes";
import { AI_AVATARS, AiAvatarId } from "@/components/chat/avatars";
import { createClient } from "@/lib/supabase/client";

interface MemoryItem {
  id: string;
  category: string;
  fact: string;
  certainty?: string;
  importance?: number;
  previousFact?: string | null;
  confidence: number;
}

interface ConversationSummaryItem {
  id: string;
  personaId: string;
  title: string;
  lastMessageAt: string;
  createdAt: string;
  _count?: { messages: number };
}

function resizeAvatarDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 512;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    img.src = objectUrl;
  });
}

function scrollModalInputIntoView(e: React.FocusEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  setTimeout(() => {
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, 180);
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function BestieChatPage() {
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [storedHistory, setStoredHistory] = useState<MessageItem[]>([]);
  const [themeId, setThemeId] = useState<ChatThemeId>("midnight");
  const [input, setInput] = useState("");
  const [mood, setMood] = useState<"NEUTRAL" | "ANNOYED" | "ANGRY">("NEUTRAL");
  const [tier, setTier] = useState<string>("Acquaintance");
  const [streakDays, setStreakDays] = useState<number>(0);
  const prevTierRef = useRef<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<string | null>(null);
  const [offenseTier, setOffenseTier] = useState<number>(0);
  const [triggeredReason, setTriggeredReason] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [persona, setPersona] = useState<PersonaInfo | null>(null);
  const [allPersonas, setAllPersonas] = useState<PersonaInfo[]>([]);
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean>(true);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  const [loading, setLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [researchStatus, setResearchStatus] = useState<string | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [resetting, setResetting] = useState(false);
  const [syncingWorld, setSyncingWorld] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<string>("");
  const [quotaRenewAt, setQuotaRenewAt] = useState<string | null>(null);
  const [quotaCountdown, setQuotaCountdown] = useState<string>("");
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  const isQuotaExhausted = Boolean(
    quotaRenewAt && new Date(quotaRenewAt).getTime() > Date.now()
  );

  const activateQuotaLockout = (renewAtIso?: string | null) => {
    const targetIso =
      renewAtIso && !isNaN(new Date(renewAtIso).getTime())
        ? renewAtIso
        : new Date(Date.now() + 60 * 60 * 1000).toISOString();
    setQuotaRenewAt(targetIso);
    try {
      localStorage.setItem("bestie_quota_renew_at", targetIso);
    } catch {}
  };

  // Modals
  const [showMemoryModal, setShowMemoryModal] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(true);
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryDraft, setEditingMemoryDraft] = useState<string>("");
  const [styleSummary, setStyleSummary] = useState<string | null>(null);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, "UP" | "DOWN">>({});
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [customWallpaper, setCustomWallpaper] = useState<string | null>(null);
  const [wallpaperDim, setWallpaperDim] = useState<number>(62);
  const [aiAvatar, setAiAvatar] = useState<AiAvatarId>("teddy");
  const [personaNickname, setPersonaNickname] = useState<string>("");
  const [userNickname, setUserNickname] = useState<string>("");
  const [userAvatarUrl, setUserAvatarUrl] = useState<string | null>(null);
  const [hasPreviousAvatar, setHasPreviousAvatar] = useState<boolean>(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);
  const [onboardingPersonaId, setOnboardingPersonaId] = useState<string>("AI-1");
  const [onboardingAiName, setOnboardingAiName] = useState<string>("");
  const [onboardingUserName, setOnboardingUserName] = useState<string>("");
  const [onboardingAvatarUrl, setOnboardingAvatarUrl] = useState<string | null>(null);
  const [onboardingAiAvatar, setOnboardingAiAvatar] = useState<AiAvatarId>("teddy");
  const [savingProfile, setSavingProfile] = useState(false);
  const pendingAttachmentRef = useRef<PendingAttachment | null>(null);
  const pendingAttachmentsRef = useRef<PendingAttachment[]>([]);

  // Replying & Editing state
  const [replyingTo, setReplyingTo] = useState<MessageItem | null>(null);
  const [editingMessage, setEditingMessage] = useState<MessageItem | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);

  // PWA Add-to-Home-Screen & Push Notifications state
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [canAutoInstall, setCanAutoInstall] = useState(false);
  const [showLiveCall, setShowLiveCall] = useState(false);
  const [showTutorialModal, setShowTutorialModal] = useState(false);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const welcomeTriggeredConvRef = useRef<string | null>(null);
  const [liveCallDirection, setLiveCallDirection] = useState<"incoming" | "outgoing">("outgoing");
  const [liveCallReason, setLiveCallReason] = useState<string | null>(null);
  const [incomingCall, setIncomingCall] = useState<ScheduledCallPlan | null>(null);
  const [scheduledCall, setScheduledCall] = useState<ScheduledCallPlan | null>(null);
  const [pendingOpenLoop, setPendingOpenLoop] = useState<OpenLoopPlan | null>(null);
  const lastCheckedCallMsgRef = useRef<string | null>(null);
  const lastCheckedLoopMsgRef = useRef<string | null>(null);
  const [isIosDevice, setIsIosDevice] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const deferredInstallPromptRef = useRef<any>(null);

  // Multi-conversation state (strictly isolated per conversationId)
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummaryItem[]>([]);
  const [showConversationsModal, setShowConversationsModal] = useState(false);
  const [creatingConversation, setCreatingConversation] = useState(false);

  // Multi-message outgoing queue for rapid-fire typing
  const outgoingQueueRef = useRef<
    Array<{
      tempId: string;
      content: string;
      replyToId: string | null;
      replyTo: MessageItem["replyTo"] | null;
    }>
  >([]);
  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isProcessingQueueRef = useRef<boolean>(false);
  const lastActivityTimeRef = useRef<number>(Date.now());
  const hasUnsentInputRef = useRef<boolean>(false);
  const proactiveSentThisIdleRef = useRef<boolean>(false);
  const proactiveCallEscalateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    hasUnsentInputRef.current = input.trim().length > 0;
    if (input.length > 0) {
      lastActivityTimeRef.current = Date.now();
      proactiveSentThisIdleRef.current = false;
      if (proactiveCallEscalateTimerRef.current) {
        clearTimeout(proactiveCallEscalateTimerRef.current);
        proactiveCallEscalateTimerRef.current = null;
      }
    }
  }, [input]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const skipNextAutoScrollRef = useRef<boolean>(false);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    // Enforce "Remember me" off -> sign out when browser session restarts
    try {
      if (
        localStorage.getItem("bestie_ephemeral_login") === "1" &&
        !sessionStorage.getItem("bestie_session_active")
      ) {
        localStorage.removeItem("bestie_ephemeral_login");
        const supabase = createClient();
        supabase.auth.signOut().finally(() => {
          window.location.href = "/login";
        });
        return;
      }
    } catch {
      // Ignore storage errors
    }

    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }

    scrollToBottom();
  }, [messages, isTyping]);

  // Load initial chat data (or switch persona / conversation)
  const loadChatData = async (personaIdParam?: string, conversationIdParam?: string | null) => {
    try {
      const qs = new URLSearchParams();
      if (personaIdParam) qs.set("personaId", personaIdParam);
      let convToLoad = conversationIdParam;
      if (convToLoad === undefined && typeof window !== "undefined") {
        try {
          const storageKey = `bestie_active_conv_${personaIdParam || "default"}`;
          convToLoad = localStorage.getItem(storageKey);
        } catch {}
      }
      if (convToLoad) qs.set("conversationId", convToLoad);

      const url = qs.toString() ? `/api/chat?${qs.toString()}` : "/api/chat";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to load chat data");
      const data = await res.json();

      if (data.all_personas) setAllPersonas(data.all_personas);
      if (data.persona) setPersona(data.persona);
      if (data.conversation?.id) {
        setActiveConversationId(data.conversation.id);
        try {
          if (data.persona?.id) {
            localStorage.setItem(`bestie_active_conv_${data.persona.id}`, data.conversation.id);
          }
          localStorage.setItem("bestie_active_conv_default", data.conversation.id);
        } catch {}
      }
      if (Array.isArray(data.conversations)) {
        setConversations(data.conversations);
      }
      if (typeof data.has_gemini_key === "boolean") setHasGeminiKey(data.has_gemini_key);
      if (typeof data.is_admin === "boolean") setIsAdmin(data.is_admin);
      if (data.user_memories) setMemories(data.user_memories);
      if (data.user_style_summary !== undefined) setStyleSummary(data.user_style_summary);
      if (typeof data.has_more_messages === "boolean") setHasMoreMessages(data.has_more_messages);

      if (data.user) {
        if (data.user.avatarUrl !== undefined) setUserAvatarUrl(data.user.avatarUrl);
        if (typeof data.user.hasPreviousAvatar === "boolean") {
          setHasPreviousAvatar(data.user.hasPreviousAvatar);
        }
        if (data.user.onboardedPersonaChoice === false) {
          setOnboardingUserName(data.user.username || data.user.name || "");
          setOnboardingAvatarUrl(data.user.avatarUrl || null);
          setShowOnboardingModal(true);
        }
      }

      if (data.relationship) {
        setMood(data.relationship.current_mood || "NEUTRAL");
        const initialTier = data.relationship.tier || "Acquaintance";
        prevTierRef.current = initialTier;
        setTier(initialTier);
        setStreakDays(readDailyStreak(data.persona?.id));
        setCooldownUntil(data.relationship.cooldown_until || null);
        setOffenseTier(data.relationship.offense_tier || 0);
        if (data.relationship.ai_avatar && AI_AVATARS[data.relationship.ai_avatar as AiAvatarId]) {
          setAiAvatar(data.relationship.ai_avatar as AiAvatarId);
        }
        setPersonaNickname(data.relationship.persona_nickname || "");
        setUserNickname(data.relationship.user_nickname || "");

        if (data.relationship.messages && Array.isArray(data.relationship.messages)) {
          setStoredHistory(data.relationship.messages);
          // Automatically restore latest messages so refreshing never wipes your active chat
          setMessages(data.relationship.messages);

          // If user just logged into a fresh/empty chat, let AI send the very first opening text!
          const convKey = data.conversation?.id || data.persona?.id || "default";
          if (
            data.relationship.messages.length === 0 &&
            !data.is_locked &&
            welcomeTriggeredConvRef.current !== convKey
          ) {
            welcomeTriggeredConvRef.current = convKey;
            setIsTyping(true);
            fetch("/api/welcome-opening", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                personaId: data.persona?.id,
                conversationId: data.conversation?.id,
                userTimeZone:
                  typeof Intl !== "undefined"
                    ? Intl.DateTimeFormat().resolvedOptions().timeZone
                    : undefined,
              }),
            })
              .then((r) => r.json())
              .then((resData) => {
                if (resData?.initiated && resData?.message) {
                  setMessages((prev) => (prev.length === 0 ? [resData.message] : prev));
                  lastActivityTimeRef.current = Date.now();
                }
              })
              .catch(() => {})
              .finally(() => setIsTyping(false));
          }
        }
      }

      // Show interactive step-by-step tutorial once for first-time users (unless persona setup is open)
      if (typeof window !== "undefined" && data.user?.onboardedPersonaChoice !== false) {
        try {
          if (!localStorage.getItem(TOUR_STORAGE_KEY)) {
            setShowTutorialModal(true);
          } else if (!localStorage.getItem(PERMISSIONS_STORAGE_KEY)) {
            const notifGranted =
              "Notification" in window && Notification.permission === "granted";
            if (navigator.permissions?.query) {
              navigator.permissions
                .query({ name: "microphone" as PermissionName })
                .then((micPerm) => {
                  if (micPerm.state === "granted" && (notifGranted || !("Notification" in window))) {
                    localStorage.setItem(PERMISSIONS_STORAGE_KEY, "1");
                  } else {
                    setShowPermissionsModal(true);
                  }
                })
                .catch(() => setShowPermissionsModal(true));
            } else {
              setShowPermissionsModal(true);
            }
          }
        } catch {}
      }

      if (typeof data.is_locked === "boolean") {
        setIsLocked(data.is_locked);
      }

      // If previous chat ended with goodnight/bye, AI greets user first on return;
      // otherwise check for 10h+ absence callout & friendship decay
      if (data.should_return_greeting && data.persona?.id) {
        fetch("/api/proactive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ personaId: data.persona.id, trigger: "RETURN_GREETING" }),
        })
          .then((r) => r.json())
          .then((greet) => {
            if (greet?.initiated && greet?.message) {
              setMessages((prev) => [...prev, greet.message]);
              lastActivityTimeRef.current = Date.now();
            }
          })
          .catch(() => {});
      } else if (data.persona?.id && data.user?.onboardedPersonaChoice !== false) {
        fetch("/api/proactive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ personaId: data.persona.id, trigger: "ABSENCE_CALLOUT" }),
        })
          .then((r) => r.json())
          .then((callout) => {
            if (callout?.relationship) {
              setTier(callout.relationship.tier || "Acquaintance");
              setMood(callout.relationship.current_mood || "NEUTRAL");
            }
            if (callout?.initiated && callout?.message) {
              setMessages((prev) =>
                prev.some((m) => m.id === callout.message.id) ? prev : [...prev, callout.message]
              );
              lastActivityTimeRef.current = Date.now();
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      console.error("Error loading chat data:", err);
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadChatData();
    try {
      const savedTheme = localStorage.getItem("bestie_chat_theme") as ChatThemeId | null;
      if (savedTheme && CHAT_THEMES[savedTheme]) {
        setThemeId(savedTheme);
      }
      const savedWallpaper = localStorage.getItem("bestie_custom_wallpaper");
      if (savedWallpaper) {
        setCustomWallpaper(savedWallpaper);
      }
      const savedDim = localStorage.getItem("bestie_wallpaper_dim");
      if (savedDim !== null) {
        const parsedDim = Number(savedDim);
        if (!Number.isNaN(parsedDim)) setWallpaperDim(Math.max(0, Math.min(88, parsedDim)));
      }
    } catch {}

    // Detect iOS & register PWA install prompt + Service Worker for Web Push
    if (typeof window !== "undefined") {
      setIsIosDevice(/iPad|iPhone|iPod/.test(navigator.userAgent));
      const handleBeforeInstall = (ev: Event) => {
        ev.preventDefault();
        deferredInstallPromptRef.current = ev;
        setCanAutoInstall(true);
      };
      const handleAppInstalled = () => {
        deferredInstallPromptRef.current = null;
        setCanAutoInstall(false);
        setShowInstallModal(false);
      };
      window.addEventListener("beforeinstallprompt", handleBeforeInstall);
      window.addEventListener("appinstalled", handleAppInstalled);

      if ("serviceWorker" in navigator) {
        navigator.serviceWorker
          .register("/sw.js")
          .then((reg) => reg.pushManager?.getSubscription())
          .then((sub) => {
            if (sub) setPushEnabled(true);
          })
          .catch(() => {});
      }
    }

    // Track iOS/Android visualViewport so the chat shrinks cleanly above the keyboard with zero gap
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) {
      return () => {
        if (batchTimerRef.current) clearTimeout(batchTimerRef.current);
      };
    }
    const syncViewport = () => {
      setViewportHeight(vv.height);
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    syncViewport();
    vv.addEventListener("resize", syncViewport);
    vv.addEventListener("scroll", syncViewport);
    return () => {
      if (batchTimerRef.current) clearTimeout(batchTimerRef.current);
      vv.removeEventListener("resize", syncViewport);
      vv.removeEventListener("scroll", syncViewport);
    };
  }, []);

  const handleSelectTheme = (nextTheme: ChatThemeId) => {
    setThemeId(nextTheme);
    try {
      localStorage.setItem("bestie_chat_theme", nextTheme);
    } catch {}
    setToast(`Theme switched to ${CHAT_THEMES[nextTheme].name}`);
  };

  // Cooldown countdown timer
  useEffect(() => {
    if (!cooldownUntil) {
      setCountdown("");
      return;
    }

    const interval = setInterval(() => {
      const now = Date.now();
      const target = new Date(cooldownUntil).getTime();
      const diff = target - now;

      if (diff <= 0) {
        setCountdown("");
        setCooldownUntil(null);
        setIsLocked(false);
        setMood("NEUTRAL");
        setOffenseTier(0);
        setTriggeredReason(null);
        clearInterval(interval);

        // Trigger Tier 1 overreaction apology check when cooldown expires naturally
        fetch("/api/proactive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            personaId: persona?.id,
            trigger: "COOLDOWN_CHECK",
          }),
        })
          .then((r) => r.json())
          .then((data) => {
            if (data?.initiated && data?.message) {
              setMessages((prev) => [...prev, data.message]);
            }
          })
          .catch(() => {});
      } else {
        const hours = Math.floor(diff / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);

        const pad = (n: number) => n.toString().padStart(2, "0");
        if (hours > 0) {
          setCountdown(`${pad(hours)}:${pad(minutes)}:${pad(seconds)}`);
        } else {
          setCountdown(`${pad(minutes)}:${pad(seconds)}`);
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [cooldownUntil]);

  // 5-minute idle Silence Detector (fires at most once per idle stretch)
  useEffect(() => {
    const inactivityInterval = setInterval(async () => {
      if (
        mood !== "NEUTRAL" ||
        isLocked ||
        loading ||
        isTyping ||
        messages.length === 0 ||
        hasUnsentInputRef.current ||
        proactiveSentThisIdleRef.current
      ) {
        return;
      }
      const elapsed = (Date.now() - lastActivityTimeRef.current) / 1000;
      if (elapsed >= 300) {
        proactiveSentThisIdleRef.current = true;
        lastActivityTimeRef.current = Date.now();
        try {
          const res = await fetch("/api/proactive", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              personaId: persona?.id,
              trigger: "SILENCE",
            }),
          });
          const data = await res.json();
          if (data.initiated && data.message) {
            setIsTyping(true);
            setTimeout(() => {
              setIsTyping(false);
              const proactiveMsg = data.message;
              setMessages((prev) => [...prev, proactiveMsg]);
              lastActivityTimeRef.current = Date.now();
              if (proactiveMsg?.content && shouldProactiveDropVoiceNote(proactiveMsg.content)) {
                const vp = getPersonaVoiceProfile(persona?.name);
                fetch("/api/tts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ text: proactiveMsg.content, voice: vp.voiceId, engine: getSavedVoiceEngine() }),
                })
                  .then((r) => (r.ok ? r.blob() : null))
                  .then((blob) => {
                    if (!blob || blob.size < 200) return;
                    const audioUrl = URL.createObjectURL(blob);
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === proactiveMsg.id
                          ? {
                              ...m,
                              attachmentType: "audio",
                              attachmentName: vp.gender,
                              attachmentPreview: audioUrl,
                            }
                          : m
                      )
                    );
                  })
                  .catch(() => {});
              }
              // If user stays frozen on the app for 3m 30s (210s) after check-in with no reply, AI rings them!
              if (proactiveCallEscalateTimerRef.current) {
                clearTimeout(proactiveCallEscalateTimerRef.current);
              }
              proactiveCallEscalateTimerRef.current = setTimeout(() => {
                proactiveCallEscalateTimerRef.current = null;
                if (
                  typeof document !== "undefined" &&
                  document.visibilityState === "visible" &&
                  !hasUnsentInputRef.current &&
                  proactiveSentThisIdleRef.current
                ) {
                  setIncomingCall((prev) =>
                    prev ?? {
                      id: `checkin-call-${Date.now()}`,
                      triggerAt: Date.now(),
                      reason: "Checking in on you since you went quiet 👀",
                    }
                  );
                }
              }, 210000);
            }, 1000);
          }
        } catch (err) {
          console.error("Proactive silence check-in failed:", err);
        }
      }
    }, 15000);

    return () => clearInterval(inactivityInterval);
  }, [mood, isLocked, loading, isTyping, messages.length, persona?.id]);

  // Sync Live World & Cultural Feed handler
  const handleSyncWorldFeed = async () => {
    try {
      setSyncingWorld(true);
      const res = await fetch("/api/world-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId: persona?.id }),
      });
      if (!res.ok) throw new Error("World sync failed");
      const data = await res.json();
      const count = data.contexts?.length || 0;
      const boundaryMsg =
        data.seededBoundaries?.length > 0
          ? ` (+${data.seededBoundaries.length} organic boundary)`
          : "";
      setToast(`🌍 Synced ${count} live cultural topics for ${data.personaName || persona?.name}${boundaryMsg}!`);
    } catch (err: any) {
      setToast(err.message || "Failed to sync world feed");
    } finally {
      setSyncingWorld(false);
    }
  };

  // Simulate Routine Check-In handler
  const handleSimulateRoutine = async () => {
    try {
      setIsTyping(true);
      const res = await fetch("/api/proactive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaId: persona?.id,
          trigger: "ROUTINE",
        }),
      });
      const data = await res.json();
      setIsTyping(false);
      if (data.initiated && data.message) {
        setMessages((prev) => [...prev, data.message]);
        lastActivityTimeRef.current = Date.now();
        setToast("Routine check-in triggered!");
      } else {
        setToast("Routine check-in skipped (persona may be in cooldown).");
      }
    } catch (err: any) {
      setIsTyping(false);
      setToast(err.message || "Failed to simulate routine check-in");
    }
  };

  // Toast auto-clear
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // Restore & track free-tier quota renewal countdown; re-activate Send immediately on renewal
  useEffect(() => {
    try {
      const saved = localStorage.getItem("bestie_quota_renew_at");
      if (saved) {
        if (new Date(saved).getTime() > Date.now()) {
          setQuotaRenewAt(saved);
        } else {
          localStorage.removeItem("bestie_quota_renew_at");
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!quotaRenewAt) {
      setQuotaCountdown("");
      return;
    }

    const updateTimer = () => {
      const diff = new Date(quotaRenewAt).getTime() - Date.now();
      if (diff <= 0) {
        setQuotaRenewAt(null);
        setQuotaCountdown("");
        try {
          localStorage.removeItem("bestie_quota_renew_at");
        } catch {}
        setToast("Free-tier quota renewed! You can chat again.");
        return;
      }
      const mins = Math.floor(diff / 60000);
      const secs = Math.floor((diff % 60000) / 1000);
      setQuotaCountdown(mins > 0 ? `${mins}m ${secs}s` : `${secs}s`);
    };

    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [quotaRenewAt]);

  // Dev Reset
  const handleDevReset = async () => {
    try {
      setResetting(true);
      const res = await fetch("/api/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId: persona?.id }),
      });
      if (!res.ok) throw new Error("Reset failed");
      setMood("NEUTRAL");
      setCooldownUntil(null);
      setOffenseTier(0);
      setIsLocked(false);
      setTriggeredReason(null);
      setToast("Dev Reset: Mood set to Neutral, cooldown cleared.");
    } catch (err: any) {
      setToast(err.message || "Failed to reset dev state");
    } finally {
      setResetting(false);
    }
  };

  // Configure Gemini Key
  const handleSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyInput.trim()) return;

    try {
      setSavingKey(true);
      const res = await fetch("/api/dev/set-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: apiKeyInput.trim() }),
      });
      if (!res.ok) throw new Error("Failed to save key");
      setHasGeminiKey(true);
      setShowKeyModal(false);
      setApiKeyInput("");
      setToast("✨ Gemini API Key connected! Live AI reasoning active.");
    } catch (err: any) {
      setToast(err.message || "Failed to save key");
    } finally {
      setSavingKey(false);
    }
  };

  // Message Reference Quoting
  const handleStartReply = (msg: MessageItem) => {
    setReplyingTo(msg);
    inputRef.current?.focus();
  };

  const scrollToQuotedMessage = (messageId: string) => {
    const element = document.getElementById(`msg-${messageId}`);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMessageId(messageId);
      setTimeout(() => setHighlightedMessageId(null), 1500);
    }
  };

  // Outgoing multi-message queue engine
  const processNextInQueue = async () => {
    if (isProcessingQueueRef.current || outgoingQueueRef.current.length === 0) {
      return;
    }

    isProcessingQueueRef.current = true;
    setLoading(true);
    setIsTyping(true);
    lastActivityTimeRef.current = Date.now();

    const streak = recordDailyStreak(persona?.id);
    setStreakDays(streak.count);
    if (streak.incremented && streak.count >= 2) {
      setToast(`🔥 ${streak.count}-day streak with ${personaNickname || persona?.name || "Bestie"}!`);
    }

    const batch = [...outgoingQueueRef.current];
    outgoingQueueRef.current = [];
    const singleItem = batch.length === 1 ? batch[0] : null;
    const currentReplyToId = singleItem
      ? singleItem.replyToId
      : batch.find((b) => b.replyToId)?.replyToId || null;
    const streamReplyTo = singleItem
      ? singleItem.replyTo || {
          id: singleItem.tempId,
          content: singleItem.content,
          role: "user" as const,
        }
      : null;
    const currentAttachment = pendingAttachmentRef.current;
    const currentAttachments = pendingAttachmentsRef.current;
    pendingAttachmentRef.current = null;
    pendingAttachmentsRef.current = [];
    const hasAnyAttach = Boolean(currentAttachment) || currentAttachments.length > 0;

    try {
      const isSingleStream = batch.length === 1 && !hasAnyAttach;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: batch.length > 1 ? batch.map((b) => b.content) : undefined,
          message: singleItem ? singleItem.content : undefined,
          replyToId: currentReplyToId,
          personaId: persona?.id,
          conversationId: activeConversationId,
          stream: isSingleStream,
          userTimeZone:
            typeof Intl !== "undefined"
              ? Intl.DateTimeFormat().resolvedOptions().timeZone
              : undefined,
          attachment:
            currentAttachments.length <= 1 && currentAttachment
              ? {
                  name: currentAttachment.name,
                  mimeType: currentAttachment.mimeType,
                  dataBase64: currentAttachment.dataBase64,
                  textContent: currentAttachment.textContent,
                }
              : undefined,
          attachments:
            currentAttachments.length > 0
              ? currentAttachments.map((a) => ({
                  name: a.name,
                  mimeType: a.mimeType,
                  dataBase64: a.dataBase64,
                  textContent: a.textContent,
                }))
              : undefined,
        }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        if (res.status === 429 || errorData?.quota_exhausted) {
          activateQuotaLockout(errorData?.renew_at);
          setIsTyping(false);
          return;
        }
        throw new Error(errorData.error || "Failed to send message");
      }

      if (isSingleStream && res.headers.get("content-type")?.includes("text/event-stream") && res.body) {
        const streamMsgId = `ai-stream-${Date.now()}`;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let addedBubble = false;
        let accumulated = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const payload = JSON.parse(line.slice(6));
            if (payload.type === "research_status" && payload.text) {
              setResearchStatus(String(payload.text));
              setIsTyping(true);
              scrollToBottom();
            } else if (payload.type === "chunk" && payload.text) {
              accumulated += payload.text;
              const display = accumulated.replace(/^\[REACT:[^\]]+\]\s*/i, "");
              if (!addedBubble) {
                addedBubble = true;
                setResearchStatus(null);
                setIsTyping(false);
                setMessages((prev) => [
                  ...prev,
                  {
                    id: streamMsgId,
                    role: "assistant",
                    content: display,
                    timestamp: new Date(),
                    replyToId: streamReplyTo?.id || null,
                    replyTo: streamReplyTo,
                  },
                ]);
              } else {
                setMessages((prev) =>
                  prev.map((m) => (m.id === streamMsgId ? { ...m, content: display } : m))
                );
              }
              scrollToBottom();
            } else if (payload.type === "done") {
              setResearchStatus(null);
              if (typeof payload.has_gemini_key === "boolean") setHasGeminiKey(payload.has_gemini_key);
              if (payload.conversationId) {
                setActiveConversationId(payload.conversationId);
                try {
                  if (persona?.id) {
                    localStorage.setItem(`bestie_active_conv_${persona.id}`, payload.conversationId);
                  }
                  localStorage.setItem("bestie_active_conv_default", payload.conversationId);
                } catch {}
              }
              if ((payload.savedUserMessageId || payload.savedAssistantMessageId) && singleItem) {
                const savedUserId = payload.savedUserMessageId ? String(payload.savedUserMessageId) : null;
                const savedAiId = payload.savedAssistantMessageId ? String(payload.savedAssistantMessageId) : null;
                const aiReact = payload.aiReactionEmoji || undefined;
                setMessages((prev) =>
                  prev.map((m) => {
                    if (savedUserId && m.id === singleItem.tempId) {
                      return { ...m, id: savedUserId, ...(aiReact ? { aiReaction: aiReact } : {}) };
                    }
                    if (m.id === streamMsgId) {
                      const nextReplyToId =
                        savedUserId && m.replyToId === singleItem.tempId ? savedUserId : m.replyToId;
                      const nextReplyTo =
                        savedUserId && m.replyTo && m.replyTo.id === singleItem.tempId
                          ? { ...m.replyTo, id: savedUserId }
                          : m.replyTo;
                      return {
                        ...m,
                        id: savedAiId || m.id,
                        replyToId: nextReplyToId,
                        replyTo: nextReplyTo,
                      };
                    }
                    return m;
                  })
                );
              }
              if (payload.relationship) {
                setMood(payload.relationship.current_mood || "NEUTRAL");
                const nextTier = payload.relationship.tier || "Acquaintance";
                if (isTierLevelUp(prevTierRef.current, nextTier)) {
                  setToast(`🎉 Bond Level Up! You & ${personaNickname || persona?.name || "Bestie"} are now ${nextTier}!`);
                }
                prevTierRef.current = nextTier;
                setTier(nextTier);
                setCooldownUntil(payload.relationship.cooldown_until || null);
                setOffenseTier(payload.relationship.offense_tier || 0);
              }
              if (typeof payload.is_locked === "boolean") setIsLocked(payload.is_locked);

              // If user explicitly asked for a voice note in text ("send me a vn"), convert reply into playable VN!
              const finalText = typeof payload.reply === "string" ? payload.reply : "";
              const targetMsgId = payload.savedAssistantMessageId
                ? String(payload.savedAssistantMessageId)
                : streamMsgId;
              if (singleItem && finalText && shouldReplyWithVoiceNote(singleItem.content, finalText, false)) {
                const vp = getPersonaVoiceProfile(persona?.name);
                setIsRecordingAudio(true);
                fetch("/api/tts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ text: finalText, voice: vp.voiceId, engine: getSavedVoiceEngine() }),
                })
                  .then((r) => (r.ok ? r.blob() : null))
                  .then((blob) => {
                    if (!blob || blob.size < 200) return;
                    const audioUrl = URL.createObjectURL(blob);
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === targetMsgId || m.id === streamMsgId
                          ? {
                              ...m,
                              attachmentType: "audio",
                              attachmentName: vp.gender,
                              attachmentPreview: audioUrl,
                            }
                          : m
                      )
                    );
                  })
                  .catch(() => {})
                  .finally(() => setIsRecordingAudio(false));
              }
            } else if (payload.type === "quota_exhausted") {
              activateQuotaLockout(payload.renew_at);
              setResearchStatus(null);
              setIsTyping(false);
              return;
            } else if (payload.type === "error") {
              setResearchStatus(null);
              throw new Error(payload.error || "Stream failed");
            }
          }
        }
        return;
      }

      const data = await res.json();
      if (typeof data.has_gemini_key === "boolean") setHasGeminiKey(data.has_gemini_key);

      // Replace optimistic temp-* IDs with real persisted DB IDs so swipe-replies never fail FK
      if (Array.isArray(data.userMessages) && data.userMessages.length > 0) {
        const tempToSaved = new Map<string, any>();
        batch.forEach((b, i) => {
          if (data.userMessages[i]?.id) {
            tempToSaved.set(b.tempId, data.userMessages[i]);
          }
        });

        setMessages((prev) => {
          let fallbackIdx = 0;
          return prev.map((m) => {
            const matched = m.id ? tempToSaved.get(m.id) : undefined;
            if (matched) {
              const aiReact =
                data.aiReaction && data.aiReaction.messageId === matched.id
                  ? data.aiReaction.emoji
                  : m.aiReaction;
              return {
                ...m,
                id: matched.id,
                content: matched.content || m.content,
                aiReaction: aiReact,
              };
            }
            if (
              tempToSaved.size === 0 &&
              m.role === "user" &&
              (String(m.id || "").startsWith("user-") || String(m.id || "").startsWith("temp-")) &&
              fallbackIdx < data.userMessages.length
            ) {
              const saved = data.userMessages[fallbackIdx++];
              if (saved?.id) {
                const aiReact =
                  data.aiReaction && data.aiReaction.messageId === saved.id
                    ? data.aiReaction.emoji
                    : m.aiReaction;
                return { ...m, id: saved.id, aiReaction: aiReact };
              }
            }
            return m;
          });
        });
      }

      if (data.relationship) {
        setMood(data.relationship.current_mood || "NEUTRAL");
        const nextTier = data.relationship.tier || "Acquaintance";
        if (isTierLevelUp(prevTierRef.current, nextTier)) {
          setToast(`🎉 Bond Level Up! You & ${personaNickname || persona?.name || "Bestie"} are now ${nextTier}!`);
        }
        prevTierRef.current = nextTier;
        setTier(nextTier);
        setCooldownUntil(data.relationship.cooldown_until || null);
        setOffenseTier(data.relationship.offense_tier || 0);
      }

      if (typeof data.is_locked === "boolean") {
        setIsLocked(data.is_locked);
      }

      // If previous chat ended with goodnight/bye, AI greets user first on return;
      // otherwise check for 10h+ absence callout & friendship decay
      if (data.should_return_greeting && data.persona?.id) {
        fetch("/api/proactive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ personaId: data.persona.id, trigger: "RETURN_GREETING" }),
        })
          .then((r) => r.json())
          .then((greet) => {
            if (greet?.initiated && greet?.message) {
              setMessages((prev) => [...prev, greet.message]);
              lastActivityTimeRef.current = Date.now();
            }
          })
          .catch(() => {});
      } else if (data.persona?.id && data.user?.onboardedPersonaChoice !== false) {
        fetch("/api/proactive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ personaId: data.persona.id, trigger: "ABSENCE_CALLOUT" }),
        })
          .then((r) => r.json())
          .then((callout) => {
            if (callout?.relationship) {
              setTier(callout.relationship.tier || "Acquaintance");
              setMood(callout.relationship.current_mood || "NEUTRAL");
            }
            if (callout?.initiated && callout?.message) {
              setMessages((prev) =>
                prev.some((m) => m.id === callout.message.id) ? prev : [...prev, callout.message]
              );
              lastActivityTimeRef.current = Date.now();
            }
          })
          .catch(() => {});
      }

      if (data.cooldown_reason) {
        setTriggeredReason(data.cooldown_reason);
      } else if (data.evaluation?.triggered_quote) {
        setTriggeredReason(
          `You said "${data.evaluation.triggered_quote}". That crossed my boundary on ${
            data.evaluation.triggered_topic || "respect"
          }.`
        );
      } else if (data.evaluation?.triggered_topic) {
        setTriggeredReason(data.evaluation.triggered_topic);
      }

      if (data.evaluation?.is_apology && data.evaluation?.apology_sincerity >= 50) {
        setTriggeredReason(null);
      }

      const fallbackReplyTarget = singleItem
        ? singleItem.replyTo || {
            id: data.userMessages?.[0]?.id || singleItem.tempId,
            content: singleItem.content,
            role: "user" as const,
          }
        : null;

      const incomingReplies: MessageItem[] =
        Array.isArray(data.replies) && data.replies.length > 0
          ? data.replies.map((r: MessageItem) => {
              if (!r.replyTo && fallbackReplyTarget) {
                return {
                  ...r,
                  replyToId: r.replyToId || fallbackReplyTarget.id,
                  replyTo: fallbackReplyTarget,
                };
              }
              return r;
            })
          : [
              {
                role: "assistant",
                content: data.reply,
                timestamp: new Date(),
                ...(fallbackReplyTarget
                  ? { replyToId: fallbackReplyTarget.id, replyTo: fallbackReplyTarget }
                  : {}),
              },
            ];

      const userSentAudio = Boolean(
        currentAttachment?.mimeType?.startsWith("audio/") ||
          currentAttachments.some((a) => a.mimeType?.startsWith("audio/"))
      );
      const userPromptText = singleItem?.content || batch.map((b) => b.content).join(" ");
      const voiceProfile = getPersonaVoiceProfile(persona?.name);

      for (let i = 0; i < incomingReplies.length; i++) {
        let replyItem = incomingReplies[i];
        if (i > 0) {
          setIsTyping(true);
          await new Promise((r) => setTimeout(r, 600));
        }

        // Organically vary between playable AI Voice Note (Lady for AI-1, Guy for AI-2) and Text
        if (
          i === incomingReplies.length - 1 &&
          shouldReplyWithVoiceNote(userPromptText, replyItem.content, userSentAudio)
        ) {
          setIsTyping(false);
          setIsRecordingAudio(true);
          try {
            const ttsRes = await fetch("/api/tts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text: replyItem.content, voice: voiceProfile.voiceId, engine: getSavedVoiceEngine() }),
            });
            if (ttsRes.ok) {
              const blob = await ttsRes.blob();
              if (blob && blob.size > 200) {
                replyItem = {
                  ...replyItem,
                  attachmentType: "audio",
                  attachmentName: voiceProfile.gender,
                  attachmentPreview: URL.createObjectURL(blob),
                };
              }
            }
          } catch {} finally {
            setIsRecordingAudio(false);
          }
        }

        setIsTyping(false);
        setMessages((prev) => [...prev, replyItem]);
        scrollToBottom();
      }

      // Sync memories in background
      setTimeout(() => {
        fetch(`/api/chat?personaId=${persona?.id}`)
          .then((r) => r.json())
          .then((d) => {
            if (d.user_memories) setMemories(d.user_memories);
          })
          .catch(() => {});
      }, 1000);
    } catch (err: any) {
      setToast(err.message || "Error processing message");
    } finally {
      isProcessingQueueRef.current = false;
      setLoading(false);
      setIsTyping(false);
      setResearchStatus(null);

      if (outgoingQueueRef.current.length > 0 && !batchTimerRef.current) {
        processNextInQueue();
      }
    }
  };

  const scheduleQueueFlush = (immediate: boolean) => {
    if (batchTimerRef.current) {
      clearTimeout(batchTimerRef.current);
      batchTimerRef.current = null;
    }
    if (immediate) {
      processNextInQueue();
    } else {
      batchTimerRef.current = setTimeout(() => {
        batchTimerRef.current = null;
        processNextInQueue();
      }, 450);
    }
  };

  const handleDeleteAttachment = async (messageId: string) => {
    try {
      const res = await fetch(`/api/chat/messages?id=${encodeURIComponent(messageId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Could not delete image");
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, attachmentPreview: null, attachmentName: null, attachmentType: null }
            : m
        )
      );
      setToast("Image removed from chat.");
    } catch (err: any) {
      setToast(err.message || "Failed to remove image");
    }
  };

  const handleSendMessage = (
    e?: React.FormEvent,
    attachment?: PendingAttachment | null,
    attachmentsList?: PendingAttachment[]
  ) => {
    if (e) e.preventDefault();
    if (isQuotaExhausted) return;
    const effectiveList =
      attachmentsList && attachmentsList.length > 0
        ? attachmentsList
        : attachment
        ? [attachment]
        : [];
    const primary = effectiveList[0] || null;
    const rawText =
      input.trim() ||
      (effectiveList.length > 1
        ? `Sent ${effectiveList.length} images`
        : primary
        ? `Sent ${primary.name}`
        : "");
    if (!rawText) return;

    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const replySnapshot = replyingTo
      ? { id: replyingTo.id || "", content: replyingTo.content, role: replyingTo.role }
      : null;

    const optimisticPreview =
      effectiveList.length > 1
        ? JSON.stringify(effectiveList.map((a) => a.previewUrl).filter(Boolean))
        : primary?.previewUrl || null;

    const optimisticMessage: MessageItem = {
      id: tempId,
      role: "user",
      content: rawText,
      attachmentType: primary
        ? primary.mimeType.startsWith("image/")
          ? "image"
          : primary.mimeType.startsWith("video/")
          ? "video"
          : primary.mimeType.startsWith("audio/")
          ? "audio"
          : "document"
        : null,
      attachmentName:
        effectiveList.length > 1
          ? effectiveList.map((a) => a.name).join(", ")
          : primary?.name || null,
      attachmentPreview: optimisticPreview,
      timestamp: new Date(),
      replyToId: replyingTo?.id || null,
      replyTo: replySnapshot,
    };

    if (effectiveList.length > 0) {
      pendingAttachmentRef.current = primary;
      pendingAttachmentsRef.current = effectiveList;
    }

    setMessages((prev) => [...prev, optimisticMessage]);
    setInput("");
    setReplyingTo(null);
    lastActivityTimeRef.current = Date.now();
    proactiveSentThisIdleRef.current = false;

    outgoingQueueRef.current.push({
      tempId,
      content: rawText,
      replyToId: replyingTo?.id || null,
      replyTo: replySnapshot,
    });
    scheduleQueueFlush(effectiveList.length > 0);

    // After onboarding + 3 sent messages, prompt user to Add Bestie AI to Home Screen (if not already installed)
    if (!showOnboardingModal && typeof window !== "undefined") {
      try {
        const isStandalone =
          window.matchMedia("(display-mode: standalone)").matches ||
          Boolean((navigator as unknown as { standalone?: boolean }).standalone);
        const alreadyDismissed = localStorage.getItem("bestie_install_dismissed") === "1";
        if (!isStandalone && !alreadyDismissed) {
          const nextCount = Number(localStorage.getItem("bestie_sent_count") || "0") + 1;
          localStorage.setItem("bestie_sent_count", String(nextCount));
          if (nextCount === 3) {
            setTimeout(() => setShowInstallModal(true), 1400);
          }
        }
      } catch {}
    }
  };

  const handleSendSticker = (stickerKey: string) => {
    const stickerText = `[STICKER:${stickerKey}]`;
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const replySnapshot = replyingTo
      ? { id: replyingTo.id || "", content: replyingTo.content, role: replyingTo.role }
      : null;

    const optimisticMessage: MessageItem = {
      id: tempId,
      role: "user",
      content: stickerText,
      timestamp: new Date(),
      replyToId: replyingTo?.id || null,
      replyTo: replySnapshot,
    };

    setMessages((prev) => [...prev, optimisticMessage]);
    setReplyingTo(null);
    lastActivityTimeRef.current = Date.now();
    proactiveSentThisIdleRef.current = false;

    outgoingQueueRef.current.push({
      tempId,
      content: stickerText,
      replyToId: replyingTo?.id || null,
      replyTo: replySnapshot,
    });
    scheduleQueueFlush(false);
  };

  const handleCreateNewConversation = async () => {
    if (creatingConversation) return;
    setCreatingConversation(true);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personaId: persona?.id }),
      });
      const data = await res.json();
      if (res.ok && data.conversation?.id) {
        setActiveConversationId(data.conversation.id);
        if (Array.isArray(data.conversations)) setConversations(data.conversations);
        setMessages([]);
        setStoredHistory([]);
        setHasMoreMessages(false);
        setReplyingTo(null);
        setEditingMessage(null);
        setShowConversationsModal(false);
        try {
          if (persona?.id) {
            localStorage.setItem(`bestie_active_conv_${persona.id}`, data.conversation.id);
          }
          localStorage.setItem("bestie_active_conv_default", data.conversation.id);
        } catch {}
        setToast("Started a fresh conversation!");

        // Always let Bestie AI send the first spontaneous message in the new chat
        const newConvId = data.conversation.id as string;
        welcomeTriggeredConvRef.current = newConvId;
        setIsTyping(true);
        fetch("/api/welcome-opening", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            personaId: persona?.id,
            conversationId: newConvId,
            userTimeZone:
              typeof Intl !== "undefined"
                ? Intl.DateTimeFormat().resolvedOptions().timeZone
                : undefined,
          }),
        })
          .then((r) => r.json())
          .then((resData) => {
            if (resData?.initiated && resData?.message) {
              setMessages((prev) => (prev.length === 0 ? [resData.message] : prev));
              lastActivityTimeRef.current = Date.now();
            }
          })
          .catch(() => {})
          .finally(() => setIsTyping(false));
      }
    } catch {
      setToast("Could not start new conversation");
    } finally {
      setCreatingConversation(false);
    }
  };

  const handleSelectConversation = async (conversationId: string) => {
    setShowConversationsModal(false);
    if (conversationId === activeConversationId) return;
    setInitialLoading(true);
    setReplyingTo(null);
    setEditingMessage(null);
    await loadChatData(persona?.id, conversationId);
  };

  const handleLoadOlderMessages = async () => {
    if (loadingOlder || !hasMoreMessages || messages.length === 0) return;
    const oldest = messages[0];
    if (!oldest?.id) return;

    try {
      setLoadingOlder(true);
      const qs = new URLSearchParams({
        personaId: persona?.id || "",
        cursor: oldest.id,
        limit: "40",
      });
      if (activeConversationId) qs.set("conversationId", activeConversationId);
      const res = await fetch(`/api/chat/messages?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.messages) && data.messages.length > 0) {
        skipNextAutoScrollRef.current = true;
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id).filter(Boolean));
          const uniqueOlder = data.messages.filter(
            (m: MessageItem) => !m.id || !existingIds.has(m.id)
          );
          return uniqueOlder.length > 0 ? [...uniqueOlder, ...prev] : prev;
        });
        setStoredHistory((prev) => {
          const existingIds = new Set(prev.map((m) => m.id).filter(Boolean));
          const uniqueOlder = data.messages.filter(
            (m: MessageItem) => !m.id || !existingIds.has(m.id)
          );
          return uniqueOlder.length > 0 ? [...uniqueOlder, ...prev] : prev;
        });
      }
      setHasMoreMessages(Boolean(data.hasMore));
    } catch (err) {
      console.error("Failed to load older messages:", err);
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleEditMessage = async (messageId: string, newContent: string) => {
    const res = await fetch("/api/chat/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId, newContent, personaId: persona?.id }),
    });
    const data = await res.json();
    if (!res.ok) {
      setToast(data?.error || "Could not edit message");
      return;
    }

    skipNextAutoScrollRef.current = true;
    setMessages((prev) => {
      const next = prev.map((m) =>
        m.id === messageId ? { ...m, content: data.editedMessage.content } : m
      );
      if (data.updatedReply) {
        if (data.isNewReply) {
          const idx = next.findIndex((m) => m.id === messageId);
          if (idx >= 0) {
            next.splice(idx + 1, 0, data.updatedReply);
          } else {
            next.push(data.updatedReply);
          }
        } else {
          return next.map((m) =>
            m.id === data.updatedReply.id ? { ...m, content: data.updatedReply.content } : m
          );
        }
      }
      return next;
    });
  };

  const handleReactMessage = async (messageId: string, emoji: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, userReaction: emoji || null } : m))
    );
    try {
      await fetch("/api/chat/react", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, emoji: emoji || null }),
      });
    } catch {}
  };

  const handleFeedbackReply = async (messageId: string, rating: "UP" | "DOWN") => {
    setFeedbackMap((prev) => ({ ...prev, [messageId]: rating }));
    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaName: persona?.name || "AI-1",
          rating,
          tag: rating === "UP" ? "natural" : "off_vibe",
        }),
      });
      setToast(rating === "UP" ? "Thanks for the feedback!" : "Noted — we'll tune the vibe.");
    } catch {}
  };

  const handleDeleteMemory = async (memoryId: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== memoryId));
    try {
      await fetch(`/api/memories?id=${encodeURIComponent(memoryId)}`, { method: "DELETE" });
    } catch {}
  };

  const handleClearAllMemories = async () => {
    setMemories([]);
    setStyleSummary(null);
    try {
      await fetch("/api/memories?all=true", { method: "DELETE" });
      setToast("All personal memories & style summary cleared.");
    } catch {}
  };

  const activeTheme = CHAT_THEMES[themeId] || CHAT_THEMES.midnight;

  // Restore any scheduled call & open-loop follow-up on mount
  useEffect(() => {
    const existing = loadScheduledCall();
    if (existing) {
      if (existing.triggerAt <= Date.now()) {
        saveScheduledCall(null);
        setIncomingCall(existing);
      } else {
        setScheduledCall(existing);
      }
    }
    const existingLoop = loadOpenLoop();
    if (existingLoop) {
      setPendingOpenLoop(existingLoop);
    }
  }, []);

  useEffect(() => {
    if (!pendingOpenLoop) return;
    const delay = Math.max(0, pendingOpenLoop.triggerAt - Date.now());
    const timer = setTimeout(async () => {
      const loopToFire = pendingOpenLoop;
      saveOpenLoop(null);
      setPendingOpenLoop(null);
      try {
        const res = await fetch("/api/open-loop", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            topic: loopToFire.topic,
            userMessage: loopToFire.userMessage,
            personaId: loopToFire.personaId || persona?.id,
            conversationId: loopToFire.conversationId || activeConversationId,
            sendPush: typeof document !== "undefined" && document.visibilityState !== "visible",
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (data?.initiated && data?.message) {
          const loopMsg = data.message;
          setMessages((prev) =>
            prev.some((m) => m.id === loopMsg.id) ? prev : [...prev, loopMsg]
          );
          lastActivityTimeRef.current = Date.now();
          if (loopMsg?.content && shouldProactiveDropVoiceNote(loopMsg.content)) {
            const vp = getPersonaVoiceProfile(persona?.name);
            fetch("/api/tts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text: loopMsg.content, voice: vp.voiceId, engine: getSavedVoiceEngine() }),
            })
              .then((r) => (r.ok ? r.blob() : null))
              .then((blob) => {
                if (!blob || blob.size < 200) return;
                const audioUrl = URL.createObjectURL(blob);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === loopMsg.id
                      ? {
                          ...m,
                          attachmentType: "audio",
                          attachmentName: vp.gender,
                          attachmentPreview: audioUrl,
                        }
                      : m
                  )
                );
              })
              .catch(() => {});
          }
        }
      } catch {}
    }, delay);
    return () => clearTimeout(timer);
  }, [pendingOpenLoop, persona?.id, activeConversationId]);

  useEffect(() => {
    if (!scheduledCall) return;
    const delay = Math.max(0, scheduledCall.triggerAt - Date.now());
    const timer = setTimeout(() => {
      saveScheduledCall(null);
      setScheduledCall(null);
      if (!showLiveCall) {
        setIncomingCall(scheduledCall);
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [scheduledCall, showLiveCall]);

  // Detect new chat turns where user asks to call / schedule a call & AI agrees
  useEffect(() => {
    if (messages.length < 2) return;
    const last = messages[messages.length - 1];
    const prev = messages[messages.length - 2];
    if (last?.role !== "assistant" || prev?.role !== "user") return;
    const msgKey = String(last.id || `${messages.length}-${last.content.slice(0, 24)}`);
    if (lastCheckedCallMsgRef.current === msgKey) return;
    lastCheckedCallMsgRef.current = msgKey;

    const plan = detectScheduledCallFromTurn(prev.content || "", last.content || "");
    if (plan) {
      saveScheduledCall(plan);
      setScheduledCall(plan);
    }

    const userMsgKey = String(prev.id || `${messages.length - 1}-${prev.content.slice(0, 24)}`);
    if (lastCheckedLoopMsgRef.current !== userMsgKey) {
      lastCheckedLoopMsgRef.current = userMsgKey;
      const userText = prev.content || "";
      const fastLoop = detectOpenLoopFromMessage(userText, {
        personaId: persona?.id,
        conversationId: activeConversationId,
      });
      if (fastLoop) {
        saveOpenLoop(fastLoop);
        setPendingOpenLoop(fastLoop);
      } else if (userText.trim().length >= 12) {
        // Ask Gemini in the background to catch ANY natural activity outside the keyword list
        fetch("/api/open-loop/detect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userMessage: userText,
            personaId: persona?.id,
            conversationId: activeConversationId,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.hasLoop && d?.loop) {
              saveOpenLoop(d.loop);
              setPendingOpenLoop(d.loop);
            }
          })
          .catch(() => {});
      }
    }
  }, [messages, persona?.id, activeConversationId]);

  const logCallEvent = async (
    direction: "incoming" | "outgoing",
    status: "answered" | "declined" | "missed",
    durationSec: number
  ) => {
    const payload = { direction, status, durationSec: Math.max(0, Math.round(durationSec)) };
    const content = `[[CALL_LOG:${JSON.stringify(payload)}]]`;
    const optimisticId = `calllog-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        role: direction === "outgoing" ? "user" : "assistant",
        content,
        timestamp: new Date().toISOString(),
      },
    ]);
    try {
      await fetch("/api/voice-call-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          personaId: persona?.id,
          conversationId: activeConversationId,
        }),
      });
    } catch {}
  };

  const handleDeclineIncomingCall = async (outcome: "declined" | "missed" = "declined") => {
    const reason = incomingCall?.reason || "call";
    setIncomingCall(null);
    await logCallEvent("incoming", outcome, 0);
    try {
      const res = await fetch("/api/voice-decline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaId: persona?.id,
          conversationId: activeConversationId,
          reason: outcome === "missed" ? `${reason} (no answer / timed out)` : reason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (typeof data?.reply === "string" && data.reply.trim()) {
        setMessages((prev) => [
          ...prev,
          {
            id: `decline-${Date.now()}`,
            role: "assistant",
            content: data.reply.trim(),
            timestamp: new Date().toISOString(),
          },
        ]);
      }
    } catch {}
  };

  return (
    <div
      style={viewportHeight ? { height: `${viewportHeight}px` } : undefined}
      className={`h-[100dvh] w-full flex flex-col ${activeTheme.shellBg} font-sans selection:bg-emerald-500 selection:text-white overflow-hidden`}
    >
      {/* Toast Alert */}
      {toast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-50 animate-in fade-in slide-in-from-top-4 duration-300">
          <div
            className={`flex items-center gap-2.5 px-4 py-2.5 rounded-full shadow-2xl backdrop-blur-md text-sm font-medium border ${
              mood === "ANGRY"
                ? "bg-red-950/90 text-red-200 border-red-500/50"
                : "bg-[#1f2c34]/95 text-emerald-200 border-emerald-500/30"
            }`}
          >
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toast}</span>
          </div>
        </div>
      )}

      {/* Main ChatGPT-style Full-Height Container */}
      <div className={`w-full h-full flex flex-col ${activeTheme.shellBg} overflow-hidden`}>
        {/* Sector 4 Component 1: ChatHeader */}
        <ChatHeader
          persona={persona}
          allPersonas={allPersonas}
          onSelectPersona={(p) => {
            setPersona(p);
            loadChatData(p.id);
          }}
          tier={tier}
          streakDays={streakDays}
          mood={mood}
          isTyping={isTyping}
          isRecordingAudio={isRecordingAudio}
          isLocked={isLocked}
          isAdmin={isAdmin}
          hasGeminiKey={hasGeminiKey}
          onReset={handleDevReset}
          resetting={resetting}
          onOpenMemories={() => {
            setShowMemoryModal(true);
            fetch("/api/memories")
              .then((r) => r.json())
              .then((d) => {
                if (Array.isArray(d.memories)) setMemories(d.memories);
                if (typeof d.memoryEnabled === "boolean") setMemoryEnabled(d.memoryEnabled);
                if (d.styleSummary !== undefined) setStyleSummary(d.styleSummary);
              })
              .catch(() => {});
          }}
          onOpenKeyModal={() => setShowKeyModal(true)}
          onNewChat={handleCreateNewConversation}
          onStartCall={() => {
            setLiveCallDirection("outgoing");
            setLiveCallReason(null);
            setShowLiveCall(true);
          }}
          onOpenTutorial={() => setShowTutorialModal(true)}
          onOpenConversations={() => {
            setShowConversationsModal(true);
            if (persona?.id) {
              fetch(`/api/conversations?personaId=${encodeURIComponent(persona.id)}`)
                .then((r) => r.json())
                .then((d) => {
                  if (Array.isArray(d.conversations)) setConversations(d.conversations);
                })
                .catch(() => {});
            }
          }}
          conversationsCount={conversations.length}
          onSimulateRoutine={handleSimulateRoutine}
          onSyncWorldFeed={handleSyncWorldFeed}
          syncingWorld={syncingWorld}
          themeId={themeId}
          onSelectTheme={(id) => {
            setCustomWallpaper(null);
            try { localStorage.removeItem("bestie_custom_wallpaper"); } catch {}
            handleSelectTheme(id);
          }}
          aiAvatar={aiAvatar}
          personaNickname={personaNickname}
          onOpenProfileModal={() => setShowProfileModal(true)}
          hasCustomWallpaper={Boolean(customWallpaper)}
          wallpaperDim={wallpaperDim}
          onChangeWallpaperDim={(dim) => {
            setWallpaperDim(dim);
            try { localStorage.setItem("bestie_wallpaper_dim", String(dim)); } catch {}
          }}
          onUploadWallpaper={(dataUrl) => {
            setCustomWallpaper(dataUrl);
            try { localStorage.setItem("bestie_custom_wallpaper", dataUrl); } catch {}
            setToast("Custom wallpaper applied!");
          }}
          onClearWallpaper={() => {
            setCustomWallpaper(null);
            try { localStorage.removeItem("bestie_custom_wallpaper"); } catch {}
            setToast("Wallpaper reset.");
          }}
          memoriesCount={memories.length}
          pushEnabled={pushEnabled}
          onTogglePush={async () => {
            if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
              setToast(
                isIosDevice
                  ? "Add Bestie AI to your Home Screen first to enable iPhone alerts!"
                  : "Push notifications aren't supported in this browser."
              );
              return;
            }
            try {
              const reg = await navigator.serviceWorker.ready;
              if (pushEnabled) {
                const sub = await reg.pushManager.getSubscription();
                if (sub) {
                  await fetch("/api/push/subscribe", {
                    method: "DELETE",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ endpoint: sub.endpoint }),
                  });
                  await sub.unsubscribe();
                }
                setPushEnabled(false);
                setToast("Check-in notifications turned off.");
                return;
              }

              const keyRes = await fetch("/api/push/subscribe");
              const keyJson = await keyRes.json();
              if (!keyJson?.configured || !keyJson?.publicKey) {
                setToast("Push notifications are almost ready — add VAPID keys in Vercel.");
                return;
              }
              const perm = await Notification.requestPermission();
              if (perm !== "granted") {
                setToast("Please allow notifications in your browser settings.");
                return;
              }
              const sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey) as unknown as BufferSource,
              });
              const saveRes = await fetch("/api/push/subscribe", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(sub.toJSON()),
              });
              if (saveRes.ok) {
                setPushEnabled(true);
                setToast("Check-in alerts enabled! Bestie will ping you if you go quiet ✨");
              }
            } catch {
              setToast("Could not enable notifications on this device.");
            }
          }}
        />

        {/* Sector 4 Component 2: MessageList */}
        <MessageList
          messages={messages}
          personaName={personaNickname || persona?.name || "Bestie AI"}
          isAngry={mood === "ANGRY"}
          isTyping={isTyping}
          isRecordingAudio={isRecordingAudio}
          researchStatus={researchStatus}
          initialLoading={initialLoading}
          highlightedMessageId={highlightedMessageId}
          onStartReply={handleStartReply}
          onScrollToQuotedMessage={scrollToQuotedMessage}
          onLoadHistory={() => setMessages(storedHistory)}
          hasStoredHistory={storedHistory.length > 0}
          hasMoreMessages={hasMoreMessages}
          loadingOlder={loadingOlder}
          onLoadOlderMessages={handleLoadOlderMessages}
          onStartEdit={(msg) => {
            setReplyingTo(null);
            setEditingMessage(msg);
            setInput(msg.content.replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "").trim());
            setTimeout(() => {
              if (inputRef.current) {
                inputRef.current.focus();
                inputRef.current.style.height = "auto";
                inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 144)}px`;
              }
            }, 40);
          }}
          onDeleteAttachment={handleDeleteAttachment}
          onReactMessage={handleReactMessage}
          onFeedbackReply={handleFeedbackReply}
          feedbackMap={feedbackMap}
          themeId={themeId}
          aiAvatar={aiAvatar}
          customWallpaper={customWallpaper}
          wallpaperDim={wallpaperDim}
          userDisplayName={userNickname || "You"}
          messagesEndRef={messagesEndRef}
        />

        {/* Sector 4 Component 3: LockoutBanner */}
        <LockoutBanner
          isLocked={isLocked}
          countdown={countdown}
          triggeredReason={triggeredReason}
          onQuickApologize={(text) => {
            setInput(text);
            inputRef.current?.focus();
          }}
          onDevReset={handleDevReset}
        />

        {/* Free-Tier Quota Banner */}
        {isQuotaExhausted && (
          <QuotaBanner renewAt={quotaRenewAt} countdown={quotaCountdown} />
        )}

        {/* Sector 4 Component 4: ChatInput */}
        <ChatInput
          input={input}
          setInput={setInput}
          isLocked={isLocked}
          isQuotaExhausted={isQuotaExhausted}
          loading={loading}
          replyingTo={replyingTo}
          onCancelReply={() => setReplyingTo(null)}
          editingMessage={editingMessage}
          onCancelEdit={() => {
            setEditingMessage(null);
            setInput("");
          }}
          onSubmitEdit={async (messageId, newContent) => {
            setEditingMessage(null);
            setInput("");
            setLoading(true);
            setIsTyping(true);
            try {
              await handleEditMessage(messageId, newContent);
            } finally {
              setIsTyping(false);
              setLoading(false);
            }
          }}
          onSendMessage={handleSendMessage}
          onSendSticker={handleSendSticker}
          themeId={themeId}
          inputRef={inputRef}
        />
      </div>

      {/* Memory Drawer Modal */}
      {showMemoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#111b21] border border-[#2a3942] rounded-2xl p-5 shadow-2xl flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between pb-3 border-b border-[#222e35]">
              <div className="flex items-center gap-2">
                <Brain className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-bold text-[#e9edef]">Learned Memories</h3>
              </div>
              <button
                onClick={() => setShowMemoryModal(false)}
                className="p-1 rounded-full text-[#8696a0] hover:text-white hover:bg-[#202c33]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 my-3">
              <p className="text-xs text-[#8696a0]">
                Facts &amp; preferences remembered by {persona?.name || "AI-1"} (private to your account).
              </p>
              <button
                type="button"
                onClick={async () => {
                  const next = !memoryEnabled;
                  setMemoryEnabled(next);
                  try {
                    const res = await fetch("/api/memories", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ memoryEnabled: next }),
                    });
                    if (res.ok) {
                      setToast(next ? "Memory saving enabled." : "Memory saving paused.");
                    }
                  } catch {}
                }}
                className={`px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 transition-colors ${
                  memoryEnabled
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-zinc-800 text-zinc-400 border-white/15"
                }`}
                title="Toggle whether BestieAI saves new memories"
              >
                {memoryEnabled ? "Memory: ON" : "Memory: PAUSED"}
              </button>
            </div>

            {/* Per-User Texting Style Summary */}
            <div className="mb-3 p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/25">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 mb-1">
                Your Texting Style
              </div>
              <p className="text-xs text-zinc-200">
                {styleSummary || "Still learning your texting vibe—keep chatting!"}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {memories.length === 0 ? (
                <div className="text-center py-8 text-sm text-[#8696a0]">
                  No memories stored yet. BestieAI only remembers what you choose to share.
                </div>
              ) : (
                memories.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-[#202c33] border border-[#2a3942] flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#111b21] text-emerald-400 border border-emerald-500/20">
                          {m.category}
                        </span>
                        {m.certainty && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/5 text-zinc-300 border border-white/10">
                            {m.certainty === "ASPIRATION"
                              ? "Aspiration"
                              : m.certainty === "OBSERVATION"
                              ? "Observation"
                              : "Confirmed"}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMemoryId(m.id);
                            setEditingMemoryDraft(m.fact);
                          }}
                          title="Edit or correct this memory"
                          className="p-1 rounded-lg text-zinc-400 hover:text-emerald-300 hover:bg-emerald-950/40 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteMemory(m.id)}
                          title="Delete this memory"
                          className="p-1 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-red-950/40 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {editingMemoryId === m.id ? (
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <input
                          type="text"
                          value={editingMemoryDraft}
                          onChange={(e) => setEditingMemoryDraft(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#111b21] border border-emerald-500/40 text-xs text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const clean = editingMemoryDraft.trim();
                            if (clean.length < 3) return;
                            try {
                              const res = await fetch("/api/memories", {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ id: m.id, fact: clean }),
                              });
                              const json = await res.json();
                              if (res.ok && json.memory) {
                                setMemories((prev) =>
                                  prev.map((item) => (item.id === m.id ? json.memory : item))
                                );
                                setEditingMemoryId(null);
                                setToast("Memory corrected.");
                              } else {
                                setToast(json?.error || "Could not update memory");
                              }
                            } catch {
                              setToast("Could not update memory");
                            }
                          }}
                          className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                          title="Save correction"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingMemoryId(null)}
                          className="p-1.5 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-zinc-200"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-xs text-[#e9edef] mt-0.5">{m.fact}</p>
                        {m.previousFact && (
                          <p className="text-[10px] text-[#8696a0] italic">
                            Updated from: {m.previousFact}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-[#222e35] flex items-center justify-between">
              {(memories.length > 0 || styleSummary) ? (
                <button
                  type="button"
                  onClick={handleClearAllMemories}
                  className="px-3 py-1.5 rounded-xl bg-red-950/50 hover:bg-red-900/60 border border-red-500/30 text-xs font-semibold text-red-300"
                >
                  Clear All Memory
                </button>
              ) : (
                <span />
              )}
              <button
                onClick={() => setShowMemoryModal(false)}
                className="px-4 py-1.5 rounded-xl bg-[#202c33] hover:bg-[#2a3942] text-xs font-semibold text-[#e9edef]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gemini API Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#111b21] border border-[#2a3942] rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#222e35]">
              <div className="flex items-center gap-2">
                <Key className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-bold text-[#e9edef]">Google Gemini API Key</h3>
              </div>
              <button
                onClick={() => setShowKeyModal(false)}
                className="p-1 rounded-full text-[#8696a0] hover:text-white hover:bg-[#202c33]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#8696a0] my-3 leading-relaxed">
              Enter your Google AI Studio API key to power live reasoning, sentiment evaluation, and
              authentic banter.
            </p>

            <form onSubmit={handleSaveApiKey} className="space-y-4">
              <input
                type="password"
                placeholder="AIzaSy..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#202c33] border border-[#2a3942] text-[#e9edef] placeholder-[#8696a0] text-sm outline-none focus:border-emerald-500"
              />

              <div className="flex items-center justify-between text-xs">
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 hover:underline flex items-center gap-1"
                >
                  <span>Get free key from Google AI Studio</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowKeyModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-[#8696a0] hover:text-[#e9edef]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!apiKeyInput.trim() || savingKey}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-[#00a884] hover:bg-[#008f6f] text-white disabled:opacity-50"
                >
                  {savingKey ? "Saving..." : "Connect Key"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* My Profile & AI Avatar Modal */}
      {showProfileModal && (
        <div
          style={{ height: viewportHeight ? `${viewportHeight}px` : "100dvh" }}
          className="fixed top-0 left-0 right-0 z-50 flex items-start sm:items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
        >
          <div className="w-full max-w-md my-auto bg-[#111b21] border border-[#2a3942] rounded-2xl p-5 shadow-2xl space-y-4 max-h-full overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#222e35]">
              <h3 className="text-base font-bold text-[#e9edef]">Profile &amp; Bestie Customization</h3>
              <button
                onClick={() => setShowProfileModal(false)}
                className="p-1 rounded-full text-[#8696a0] hover:text-white hover:bg-[#202c33]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* User Profile Picture */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-300 block">Your Profile Picture</label>
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-full bg-[#202c33] border border-white/15 overflow-hidden flex items-center justify-center text-lg shrink-0">
                  {userAvatarUrl ? (
                    <img src={userAvatarUrl} alt="Profile" className="w-full h-full object-cover" />
                  ) : (
                    <span>👤</span>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="inline-block cursor-pointer px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white">
                    Upload Photo
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        try {
                          const dataUrl = await resizeAvatarDataUrl(file);
                          const res = await fetch("/api/profile", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "update_avatar",
                              avatarUrl: dataUrl,
                              personaId: persona?.id,
                            }),
                          });
                          const json = await res.json();
                          if (res.ok) {
                            setHasPreviousAvatar(Boolean(json.hasPreviousAvatar));
                            setUserAvatarUrl(json.avatarUrl || dataUrl);
                            if (json.aiCommentMessage) {
                              setMessages((prev) =>
                                prev.some((m) => m.id === json.aiCommentMessage.id)
                                  ? prev
                                  : [...prev, json.aiCommentMessage]
                              );
                              scrollToBottom();
                              setToast("Profile updated — Bestie reacted in chat!");
                            } else {
                              setToast("Profile picture updated!");
                            }
                          } else {
                            setToast(json?.error || "Could not update profile picture");
                          }
                        } catch {
                          setToast("Failed to process image");
                        }
                      }}
                    />
                  </label>
                  <p className="text-[11px] text-zinc-400">
                    {hasPreviousAvatar
                      ? "Upload a new pic — Bestie will check it out and compare automatically."
                      : "Upload a pic — Bestie will react to it in chat automatically."}
                  </p>
                </div>
              </div>
            </div>

            {/* AI Avatar Selection */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-300 block">Choose AI Avatar</label>
              <div className="grid grid-cols-4 gap-2">
                {(Object.keys(AI_AVATARS) as AiAvatarId[]).map((id) => {
                  const av = AI_AVATARS[id];
                  const active = aiAvatar === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setAiAvatar(id)}
                      className={`p-2 rounded-xl border flex flex-col items-center gap-1 transition-all ${
                        active
                          ? "bg-emerald-500/20 border-emerald-400 scale-105"
                          : "bg-black/30 border-white/10 hover:border-white/25"
                      }`}
                    >
                      <span className="text-xl">{av.emoji}</span>
                      <span className="text-[10px] text-zinc-300">{av.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom AI Name & User Nickname */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Name Your AI</label>
                <input
                  type="text"
                  value={personaNickname}
                  onChange={(e) => setPersonaNickname(e.target.value)}
                  onFocus={scrollModalInputIntoView}
                  placeholder={persona?.name || "e.g. Zee"}
                  className="w-full px-3 py-2 rounded-xl bg-[#202c33] border border-[#2a3942] text-base sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">What AI Calls You</label>
                <input
                  type="text"
                  value={userNickname}
                  onChange={(e) => setUserNickname(e.target.value)}
                  onFocus={scrollModalInputIntoView}
                  placeholder="e.g. English"
                  className="w-full px-3 py-2 rounded-xl bg-[#202c33] border border-[#2a3942] text-base sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#222e35]">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="px-4 py-1.5 rounded-xl text-xs text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingProfile}
                onClick={async () => {
                  setSavingProfile(true);
                  try {
                    const res = await fetch("/api/profile", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "update_ai_settings",
                        personaId: persona?.id,
                        personaNickname,
                        userNickname,
                        aiAvatar,
                      }),
                    });
                    if (res.ok) {
                      setShowProfileModal(false);
                      setToast("Saved profile & AI customization!");
                    }
                  } finally {
                    setSavingProfile(false);
                  }
                }}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {savingProfile ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Choose Your Bestie Onboarding Modal (Applies to new & existing users without clearing memory!) */}
      {showOnboardingModal && (
        <div
          style={{ height: viewportHeight ? `${viewportHeight}px` : "100dvh" }}
          className="fixed top-0 left-0 right-0 z-50 flex items-start sm:items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg my-auto bg-[#111b21] border border-emerald-500/30 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 max-h-full overflow-y-auto">
            <div className="text-center space-y-1">
              <div className="text-2xl">✨</div>
              <h2 className="text-lg font-bold text-white">Choose Your Bestie &amp; Set Up Profile</h2>
              <p className="text-xs text-zinc-400">
                Pick who you want to start vibing with—your existing memories &amp; chat history stay 100% intact.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setOnboardingPersonaId("AI-1")}
                className={`p-3.5 rounded-2xl border text-left space-y-1 transition-all ${
                  onboardingPersonaId === "AI-1"
                    ? "bg-emerald-500/15 border-emerald-400 ring-1 ring-emerald-400"
                    : "bg-black/30 border-white/10 hover:border-white/25"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-white">AI-1 • Female</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                    Warm Bestie
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  Lady voice • Warm, expressive, emotionally attuned, supportive, loves deep gist and playful banter.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setOnboardingPersonaId("AI-2")}
                className={`p-3.5 rounded-2xl border text-left space-y-1 transition-all ${
                  onboardingPersonaId === "AI-2"
                    ? "bg-purple-500/15 border-purple-400 ring-1 ring-purple-400"
                    : "bg-black/30 border-white/10 hover:border-white/25"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-white">AI-2 • Male</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300">
                    Savage &amp; Witty
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  Guy voice • Sarcastic, thick-skinned, dry humor, loves dark banter &amp; roasts, hates lies.
                </p>
              </button>
            </div>

            {/* Profile Picture Upload right at onboarding */}
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-black/25 border border-white/10">
              <div className="w-12 h-12 rounded-full bg-[#202c33] border border-white/15 overflow-hidden flex items-center justify-center text-lg shrink-0">
                {onboardingAvatarUrl ? (
                  <img src={onboardingAvatarUrl} alt="Your avatar" className="w-full h-full object-cover" />
                ) : (
                  <span>👤</span>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-zinc-200">Your Profile Picture (optional)</p>
                <p className="text-[11px] text-zinc-400">Bestie will check it out as soon as you start</p>
              </div>
              <label className="cursor-pointer px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shrink-0">
                {onboardingAvatarUrl ? "Change" : "Upload"}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    try {
                      const dataUrl = await resizeAvatarDataUrl(file);
                      setOnboardingAvatarUrl(dataUrl);
                    } catch {
                      setToast("Failed to load photo");
                    }
                  }}
                />
              </label>
            </div>

            {/* Choose AI Avatar right at onboarding */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">Pick AI Avatar</label>
              <div className="grid grid-cols-4 gap-2">
                {(Object.keys(AI_AVATARS) as AiAvatarId[]).map((id) => {
                  const av = AI_AVATARS[id];
                  const active = onboardingAiAvatar === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setOnboardingAiAvatar(id)}
                      className={`p-2 rounded-xl border flex flex-col items-center gap-0.5 transition-all ${
                        active
                          ? "bg-emerald-500/20 border-emerald-400 scale-105"
                          : "bg-black/30 border-white/10 hover:border-white/25"
                      }`}
                    >
                      <span className="text-lg">{av.emoji}</span>
                      <span className="text-[10px] text-zinc-300">{av.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">
                  Give your AI a name (optional)
                </label>
                <input
                  type="text"
                  value={onboardingAiName}
                  onChange={(e) => setOnboardingAiName(e.target.value)}
                  onFocus={scrollModalInputIntoView}
                  placeholder="e.g. Zee, Nova, Kola..."
                  className="w-full px-3 py-2 rounded-xl bg-[#202c33] border border-[#2a3942] text-base sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-300">
                  What should I call you?
                </label>
                <input
                  type="text"
                  value={onboardingUserName}
                  onChange={(e) => setOnboardingUserName(e.target.value)}
                  onFocus={scrollModalInputIntoView}
                  placeholder="Your nickname"
                  className="w-full px-3 py-2 rounded-xl bg-[#202c33] border border-[#2a3942] text-base sm:text-sm text-white placeholder:text-zinc-500 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={savingProfile}
              onClick={async () => {
                setSavingProfile(true);
                try {
                  const res = await fetch("/api/profile", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "onboard_persona",
                      personaId: onboardingPersonaId,
                      personaNickname: onboardingAiName,
                      userNickname: onboardingUserName,
                      avatarUrl: onboardingAvatarUrl || undefined,
                      aiAvatar: onboardingAiAvatar,
                    }),
                  });
                  const json = await res.json();
                  if (res.ok) {
                    setShowOnboardingModal(false);
                    setPersonaNickname(json.personaNickname || "");
                    setUserNickname(json.userNickname || "");
                    if (json.avatarUrl) setUserAvatarUrl(json.avatarUrl);
                    if (json.aiAvatar && AI_AVATARS[json.aiAvatar as AiAvatarId]) {
                      setAiAvatar(json.aiAvatar as AiAvatarId);
                    }
                    await loadChatData(json.personaId);
                    if (json.aiCommentMessage) {
                      setMessages((prev) =>
                        prev.some((m) => m.id === json.aiCommentMessage.id)
                          ? prev
                          : [...prev, json.aiCommentMessage]
                      );
                      scrollToBottom();
                    }
                  }
                } finally {
                  setSavingProfile(false);
                }
              }}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-sm font-bold text-white shadow-lg disabled:opacity-50"
            >
              {savingProfile ? "Starting..." : `Start Chatting with ${onboardingAiName.trim() || onboardingPersonaId}`}
            </button>
          </div>
        </div>
      )}
      {/* Conversations History & Switcher Modal */}
      {showConversationsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#111b21] border border-[#2a3942] rounded-2xl p-5 shadow-2xl flex flex-col max-h-[82vh]">
            <div className="flex items-center justify-between pb-3 border-b border-[#222e35]">
              <div>
                <h3 className="text-base font-bold text-[#e9edef]">Conversations</h3>
                <p className="text-[11px] text-[#8696a0]">
                  Switch between your saved chats with {personaNickname || persona?.name || "Bestie AI"}
                </p>
              </div>
              <button
                onClick={() => setShowConversationsModal(false)}
                className="p-1 rounded-full text-[#8696a0] hover:text-white hover:bg-[#202c33]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-3">
              <button
                type="button"
                disabled={creatingConversation}
                onClick={handleCreateNewConversation}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition-colors disabled:opacity-50"
              >
                {creatingConversation ? "Creating..." : "+ Start New Conversation"}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {conversations.length === 0 ? (
                <p className="text-xs text-center text-[#8696a0] py-6">No saved conversations yet.</p>
              ) : (
                conversations.map((conv) => {
                  const isActive = conv.id === activeConversationId;
                  const count = conv._count?.messages ?? 0;
                  const lastDate = conv.lastMessageAt
                    ? new Date(conv.lastMessageAt).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "";
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => handleSelectConversation(conv.id)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all ${
                        isActive
                          ? "bg-emerald-500/15 border-emerald-500/50 text-white"
                          : "bg-[#202c33]/70 border-white/10 text-zinc-200 hover:bg-[#202c33]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{conv.title || "New Chat"}</span>
                        {isActive && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between mt-1 text-[10px] text-[#8696a0]">
                        <span>{count} {count === 1 ? "message" : "messages"}</span>
                        <span>{lastDate}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3-Message Add to Home Screen Prompt */}
      {showInstallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-[#111b21] border border-emerald-500/35 rounded-3xl p-5 shadow-2xl space-y-4 text-center">
            <img
              src="/icons/icon-192.png"
              alt="Bestie AI App Icon"
              className="w-16 h-16 rounded-2xl mx-auto shadow-lg border border-white/15"
            />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">Add Bestie AI to your Home Screen</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Open Bestie AI full-screen like WhatsApp and get real check-in notifications when you go quiet.
              </p>
            </div>

            {isIosDevice ? (
              <div className="text-left text-xs text-zinc-200 bg-black/30 border border-white/10 rounded-2xl p-3.5 space-y-2">
                <p>1. Tap the <strong className="text-emerald-300">Share</strong> button at the bottom of Safari/Chrome.</p>
                <p>2. Scroll down and tap <strong className="text-emerald-300">Add to Home Screen</strong>.</p>
              </div>
            ) : canAutoInstall && deferredInstallPromptRef.current ? (
              <button
                type="button"
                onClick={async () => {
                  const promptEvt = deferredInstallPromptRef.current;
                  deferredInstallPromptRef.current = null;
                  setCanAutoInstall(false);
                  setShowInstallModal(false);
                  try {
                    localStorage.setItem("bestie_install_dismissed", "1");
                    await promptEvt.prompt();
                    await promptEvt.userChoice;
                  } catch {}
                }}
                className="w-full py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-sm font-bold text-white shadow-lg"
              >
                Install Bestie AI App
              </button>
            ) : (
              <div className="text-left text-xs text-zinc-200 bg-black/30 border border-white/10 rounded-2xl p-3.5">
                Open your browser menu (<strong className="text-emerald-300">⋮</strong>) and tap{" "}
                <strong className="text-emerald-300">Add to Home Screen</strong> or{" "}
                <strong className="text-emerald-300">Install App</strong>.
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setShowInstallModal(false);
                try {
                  localStorage.setItem("bestie_install_dismissed", "1");
                } catch {}
              }}
              className="w-full py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white"
            >
              Maybe later
            </button>
          </div>
        </div>
      )}
      <PermissionsSetupModal
        open={showPermissionsModal && !showOnboardingModal && !showTutorialModal}
        isIosBrowserOnly={
          isIosDevice &&
          typeof window !== "undefined" &&
          !(window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone)
        }
        onClose={() => setShowPermissionsModal(false)}
        onPushSubscribed={() => setPushEnabled(true)}
        urlBase64ToUint8Array={urlBase64ToUint8Array}
      />

      <OnboardingTourModal
        open={showTutorialModal}
        personaName={personaNickname || persona?.name || "Bestie AI"}
        onClose={() => {
          setShowTutorialModal(false);
          try {
            if (!localStorage.getItem(PERMISSIONS_STORAGE_KEY)) {
              setShowPermissionsModal(true);
            }
          } catch {}
        }}
        onComplete={() => {
          setShowTutorialModal(false);
          void handleCreateNewConversation();
          try {
            if (!localStorage.getItem(PERMISSIONS_STORAGE_KEY)) {
              setShowPermissionsModal(true);
            }
          } catch {}
        }}
      />

      <IncomingCallModal
        open={Boolean(incomingCall)}
        personaName={persona?.name || "AI-1"}
        aiAvatar={aiAvatar}
        reason={incomingCall?.reason}
        onAccept={() => {
          const reason = incomingCall?.reason || "Scheduled call";
          setIncomingCall(null);
          setLiveCallDirection("incoming");
          setLiveCallReason(reason);
          setShowLiveCall(true);
        }}
        onDecline={handleDeclineIncomingCall}
      />

      <LiveCallModal
        open={showLiveCall}
        onClose={() => {
          setShowLiveCall(false);
          setLiveCallReason(null);
        }}
        personaId={persona?.id}
        personaName={persona?.name || "AI-1"}
        aiAvatar={aiAvatar}
        conversationId={activeConversationId}
        userName={userNickname}
        initialReason={liveCallReason}
        callDirection={liveCallDirection}
        onCallEnded={({ direction, durationSec }) => {
          void logCallEvent(direction, "answered", durationSec);
        }}
        onTurnCompleted={(userText, aiReply) => {
          const nowIso = new Date().toISOString();
          setMessages((prev) => [
            ...prev,
            {
              id: `voice-u-${Date.now()}`,
              role: "user",
              content: userText,
              timestamp: nowIso,
            },
            {
              id: `voice-a-${Date.now() + 1}`,
              role: "assistant",
              content: aiReply,
              timestamp: nowIso,
            },
          ]);
        }}
      />
    </div>
  );
}
