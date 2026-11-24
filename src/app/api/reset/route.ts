import { NextRequest, NextResponse } from "next/server";
import { getOrCreateDefaultUser, resetRelationshipCooldown } from "@/lib/db/queries";

/**
 * Sector 3 — API Gateways: Dev Reset Gateway
 * Clears anger cooldowns, resets mood to NEUTRAL, and restores chat privileges.
 */
export async function POST(req: NextRequest) {
  try {
    let personaId: string | undefined;
    let userId: string | undefined;
    try {
      const body = await req.json();
      personaId = body?.personaId;
      userId = body?.userId;
    } catch {}

    const user = await getOrCreateDefaultUser(userId);
    await resetRelationshipCooldown(user.id, personaId);

    return NextResponse.json({
      success: true,
      message: "Dev Reset successful: Mood set to NEUTRAL, cooldown cleared.",
    });
  } catch (error: any) {
    console.error("Error in /api/reset POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to reset dev state" },
      { status: 500 }
    );
  }
}
