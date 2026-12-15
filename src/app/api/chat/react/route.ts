import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { setUserReactionOnMessage } from "@/lib/db/queries";

const ALLOWED_EMOJIS = ["❤️", "😂", "😭", "🔥", "👀", "🫶", "👍", "💀"];

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const messageId = typeof body?.messageId === "string" ? body.messageId : "";
    const emoji = typeof body?.emoji === "string" ? body.emoji.trim() : null;

    if (!messageId) {
      return NextResponse.json({ error: "messageId is required" }, { status: 400 });
    }

    if (emoji && !ALLOWED_EMOJIS.includes(emoji)) {
      return NextResponse.json({ error: "Unsupported reaction emoji" }, { status: 400 });
    }

    const updated = await setUserReactionOnMessage(authUser.id, messageId, emoji);
    if (!updated) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, messageId: updated.id, userReaction: updated.userReaction });
  } catch (error: any) {
    console.error("Error in /api/chat/react POST:", error);
    return NextResponse.json({ error: "Failed to save reaction" }, { status: 500 });
  }
}
