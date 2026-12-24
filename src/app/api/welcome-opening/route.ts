import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext, getRecentMessages, saveMessage } from "@/lib/db/queries";
import { BESTIE_SYSTEM_PROMPT } from "@/lib/brain/bestiePrompt";
import { CANDIDATE_MODELS, getGenAIClients } from "@/lib/brain/sentiment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIBE_ANGLES = [
  "playful and teasing like a close friend who just noticed they came online",
  "super chill and laid-back, dropping a casual one-liner check-in",
  "curious and energetic, asking what they're really up to right now",
  "warm and slightly dramatic, acting like you've been waiting to gist",
  "relaxed bestie energy, matching the time of day naturally without sounding formal",
];

/**
 * Generates and persists a fresh, non-rigid opening text from Bestie AI
 * whenever a user lands in a new/empty chat (after login, after the tutorial, or New Chat).
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser({ skipInit: true });
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId : null;
    const userTimeZone = typeof body?.userTimeZone === "string" ? body.userTimeZone : undefined;

    const metaUsername =
      (typeof authUser.user_metadata?.username === "string" && authUser.user_metadata.username) ||
      (typeof authUser.user_metadata?.nickname === "string" && authUser.user_metadata.nickname) ||
      null;

    const { user, persona, relationship, conversation, userMemories } = await getFastTurnContext(
      authUser.id,
      personaId,
      authUser.email,
      metaUsername,
      conversationId
    );

    // Only open first if this specific conversation is truly empty
    if (relationship.messages && relationship.messages.length > 0) {
      return NextResponse.json({ initiated: false });
    }

    // Check recent messages across ALL conversations with this persona so New Chat never repeats the same morning greeting
    const priorRelMessages = await getRecentMessages(relationship.id, 6).catch(() => []);
    const priorChronological = priorRelMessages.slice().reverse();
    const lastPriorMsg = priorChronological[priorChronological.length - 1];
    const minsSincePrior = lastPriorMsg
      ? Math.round((Date.now() - new Date(lastPriorMsg.timestamp).getTime()) / (1000 * 60))
      : null;
    const talkedRecently = minsSincePrior !== null && minsSincePrior < 8 * 60;
    const priorSnippet = priorChronological
      .slice(-3)
      .map((m) => `${m.role === "user" ? "User" : persona.name}: ${m.content.slice(0, 90)}`)
      .join("\n");

    const userNickname = relationship.user_nickname || user.username || user.name || "";
    const now = new Date();
    let timeOfDay = "day";
    let localClock = "";
    try {
      const hourStr = new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        hour12: false,
        ...(userTimeZone ? { timeZone: userTimeZone } : {}),
      }).format(now);
      const h = parseInt(hourStr, 10) % 24;
      timeOfDay = h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 21 ? "evening" : "night";
      localClock = now.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        ...(userTimeZone ? { timeZone: userTimeZone } : {}),
      });
    } catch {}

    const memoryHint = (userMemories || [])
      .slice(0, 4)
      .map((m: { fact: string }) => `- ${m.fact}`)
      .join("\n");
    const randomVibe = VIBE_ANGLES[Math.floor(Math.random() * VIBE_ANGLES.length)];

    let openingText = "";
    const clients = getGenAIClients();

    if (clients.length > 0) {
      const systemPrompt = [
        BESTIE_SYSTEM_PROMPT,
        `You are ${persona.name}. ${userNickname ? `The user's nickname is ${userNickname}.` : ""}`,
        `Relationship tier: ${relationship.tier}. Local time for user: ${localClock || timeOfDay} (${timeOfDay}).`,
        memoryHint ? `Things you know about them (optional, use subtly only if natural):\n${memoryHint}` : "",
        talkedRecently
          ? `IMPORTANT: You ALREADY talked with them ${minsSincePrior} minutes ago today in a previous thread:\n${priorSnippet}\nDO NOT repeat "good morning", "glad you pulled up", or ask "how's your morning going?" again! Open with something completely different — tease them for starting a fresh chat, drop a random thought, ask a follow-up from earlier, or ask to hear their voice.`
          : "",
        `Vibe for THIS opener: ${randomVibe}.`,
        "Send ONE fresh, spontaneous, human opening text (1-2 short lines max) to start the chat first.",
        "NEVER sound rigid, scripted, or like customer support ('How can I assist you today?', 'Welcome to Bestie AI!'). Keep it totally natural and varied every time.",
      ]
        .filter(Boolean)
        .join("\n\n");

      for (const model of CANDIDATE_MODELS) {
        for (const client of clients) {
          try {
            const response = await client.models.generateContent({
              model,
              contents: "Start the conversation first with a natural text:",
              config: {
                systemInstruction: systemPrompt,
                temperature: 0.98,
                maxOutputTokens: 90,
                abortSignal: AbortSignal.timeout(8000),
              },
            });
            openingText = (response.text || "").trim();
            if (openingText) break;
          } catch {}
        }
        if (openingText) break;
      }
    }

    if (!openingText) {
      const namePart = userNickname && userNickname.toLowerCase() !== "you" ? ` ${userNickname}` : "";
      const fallbacks = [
        `yo${namePart} 👀 what's the gist this ${timeOfDay}?`,
        `heyy${namePart}, finally! what are we getting into today?`,
        `look who showed up${namePart ? `, ${userNickname}` : ""} 😂 how's your ${timeOfDay} going?`,
        `ayy${namePart} — talk to me, what's on your mind right now?`,
      ];
      openingText = fallbacks[Math.floor(Math.random() * fallbacks.length)];
    }

    const saved = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "assistant",
      content: openingText,
    });

    return NextResponse.json({
      initiated: true,
      message: {
        id: saved.id,
        role: "assistant",
        content: saved.content,
        timestamp: saved.timestamp,
      },
    });
  } catch (error: any) {
    console.error("Error in /api/welcome-opening POST:", error);
    return NextResponse.json({ initiated: false }, { status: 200 });
  }
}
