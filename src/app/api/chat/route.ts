import { NextRequest, NextResponse, after } from "next/server";
import {
  processUserTurn,
  processProactiveCheck,
  prepareStreamingTurn,
  finalizeStreamingMessages,
  persistStreamingTurnAfterReply,
} from "@/lib/brain";
import {
  getOrCreateDefaultUser,
  getAllPersonas,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  getUserMemories,
  warmPersonaCache,
  getOrCreateActiveConversation,
  getConversationMessages,
  getTotalConversationMessagesCount,
  listUserConversations,
} from "@/lib/db/queries";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { hasGeminiApiKey } from "@/lib/gemini";
import { Mood } from "@prisma/client";

/**
 * Sector 3 — API Gateways: Chat Gateway
 * Scoped strictly to the authenticated Supabase user.
 */
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser({ skipInit: true });
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { action, message, messages, replyToId, personaId, conversationId, stream, voiceCall, userTimeZone, attachment, attachments } = body;
    const userId = authUser.id;

    // Handle intelligent conversation initiation during 30s inactivity
    if (action === "initiate") {
      const initiationResult = await processProactiveCheck({ userId, personaId });
      return NextResponse.json(
        {
          ...initiationResult,
          has_gemini_key: hasGeminiApiKey(),
        },
        { status: 200 }
      );
    }

    const hasSingle = typeof message === "string" && message.trim().length > 0;
    const hasMulti = Array.isArray(messages) && messages.length > 0;

    if (!hasSingle && !hasMulti) {
      return NextResponse.json(
        { error: "A valid 'message' or 'messages' array is required." },
        { status: 400 }
      );
    }

    const hasAttachments = Boolean(attachment) || (Array.isArray(attachments) && attachments.length > 0);

    // Fast streaming path for single text messages (when no attachment is sent).
    // Opens the SSE response immediately BEFORE live research runs so ordinary chats stream fast
    // and research-dependent turns emit immediate persona-voiced status feedback.
    if (stream === true && hasSingle && !hasMulti && !hasAttachments) {
      const trimmedMsg = message.trim();
      const metaUsername =
        (typeof authUser.user_metadata?.username === "string" && authUser.user_metadata.username) ||
        (typeof authUser.user_metadata?.nickname === "string" && authUser.user_metadata.nickname) ||
        null;

      const encoder = new TextEncoder();
      let fullText = "";

      const readable = new ReadableStream({
        async start(controller) {
          let firstTokenMs = 0;
          try {
            const prepared = await prepareStreamingTurn({
              userId,
              email: authUser.email,
              username: metaUsername,
              personaId,
              conversationId: typeof conversationId === "string" ? conversationId : null,
              message: trimmedMsg,
              replyToId: replyToId || null,
              voiceCall: Boolean(voiceCall),
              userTimeZone: typeof userTimeZone === "string" ? userTimeZone : null,
              onResearchStart: (statusText) => {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ type: "research_status", text: statusText })}\n\n`
                  )
                );
              },
            });

            for await (const chunk of prepared.tokenStream) {
              if (!firstTokenMs) {
                firstTokenMs = Math.round(performance.now() - prepared.tStart);
              }
              fullText += chunk;
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ type: "chunk", text: chunk })}\n\n`)
              );
            }

            const totalStreamMs = Math.round(performance.now() - prepared.tStart);
            // Guarantee BOTH user and assistant messages are persisted in Postgres BEFORE closing SSE
            const finalized = await finalizeStreamingMessages({
              prepared,
              fullReplyText: fullText,
            });

            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  type: "done",
                  conversationId: prepared.conversation.id,
                  reply: finalized.cleanReply,
                  savedUserMessageId: finalized.savedUserMessageId,
                  savedAssistantMessageId: finalized.savedAssistantMessageId,
                  aiReactionEmoji: finalized.aiReactionEmoji,
                  has_gemini_key: hasGeminiApiKey(),
                  is_locked: prepared.stateResult.isLocked,
                  relationship: {
                    id: prepared.relationship.id,
                    userId: prepared.user.id,
                    personaId: prepared.persona.id,
                    friendship_score: prepared.stateResult.nextFriendshipScore,
                    tier: prepared.stateResult.nextTier,
                    current_mood: prepared.stateResult.nextMood,
                    cooldown_until: prepared.stateResult.nextCooldownUntil,
                    offense_tier: prepared.stateResult.nextOffenseTier,
                  },
                  timings: {
                    dbReadsMs: prepared.dbReadsMs,
                    firstTokenMs,
                    totalStreamMs,
                  },
                  webResearch: {
                    needed: prepared.webResearch.needed,
                    status: prepared.webResearch.status,
                    sourceCount: prepared.webResearch.sources.length,
                  },
                })}\n\n`
              )
            );
            controller.close();

            // Run secondary scoring, memory sync & rolling conversation summary AFTER reply is sent
            after(async () => {
              await persistStreamingTurnAfterReply({
                prepared,
                userMessageText: trimmedMsg,
                replyToId: replyToId || null,
                fullReplyText: fullText,
                messagesAlreadySaved: true,
              });
            });
          } catch (err: any) {
            if (err?.name === "QuotaExhaustedError") {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "quota_exhausted",
                    renew_at: err.renewAt,
                  })}\n\n`
                )
              );
            } else {
              console.error("Error in /api/chat SSE stream:", err);
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ type: "error", error: err?.message || "Stream error" })}\n\n`
                )
              );
            }
            controller.close();
          }
        },
      });

      return new Response(readable, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const result = await processUserTurn({
      userId,
      personaId,
      conversationId: typeof conversationId === "string" ? conversationId : null,
      message: hasSingle ? message.trim() : undefined,
      messages: hasMulti ? messages : undefined,
      replyToId: replyToId || null,
      userTimeZone: typeof userTimeZone === "string" ? userTimeZone : null,
      attachment: attachment || null,
      attachments: Array.isArray(attachments) ? attachments : null,
    });

    return NextResponse.json(
      {
        ...result,
        has_gemini_key: hasGeminiApiKey(),
      },
      { status: 200 }
    );
  } catch (error: any) {
    if (error?.name === "QuotaExhaustedError") {
      return NextResponse.json(
        {
          error: "Free-tier quota finished.",
          quota_exhausted: true,
          renew_at: error.renewAt,
        },
        { status: 429 }
      );
    }
    console.error("Error in /api/chat POST:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = req.nextUrl.searchParams;
    const personaQuery = searchParams.get("personaId") || searchParams.get("persona") || undefined;
    const requestedConversationId = searchParams.get("conversationId") || null;

    const user = await getOrCreateDefaultUser(authUser.id, authUser.email);
    const [allPersonas, persona, userMemories] = await Promise.all([
      getAllPersonas(),
      getPersonaByIdOrName(personaQuery),
      getUserMemories(user.id, 20),
    ]);
    // Pre-warm persona cache on initial page load so message #1 has zero cold cache penalty
    warmPersonaCache(persona.id).catch(() => {});
    const relationship = await getRelationshipWithDetails(user.id, persona.id);

    const activeConversation = await getOrCreateActiveConversation({
      userId: user.id,
      personaId: persona.id,
      relationshipStateId: relationship.id,
      conversationId: requestedConversationId,
    });

    const [convMessages, totalMessages, conversations] = await Promise.all([
      getConversationMessages(activeConversation.id, user.id, 50),
      getTotalConversationMessagesCount(activeConversation.id, user.id),
      listUserConversations(user.id, persona.id),
    ]);

    relationship.messages = convMessages;

    const isLocked = Boolean(
      relationship &&
        relationship.current_mood === Mood.ANGRY &&
        relationship.cooldown_until &&
        new Date(relationship.cooldown_until) > new Date()
    );

    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const isAdmin = Boolean(adminEmail && authUser.email?.toLowerCase() === adminEmail);

    // Detect if the previous chat ended with goodnight/bye and enough time has passed to greet first
    const msgs = convMessages;
    const hasMoreMessages = totalMessages > msgs.length;
    const lastMsg = msgs[msgs.length - 1];
    const lastUserMsg = [...msgs].reverse().find((m) => m.role === "user");
    const endedWithGoodnight = Boolean(
      lastUserMsg &&
        /\b(good\s?night|gn|nighty|sleep well|talk tomorrow|ttyl|catch you tomorrow|bye)\b/i.test(
          lastUserMsg.content
        )
    );
    const msSinceLast = lastMsg ? Date.now() - new Date(lastMsg.timestamp).getTime() : 0;
    const shouldReturnGreeting =
      endedWithGoodnight &&
      msSinceLast >= 60 * 1000 &&
      !isLocked;

    return NextResponse.json({
      status: "ready",
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        avatarUrl: user.avatarUrl || null,
        hasPreviousAvatar: Boolean(user.previousAvatarUrl),
        onboardedPersonaChoice: user.onboardedPersonaChoice,
      },
      persona: { id: persona.id, name: persona.name, temperament: persona.temperament },
      all_personas: allPersonas,
      conversation: {
        id: activeConversation.id,
        title: activeConversation.title,
        lastMessageAt: activeConversation.lastMessageAt,
        createdAt: activeConversation.createdAt,
      },
      conversations,
      relationship,
      user_memories: userMemories,
      user_style_summary: user.styleSummary || null,
      has_more_messages: hasMoreMessages,
      total_messages: totalMessages,
      should_return_greeting: shouldReturnGreeting,
      is_locked: isLocked,
      is_admin: isAdmin,
      has_gemini_key: hasGeminiApiKey(),
    });
  } catch (error: any) {
    console.error("Error in /api/chat GET:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}
