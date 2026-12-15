import { NextRequest, NextResponse } from "next/server";
import { processUserTurn, processProactiveCheck } from "@/lib/brain";
import {
  getOrCreateDefaultUser,
  getAllPersonas,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  getUserMemories,
} from "@/lib/db/queries";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { hasGeminiApiKey } from "@/lib/gemini";
import { Mood } from "@prisma/client";

/**
 * Sector 3 — API Gateways: Chat Gateway
 * Scoped strictly to the authenticated Supabase user.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { action, message, messages, replyToId, personaId } = body;
    const userId = authUser.id;

    // Handle intelligent conversation initiation during 30s inactivity
    if (action === "initiate") {
      const initiationResult = await processProactiveCheck({ userId, personaId });
      return NextResponse.json(
        {
          ...initiationResult,
          has_gemini_key: hasGeminiApiKey(),
        },
        { status: 200 }
      );
    }

    const hasSingle = typeof message === "string" && message.trim().length > 0;
    const hasMulti = Array.isArray(messages) && messages.length > 0;

    if (!hasSingle && !hasMulti) {
      return NextResponse.json(
        { error: "A valid 'message' or 'messages' array is required." },
        { status: 400 }
      );
    }

    const result = await processUserTurn({
      userId,
      personaId,
      message: hasSingle ? message.trim() : undefined,
      messages: hasMulti ? messages : undefined,
      replyToId: replyToId || null,
    });

    return NextResponse.json(
      {
        ...result,
        has_gemini_key: hasGeminiApiKey(),
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("Error in /api/chat POST:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = req.nextUrl.searchParams;
    const personaQuery = searchParams.get("personaId") || searchParams.get("persona") || undefined;

    const user = await getOrCreateDefaultUser(authUser.id, authUser.email);
    const allPersonas = await getAllPersonas();
    const persona = await getPersonaByIdOrName(personaQuery);
    const relationship = await getRelationshipWithDetails(user.id, persona.id);
    const userMemories = await getUserMemories(user.id, 20);

    const isLocked = Boolean(
      relationship &&
        relationship.current_mood === Mood.ANGRY &&
        relationship.cooldown_until &&
        new Date(relationship.cooldown_until) > new Date()
    );

    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const isAdmin = Boolean(adminEmail && authUser.email?.toLowerCase() === adminEmail);

    // Detect if the previous chat ended with goodnight/bye and enough time has passed to greet first
    const msgs = relationship?.messages || [];
    const lastMsg = msgs[msgs.length - 1];
    const lastUserMsg = [...msgs].reverse().find((m) => m.role === "user");
    const endedWithGoodnight = Boolean(
      lastUserMsg &&
        /\b(good\s?night|gn|nighty|sleep well|talk tomorrow|ttyl|catch you tomorrow|bye)\b/i.test(
          lastUserMsg.content
        )
    );
    const msSinceLast = lastMsg ? Date.now() - new Date(lastMsg.timestamp).getTime() : 0;
    const shouldReturnGreeting =
      endedWithGoodnight &&
      msSinceLast >= 60 * 1000 &&
      !isLocked;

    return NextResponse.json({
      status: "ready",
      user: { id: user.id, name: user.name },
      persona: { id: persona.id, name: persona.name, temperament: persona.temperament },
      all_personas: allPersonas,
      relationship,
      user_memories: userMemories,
      user_style_summary: user.styleSummary || null,
      should_return_greeting: shouldReturnGreeting,
      is_locked: isLocked,
      is_admin: isAdmin,
      has_gemini_key: hasGeminiApiKey(),
    });
  } catch (error: any) {
    console.error("Error in /api/chat GET:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}
