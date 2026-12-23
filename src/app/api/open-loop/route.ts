import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext, saveMessage } from "@/lib/db/queries";
import { BESTIE_SYSTEM_PROMPT } from "@/lib/brain/bestiePrompt";
import { CANDIDATE_MODELS, getGenAIClients } from "@/lib/brain/sentiment";
import { sendPushToUser, isPushConfigured } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Fires a context-aware follow-up message for an "open loop" the user mentioned earlier
 * (e.g. an interview, test, cooking, workout, or date), saves it in the conversation,
 * and sends a Web Push notification if the user is away from the screen.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser({ skipInit: true });
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const topic = typeof body?.topic === "string" ? body.topic : "what you were doing";
    const userMessage = typeof body?.userMessage === "string" ? body.userMessage : "";
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId : null;
    const sendPush = Boolean(body?.sendPush);

    if (!userMessage) {
      return NextResponse.json({ initiated: false });
    }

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

    const recent = relationship.messages || [];
    // Anti-spam 2-ping backoff: if the last 2 messages are already from AI, don't pile on a 3rd
    if (
      recent.length >= 2 &&
      recent[recent.length - 1]?.role === "assistant" &&
      recent[recent.length - 2]?.role === "assistant"
    ) {
      return NextResponse.json({ initiated: false, reason: "backoff" });
    }

    const aiName = relationship.persona_nickname || persona.name;
    const userNick = relationship.user_nickname || user.username || user.name || "";

    let followUpText = `oi${userNick ? ` ${userNick}` : ""}, how did the ${topic} go??`;
    const clients = getGenAIClients();

    if (clients.length > 0) {
      const systemPrompt = [
        BESTIE_SYSTEM_PROMPT,
        `You are ${aiName}. ${userNick ? `User's nickname: ${userNick}.` : ""}`,
        `Earlier, the user told you: "${userMessage}".`,
        "Enough time has passed that they should be done (or wrapping up). Send ONE short, natural, caring/playful follow-up text (1 line, max 18 words) checking how it went.",
      ].join("\n\n");

      for (const model of CANDIDATE_MODELS) {
        for (const client of clients) {
          try {
            const resp = await client.models.generateContent({
              model,
              contents: "Send your follow-up text:",
              config: {
                systemInstruction: systemPrompt,
                temperature: 0.9,
                maxOutputTokens: 70,
                abortSignal: AbortSignal.timeout(7000),
              },
            });
            if (resp.text?.trim()) {
              followUpText = resp.text.trim().replace(/^["']|["']$/g, "");
              break;
            }
          } catch {}
        }
        if (followUpText) break;
      }
    }

    const saved = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "assistant",
      content: followUpText,
    });

    if (sendPush && isPushConfigured()) {
      await sendPushToUser(user.id, {
        title: aiName,
        body: followUpText,
        url: "/",
      }).catch(() => {});
    }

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
    console.error("Error in /api/open-loop POST:", error);
    return NextResponse.json({ initiated: false }, { status: 200 });
  }
}
