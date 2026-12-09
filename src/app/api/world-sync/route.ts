import { NextRequest, NextResponse } from "next/server";
import { syncPersonaWorldContext } from "@/lib/brain/worldFeed";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";

/**
 * Sector 3 — API Gateways: World Sync Gateway
 * Triggers live Google Search Grounding cultural ingestion for the authenticated user.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;

    const result = await syncPersonaWorldContext(personaId, authUser.id);

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("Error in /api/world-sync POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to sync world feed" },
      { status: 500 }
    );
  }
}
