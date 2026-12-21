import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext, saveMessage } from "@/lib/db/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface CallLogPayload {
  direction: "incoming" | "outgoing";
  status: "answered" | "declined" | "missed";
  durationSec: number;
}

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser({ skipInit: true });
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const direction = body?.direction === "outgoing" ? "outgoing" : "incoming";
    const status =
      body?.status === "declined" || body?.status === "missed" ? body.status : "answered";
    const durationSec = Math.max(0, Math.round(Number(body?.durationSec) || 0));
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId : null;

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

    const payload: CallLogPayload = { direction, status, durationSec };
    const content = `[[CALL_LOG:${JSON.stringify(payload)}]]`;

    const saved = await saveMessage({
      conversationId: conversation.id,
      relationshipStateId: relationship.id,
      userId: user.id,
      personaId: persona.id,
      role: direction === "outgoing" ? "user" : "assistant",
      content,
    });

    return NextResponse.json({
      id: saved.id,
      content,
      role: saved.role,
      timestamp: saved.timestamp,
      conversationId: conversation.id,
    });
  } catch (error: any) {
    console.error("Error in /api/voice-call-log POST:", error);
    return NextResponse.json({ error: error?.message || "Failed to log call" }, { status: 500 });
  }
}
