import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import {
  getPersonaByIdOrName,
  getRawRelationshipState,
  getOlderMessagesForConversation,
  getOrCreateActiveConversation,
} from "@/lib/db/queries";

export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = req.nextUrl.searchParams;
    const personaQuery = searchParams.get("personaId") || searchParams.get("persona") || undefined;
    const conversationIdParam = searchParams.get("conversationId") || null;
    const cursor = searchParams.get("cursor") || "";
    const rawLimit = Number(searchParams.get("limit") || 40);
    const limit = Math.max(10, Math.min(100, isNaN(rawLimit) ? 40 : rawLimit));

    if (!cursor) {
      return NextResponse.json({ error: "cursor message id is required" }, { status: 400 });
    }

    const persona = await getPersonaByIdOrName(personaQuery);
    const relationship = await getRawRelationshipState(authUser.id, persona.id);
    if (!relationship) {
      return NextResponse.json({ messages: [], hasMore: false });
    }

    const activeConv = await getOrCreateActiveConversation({
      userId: authUser.id,
      personaId: persona.id,
      relationshipStateId: relationship.id,
      conversationId: conversationIdParam,
    });

    const result = await getOlderMessagesForConversation(
      activeConv.id,
      authUser.id,
      cursor,
      limit
    );
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Error in /api/chat/messages GET:", error);
    return NextResponse.json(
      { error: "Failed to load older messages" },
      { status: 500 }
    );
  }
}
