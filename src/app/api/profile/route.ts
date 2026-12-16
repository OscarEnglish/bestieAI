import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/client";
import { getOrCreateDefaultUser, getPersonaByIdOrName, getRelationshipWithDetails } from "@/lib/db/queries";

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

      await getOrCreateDefaultUser(authUser.id, authUser.email);
      const persona = await getPersonaByIdOrName(personaIdOrName);
      const rel = await getRelationshipWithDetails(authUser.id, persona.id);

      await prisma.$transaction([
        prisma.user.update({
          where: { id: authUser.id },
          data: {
            onboardedPersonaChoice: true,
            ...(userNickname ? { name: userNickname } : {}),
          },
        }),
        prisma.relationshipState.update({
          where: { id: rel.id },
          data: {
            ...(personaNickname !== null ? { persona_nickname: personaNickname } : {}),
            ...(userNickname !== null ? { user_nickname: userNickname } : {}),
          },
        }),
      ]);

      return NextResponse.json({
        ok: true,
        personaId: persona.id,
        personaNickname,
        userNickname,
      });
    }

    if (action === "update_avatar") {
      const avatarUrl = typeof body?.avatarUrl === "string" ? body.avatarUrl : null;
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

      return NextResponse.json({ ok: true, ...updated });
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
