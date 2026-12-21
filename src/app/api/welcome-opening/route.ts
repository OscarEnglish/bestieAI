import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext, saveMessage } from "@/lib/db/queries";
import { BESTIE_SYSTEM_PROMPT } from "@/lib/brain/bestiePrompt";
import { CANDIDATE_MODELS, getGenAIClients } from "@/lib/brain/sentiment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Generates and persists Bestie AI's very first opening text when a user logs into
 * an empty conversation so they are greeted warmly instead of seeing a blank screen.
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

    const { user, persona, relationship, conversation } = await getFastTurnContext(
      authUser.id,
      personaId,
      authUser.email,
      metaUsername,
      conversationId
    );

    // Only open first if the conversation is truly empty (never spam existing chats)
    if (relationship.messages && relationship.messages.length > 0) {
      return NextResponse.json({ initiated: false });
    }

    const userNickname = relationship.user_nickname || user.username || user.name || "";
    const now = new Date();
    let timeOfDay = "day";
    try {
      const hourStr = new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        hour12: false,
        ...(userTimeZone ? { timeZone: userTimeZone } : {}),
      }).format(now);
      const h = parseInt(hourStr, 10) % 24;
      timeOfDay = h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 21 ? "evening" : "night";
    } catch {}

    let openingText = "";
    const clients = getGenAIClients();

    if (clients.length > 0) {
      const systemPrompt = [
        BESTIE_SYSTEM_PROMPT,
        `You are ${persona.name}. The user${userNickname ? ` (${userNickname})` : ""} just logged in and opened your DM for the very first time.`,
        `Their local time of day is: ${timeOfDay}.`,
        "Send ONE warm, natural, casual opening text (1-2 short lines max) to kick off the chat like a real bestie. Don't sound like a customer support bot or list features.",
      ].join("\n\n");

      for (const model of CANDIDATE_MODELS) {
        for (const client of clients) {
          try {
            const response = await client.models.generateContent({
              model,
              contents: "Send your first opening text to greet them:",
              config: {
                systemInstruction: systemPrompt,
                temperature: 0.85,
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
      openingText = `heyy${namePart}! glad you finally pulled up 👀 how's your ${timeOfDay} going?`;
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
