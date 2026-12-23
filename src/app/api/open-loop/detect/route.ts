import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { CANDIDATE_MODELS, getGenAIClients } from "@/lib/brain/sentiment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Uses Gemini in the background (zero chat latency) to detect ANY upcoming real-life
 * activity/open loop the user mentioned — e.g. "about to wash my car", "going to talk
 * to my dad", "heading to the salon" — and pick a natural follow-up delay in minutes.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser({ skipInit: true });
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const userMessage = typeof body?.userMessage === "string" ? body.userMessage.trim() : "";
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;
    const conversationId = typeof body?.conversationId === "string" ? body.conversationId : null;

    if (userMessage.length < 10 || /^(hey+|hi+|hello+|yo+|ok+|okay|lol+|lmao+|yes|no|nah|yh)$/i.test(userMessage)) {
      return NextResponse.json({ hasLoop: false });
    }

    const clients = getGenAIClients();
    if (clients.length === 0) {
      return NextResponse.json({ hasLoop: false });
    }

    const prompt = [
      "Analyze this chat message from a user to their friend:",
      `Message: "${userMessage.slice(0, 300)}"`,
      "",
      "Did the user mention an upcoming real-world activity, errand, conversation, or event they are about to do or finish soon (e.g., washing their car, talking to their dad, going to the salon, writing a test, cooking, going out, taking a nap, commuting, etc.)?",
      "Do NOT trigger for past events already finished, general facts, or pure small talk.",
      "If yes, choose a realistic `delayMinutes` (between 10 and 180) for when a friend would naturally check back in after it wraps up.",
      'Return ONLY valid JSON: {"hasLoop": true/false, "topic": "short 2-4 word activity", "delayMinutes": number}',
    ].join("\n");

    let parsed: { hasLoop?: boolean; topic?: string; delayMinutes?: number } | null = null;

    for (const model of CANDIDATE_MODELS) {
      for (const client of clients) {
        try {
          const resp = await client.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              temperature: 0.2,
              maxOutputTokens: 80,
              abortSignal: AbortSignal.timeout(6000),
            },
          });
          const raw = (resp.text || "").trim();
          if (!raw) continue;
          const clean = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
          parsed = JSON.parse(clean);
          break;
        } catch {}
      }
      if (parsed) break;
    }

    if (!parsed?.hasLoop || typeof parsed.topic !== "string" || !parsed.topic.trim()) {
      return NextResponse.json({ hasLoop: false });
    }

    const delayMinutes = Math.max(10, Math.min(180, Math.round(Number(parsed.delayMinutes) || 40)));
    const nowMs = Date.now();

    return NextResponse.json({
      hasLoop: true,
      loop: {
        id: `loop-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
        topic: parsed.topic.trim().slice(0, 50),
        userMessage: userMessage.slice(0, 220),
        triggerAt: nowMs + delayMinutes * 60 * 1000,
        personaId,
        conversationId,
      },
    });
  } catch (error) {
    console.warn("[/api/open-loop/detect] error:", error);
    return NextResponse.json({ hasLoop: false });
  }
}
