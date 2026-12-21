import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext, saveMessage } from "@/lib/db/queries";
import { BESTIE_SYSTEM_PROMPT } from "@/lib/brain/bestiePrompt";
import {
  CANDIDATE_MODELS,
  getGenAIClients,
  isQuotaError,
  QuotaExhaustedError,
  extractRetryDelayMs,
} from "@/lib/brain/sentiment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Generates an authentic, in-character message when the user declines or misses
 * an incoming call initiated by Bestie AI, grounded in their real chat history,
 * relationship tier, current mood, and what the AI knows about the user.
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
    const reason = typeof body?.reason === "string" ? body.reason : "call";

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

    const userNickname = relationship.user_nickname || user.username || user.name || "bestie";
    const recentLines = (relationship.messages || [])
      .slice(-8)
      .map((m: { role: string; content: string }) => {
        const who = m.role === "user" ? userNickname : persona.name;
        return `${who}: ${m.content}`;
      })
      .join("\n");

    const memoryLines = (userMemories || [])
      .slice(0, 6)
      .map((m: { fact: string }) => `- ${m.fact}`)
      .join("\n");

    const clients = getGenAIClients();
    if (clients.length === 0) {
      return NextResponse.json({ reply: "ah, you cut my call? okay na, catch you when you're free." });
    }

    const systemPrompt = [
      BESTIE_SYSTEM_PROMPT,
      `Persona: ${persona.name} (temperament: ${persona.temperament}).`,
      `Relationship tier: ${relationship.tier}. Current mood: ${relationship.current_mood}.`,
      `User nickname: ${userNickname}.`,
      memoryLines ? `Things you know about ${userNickname}:\n${memoryLines}` : "",
      `Context: You just tried calling ${userNickname} (${reason}) and they DECLINED / didn't pick up.`,
      "React naturally in character based on your relationship, mood, and recent chat history.",
      "Pick whichever reaction fits best right now: feeling slightly rejected/hurt, teasing them for dodging, assuming they're busy/bad timing, or acting unbothered/busy yourself.",
      "Write ONE short natural text message (1-2 lines max). No robotic phrasing.",
    ]
      .filter(Boolean)
      .join("\n\n");

    let replyText = "";
    let sawQuota = false;
    let maxRetryMs = 0;

    for (const model of CANDIDATE_MODELS) {
      for (const client of clients) {
        try {
          const response = await client.models.generateContent({
            model,
            contents: recentLines
              ? `Recent chat:\n${recentLines}\n\nThey just declined your incoming call. Send your text reaction:`
              : "They just declined your incoming call. Send your text reaction:",
            config: {
              systemInstruction: systemPrompt,
              temperature: 0.85,
              maxOutputTokens: 120,
              abortSignal: AbortSignal.timeout(10000),
            },
          });
          replyText = (response.text || "").trim();
          if (replyText) break;
        } catch (err: any) {
          if (isQuotaError(err)) {
            sawQuota = true;
            const r = extractRetryDelayMs(err);
            if (r && r > maxRetryMs) maxRetryMs = r;
          }
        }
      }
      if (replyText) break;
    }

    if (!replyText) {
      if (sawQuota) {
        const renewAt = new Date(Date.now() + (maxRetryMs || 60 * 60 * 1000));
        throw new QuotaExhaustedError(renewAt);
      }
      replyText = "You really declined my call? Alright, text me when you're free.";
    }

    await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: "assistant",
      content: replyText,
    }).catch((e) => console.warn("[/api/voice-decline] saveMessage warning:", e));

    return NextResponse.json({
      reply: replyText,
      conversationId: conversation.id,
    });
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
    console.error("Error in /api/voice-decline POST:", error);
    return NextResponse.json({ error: error?.message || "Failed to handle declined call" }, { status: 500 });
  }
}
