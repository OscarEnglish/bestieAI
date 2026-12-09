import { NextRequest, NextResponse } from "next/server";
import { resetRelationshipCooldown } from "@/lib/db/queries";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";

/**
 * Sector 3 — API Gateways: Dev Reset Gateway
 * Clears anger cooldowns and resets mood to NEUTRAL for the authenticated user.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let personaId: string | undefined;
    try {
      const body = await req.json();
      personaId = body?.personaId;
    } catch {}

    await resetRelationshipCooldown(authUser.id, personaId);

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
