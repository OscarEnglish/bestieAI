import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  listUserConversations,
  createConversation,
} from "@/lib/db/queries";

/**
 * Conversation List & Creation Gateway
 * Strictly scoped to the authenticated Supabase user.
 */
export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const personaQuery = req.nextUrl.searchParams.get("personaId") || undefined;
    const persona = personaQuery ? await getPersonaByIdOrName(personaQuery) : null;
    const conversations = await listUserConversations(authUser.id, persona?.id);

    return NextResponse.json({ conversations });
  } catch (err: any) {
    console.error("Error in /api/conversations GET:", err);
    return NextResponse.json({ error: "Failed to load conversations" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
    const title = typeof body?.title === "string" ? body.title : undefined;

    const user = await getOrCreateDefaultUser(authUser.id, authUser.email);
    const persona = await getPersonaByIdOrName(personaId);
    const relationship = await getRelationshipWithDetails(user.id, persona.id);

    const conversation = await createConversation({
      userId: user.id,
      personaId: persona.id,
      relationshipStateId: relationship.id,
      title,
    });

    const conversations = await listUserConversations(user.id, persona.id);

    return NextResponse.json({ conversation, conversations }, { status: 201 });
  } catch (err: any) {
    console.error("Error in /api/conversations POST:", err);
    return NextResponse.json({ error: "Failed to create conversation" }, { status: 500 });
  }
}
