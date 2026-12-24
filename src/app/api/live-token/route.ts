import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext } from "@/lib/db/queries";
import { BESTIE_SYSTEM_PROMPT } from "@/lib/brain/bestiePrompt";
import { getGeminiApiKeys } from "@/lib/brain/sentiment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GEMINI_LIVE_MODELS = [
  "gemini-2.5-flash-native-audio-preview-12-2025",
  "gemini-2.5-flash-native-audio-preview-09-2025",
  "gemini-2.0-flash-live-001",
];

/**
 * Mints a short-lived v1alpha ephemeral auth token so the browser can open a
 * direct bidirectional Gemini Multimodal Live WebSocket without exposing API keys.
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
    const personaName = relationship.persona_nickname || persona.name || "AI-1";
    const isMalePersona = persona.name.toUpperCase().includes("AI-2");
    const voiceName = isMalePersona ? "Puck" : "Aoede";

    const recentLines = (relationship.messages || [])
      .slice(-8)
      .map((m: { role: string; content: string }) => {
        const who = m.role === "user" ? userNickname : personaName;
        return `${who}: ${m.content}`;
      })
      .join("\n");

    const memoryLines = (userMemories || [])
      .slice(0, 6)
      .map((m: { fact: string }) => `- ${m.fact}`)
      .join("\n");

    const systemInstruction = [
      BESTIE_SYSTEM_PROMPT,
      `You are "${personaName}" (${persona.temperament}). You are on a LIVE VOICE CALL with ${userNickname}.`,
      `Relationship tier: ${relationship.tier}. Current mood: ${relationship.current_mood}.`,
      memoryLines ? `Things you remember about ${userNickname}:\n${memoryLines}` : "",
      recentLines ? `Recent chat context:\n${recentLines}` : "",
      "Speak naturally like a real phone call: warm, reactive, expressive, concise (1-3 spoken sentences at a time), no markdown or lists. Respond right away when greeted.",
      "VOCAL DELIVERY, BREATHING & ACCENT FLOW: Speak with a relaxed, natural Nigerian/Afro-British conversational cadence — NOT rushed, and NOT a flat robotic voice. Take tiny natural breaths and micro-pauses between phrases (for example: 'I dey... fine, how're you doing?' or 'Aw-maw... wait, serious?'). Vary your pitch and warmth like a real friend talking on the phone.",
      "Pronunciation tip: when using Nigerian slang like 'omo' or 'omor', pronounce it smoothly as 'aw-maw' (soft silent r), 'ehn' as 'eh', 'abeg' as 'ah-beg', and 'oya' as 'oh-yah'.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const keys = getGeminiApiKeys();
    if (keys.length === 0) {
      return NextResponse.json({ error: "No Gemini API keys configured" }, { status: 503 });
    }

    const expireTime = new Date(Date.now() + 120 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 90 * 60 * 1000).toISOString();

    let tokenName: string | null = null;
    for (const apiKey of keys) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: "v1alpha" },
        });
        const token = await ai.authTokens.create({
          config: {
            uses: 10,
            expireTime,
            newSessionExpireTime,
          },
        });
        if (token?.name) {
          tokenName = token.name;
          break;
        }
      } catch (err: any) {
        console.warn("[/api/live-token] authTokens.create failed, trying next key:", err?.message || err);
      }
    }

    if (!tokenName) {
      return NextResponse.json(
        { error: "Could not mint Gemini Live ephemeral token" },
        { status: 502 }
      );
    }

    return NextResponse.json({
      token: tokenName,
      models: GEMINI_LIVE_MODELS,
      voiceName,
      personaName,
      systemInstruction,
      conversationId: conversation.id,
    });
  } catch (error: any) {
    console.error("Error in /api/live-token POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to initialize Gemini Live session" },
      { status: 500 }
    );
  }
}
