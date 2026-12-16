import { NextRequest, NextResponse } from "next/server";
import {
  generateProactiveMessage,
  checkOverreactionApology,
  checkInactivityAndCallout,
} from "@/lib/brain/autonomy";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { hasGeminiApiKey } from "@/lib/gemini";

const VALID_TRIGGERS = ["SILENCE", "ROUTINE", "COOLDOWN_CHECK", "RETURN_GREETING", "ABSENCE_CALLOUT"] as const;
type TriggerType = (typeof VALID_TRIGGERS)[number];

/**
 * Sector 3 — API Gateways: Proactive Autonomy Gateway
 * Scoped strictly to the authenticated Supabase user.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const userId = authUser.id;
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
    const rawTrigger = body?.trigger ?? "SILENCE";

    if (typeof rawTrigger !== "string" || !VALID_TRIGGERS.includes(rawTrigger as TriggerType)) {
      return NextResponse.json(
        {
          error: `Invalid trigger. Expected one of: ${VALID_TRIGGERS.join(", ")}`,
        },
        { status: 400 }
      );
    }

    const trigger = rawTrigger as TriggerType;
    const result =
      trigger === "COOLDOWN_CHECK"
        ? await checkOverreactionApology(personaId, userId)
        : trigger === "ABSENCE_CALLOUT"
        ? await checkInactivityAndCallout(personaId, userId)
        : await generateProactiveMessage(personaId, trigger, userId);

    return NextResponse.json({
      ...result,
      has_gemini_key: hasGeminiApiKey(),
    });
  } catch (error: any) {
    console.error("Error in /api/proactive POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to process proactive autonomy trigger" },
      { status: 500 }
    );
  }
}
