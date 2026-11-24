import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Mood } from "@prisma/client";

export async function POST(req: NextRequest) {
  try {
    let personaId: string | undefined;
    try {
      const body = await req.json();
      personaId = body?.personaId;
    } catch {}

    const user = await prisma.user.findFirst();
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (personaId) {
      const persona = await prisma.persona.findFirst({
        where: { OR: [{ id: personaId }, { name: personaId }] },
      });
      if (persona) {
        await prisma.relationshipState.updateMany({
          where: { userId: user.id, personaId: persona.id },
          data: {
            current_mood: Mood.NEUTRAL,
            cooldown_until: null,
            offense_tier: 0,
          },
        });
      }
    } else {
      // Reset all relationships for the user
      await prisma.relationshipState.updateMany({
        where: { userId: user.id },
        data: {
          current_mood: Mood.NEUTRAL,
          cooldown_until: null,
          offense_tier: 0,
        },
      });
    }

    return NextResponse.json({
      success: true,
      message: "Dev Reset successful: Mood set to NEUTRAL, cooldown cleared.",
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to reset dev state" },
      { status: 500 }
    );
  }
}
