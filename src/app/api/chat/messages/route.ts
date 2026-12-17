import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/client";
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

/**
 * DELETE /api/chat/messages?id=<messageId>&mode=attachment
 * Lets the authenticated user remove an uploaded image/media attachment from their own message
 * (strictly scoped to authUser.id so no user can ever touch another user's images).
 */
export async function DELETE(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const messageId = req.nextUrl.searchParams.get("id")?.trim();
    if (!messageId) {
      return NextResponse.json({ error: "Message id is required" }, { status: 400 });
    }

    const existing = await prisma.message.findFirst({
      where: {
        id: messageId,
        userId: authUser.id,
      },
      select: { id: true, content: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }

    // Strip any hidden [[VISUAL_CONTEXT:...]] marker so deleted attachments can NEVER be recalled or fabricated
    const sanitizedContent = existing.content
      .replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "")
      .trim();
    const nextContent = sanitizedContent.includes("[Attachment deleted by user]")
      ? sanitizedContent
      : sanitizedContent
      ? `${sanitizedContent} [Attachment deleted by user]`
      : "[Attachment deleted by user]";

    await prisma.message.update({
      where: { id: existing.id },
      data: {
        content: nextContent,
        attachmentPreview: null,
        attachmentName: null,
        attachmentType: null,
      },
    });

    return NextResponse.json({ deletedAttachment: true, id: messageId });
  } catch (error: any) {
    console.error("Error in /api/chat/messages DELETE:", error);
    return NextResponse.json(
      { error: "Failed to remove attachment" },
      { status: 500 }
    );
  }
}
