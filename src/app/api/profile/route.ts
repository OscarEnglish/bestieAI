import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  saveMessage,
} from "@/lib/db/queries";
import { generateAvatarReactionComment } from "@/lib/brain";

async function maybeSaveAvatarComment(
  userId: string,
  personaIdOrName: string | undefined,
  newAvatarUrl: string,
  previousAvatarUrl: string | null
) {
  try {
    const user = await getOrCreateDefaultUser(userId);
    const persona = await getPersonaByIdOrName(personaIdOrName);
    const rel = await getRelationshipWithDetails(userId, persona.id);

    const comment = await generateAvatarReactionComment({
      newAvatarDataUrl: newAvatarUrl,
      previousAvatarDataUrl: previousAvatarUrl,
      personaName: rel.persona_nickname || persona.name,
      temperament: persona.temperament,
      userNick: rel.user_nickname || user.username || user.name || "friend",
    });

    if (!comment) return null;

    return saveMessage({
      relationshipStateId: rel.id,
      userId,
      personaId: persona.id,
      role: "assistant",
      content: comment,
      sentiment_score: 0.6,
      timestamp: new Date(),
    });
  } catch (err) {
    console.warn("[Profile] Avatar reaction skipped:", err);
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const action = body?.action;

    if (action === "onboard_persona") {
      const personaIdOrName = typeof body?.personaId === "string" ? body.personaId : "AI-1";
      const personaNickname =
        typeof body?.personaNickname === "string" && body.personaNickname.trim()
          ? body.personaNickname.trim().slice(0, 30)
          : null;
      const userNickname =
        typeof body?.userNickname === "string" && body.userNickname.trim()
          ? body.userNickname.trim().slice(0, 30)
          : null;
      const avatarUrl =
        typeof body?.avatarUrl === "string" && body.avatarUrl.startsWith("data:image/")
          ? body.avatarUrl
          : null;
      const aiAvatar =
        typeof body?.aiAvatar === "string" && body.aiAvatar.trim()
          ? body.aiAvatar.trim().slice(0, 20)
          : null;

      await getOrCreateDefaultUser(authUser.id, authUser.email);
      const persona = await getPersonaByIdOrName(personaIdOrName);
      const rel = await getRelationshipWithDetails(authUser.id, persona.id);

      const currentUser = await prisma.user.findUnique({
        where: { id: authUser.id },
        select: { avatarUrl: true },
      });

      await prisma.$transaction([
        prisma.user.update({
          where: { id: authUser.id },
          data: {
            onboardedPersonaChoice: true,
            ...(userNickname ? { name: userNickname } : {}),
            ...(avatarUrl
              ? {
                  previousAvatarUrl: currentUser?.avatarUrl || null,
                  avatarUrl,
                }
              : {}),
          },
        }),
        prisma.relationshipState.update({
          where: { id: rel.id },
          data: {
            ...(personaNickname !== null ? { persona_nickname: personaNickname } : {}),
            ...(userNickname !== null ? { user_nickname: userNickname } : {}),
            ...(aiAvatar ? { ai_avatar: aiAvatar } : {}),
          },
        }),
      ]);

      const aiCommentMessage = avatarUrl
        ? await maybeSaveAvatarComment(
            authUser.id,
            persona.id,
            avatarUrl,
            currentUser?.avatarUrl || null
          )
        : null;

      return NextResponse.json({
        ok: true,
        personaId: persona.id,
        personaNickname,
        userNickname,
        avatarUrl,
        aiAvatar,
        aiCommentMessage,
      });
    }

    if (action === "update_avatar") {
      const avatarUrl = typeof body?.avatarUrl === "string" ? body.avatarUrl : null;
      const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
      const current = await prisma.user.findUnique({
        where: { id: authUser.id },
        select: { avatarUrl: true },
      });

      const updated = await prisma.user.update({
        where: { id: authUser.id },
        data: {
          previousAvatarUrl: current?.avatarUrl || null,
          avatarUrl,
        },
        select: { avatarUrl: true, previousAvatarUrl: true },
      });

      const aiCommentMessage = avatarUrl
        ? await maybeSaveAvatarComment(
            authUser.id,
            personaId,
            avatarUrl,
            current?.avatarUrl || null
          )
        : null;

      return NextResponse.json({
        ok: true,
        avatarUrl: updated.avatarUrl,
        hasPreviousAvatar: Boolean(updated.previousAvatarUrl),
        aiCommentMessage,
      });
    }

    if (action === "update_ai_settings") {
      const personaIdOrName = typeof body?.personaId === "string" ? body.personaId : "AI-1";
      const persona = await getPersonaByIdOrName(personaIdOrName);
      const rel = await getRelationshipWithDetails(authUser.id, persona.id);

      const data: Record<string, any> = {};
      if (typeof body?.personaNickname === "string") {
        data.persona_nickname = body.personaNickname.trim().slice(0, 30) || null;
      }
      if (typeof body?.userNickname === "string") {
        data.user_nickname = body.userNickname.trim().slice(0, 30) || null;
      }
      if (typeof body?.aiAvatar === "string") {
        data.ai_avatar = body.aiAvatar.trim().slice(0, 20) || "teddy";
      }

      const updated = await prisma.relationshipState.update({
        where: { id: rel.id },
        data,
      });

      return NextResponse.json({ ok: true, relationship: updated });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in /api/profile POST:", error);
    return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
  }
}
