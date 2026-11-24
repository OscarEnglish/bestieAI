import { NextRequest, NextResponse } from "next/server";
import { processProactiveCheck } from "@/lib/brain";
import { hasGeminiApiKey } from "@/lib/gemini";

/**
 * Sector 3 — API Gateways: Proactive Inactivity Initiation Gateway
 * Checks for 30s conversational silence and triggers an authentic follow-up or check-in.
 */
export async function POST(req: NextRequest) {
  try {
    let userId: string | undefined;
    let personaId: string | undefined;
    try {
      const body = await req.json();
      userId = body?.userId;
      personaId = body?.personaId;
    } catch {}

    const result = await processProactiveCheck({ userId, personaId });

    return NextResponse.json({
      ...result,
      has_gemini_key: hasGeminiApiKey(),
    });
  } catch (error: any) {
    console.error("Error in /api/proactive POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to check proactive initiation" },
      { status: 500 }
    );
  }
}
