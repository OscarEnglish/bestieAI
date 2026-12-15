import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { saveReplyFeedback } from "@/lib/db/queries";

/**
 * Anonymous reply feedback (thumbs up/down + optional tag).
 * Does NOT store userId or private chat content.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const rating = body?.rating === "UP" || body?.rating === "DOWN" ? body.rating : null;
    const personaName = typeof body?.personaName === "string" ? body.personaName : "AI-1";
    const tag = typeof body?.tag === "string" ? body.tag.trim().slice(0, 40) : null;

    if (!rating) {
      return NextResponse.json({ error: "rating must be UP or DOWN" }, { status: 400 });
    }

    await saveReplyFeedback({ personaName, rating, tag });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("Error in /api/feedback POST:", error);
    return NextResponse.json({ error: "Failed to save feedback" }, { status: 500 });
  }
}
