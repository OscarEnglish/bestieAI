import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  getUserMemories,
  getLatestWorldContexts,
  saveMessage,
} from "@/lib/db/queries";
import {
  evaluateSentimentWithGemini,
  generatePersonaResponse,
  loadCollectiveUpgradesForPrompt,
  BrainPersonaContext,
  SentimentPersonaContext,
} from "@/lib/brain";

/**
 * Edits a user's sent message in place and regenerates the AI reply for that turn
 * without deleting any user history or memory.
 */
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const messageId = typeof body?.messageId === "string" ? body.messageId : "";
    const newContent = typeof body?.newContent === "string" ? body.newContent.trim() : "";
    const personaId = typeof body?.personaId === "string" ? body.personaId : undefined;

    if (!messageId || !newContent) {
      return NextResponse.json(
        { error: "messageId and non-empty newContent are required." },
        { status: 400 }
      );
    }

    const existingMsg = await prisma.message.findFirst({
      where: { id: messageId, userId: authUser.id, role: "user" },
    });

    if (!existingMsg) {
      return NextResponse.json({ error: "Message not found." }, { status: 404 });
    }

    // 1. Update the user's message content in place
    const editedMessage = await prisma.message.update({
      where: { id: existingMsg.id },
      data: { content: newContent },
      include: {
        replyTo: { select: { id: true, content: true, role: true } },
      },
    });

    // 2. Build context & regenerate AI reply to the edited version
    const user = await getOrCreateDefaultUser(authUser.id, authUser.email);
    const persona = await getPersonaByIdOrName(personaId || existingMsg.personaId || undefined);
    const relationship = await getRelationshipWithDetails(user.id, persona.id);
    const [userMemories, worldContexts, collectiveUpgrades] = await Promise.all([
      getUserMemories(user.id, 15),
      getLatestWorldContexts(persona.id, 4),
      loadCollectiveUpgradesForPrompt(persona.name, 6),
    ]);

    const sentimentContext: SentimentPersonaContext = {
      name: persona.name,
      temperament: persona.temperament,
      base_triggers: persona.base_triggers,
      current_mood: relationship.current_mood,
      tier: relationship.tier,
      friendship_score: relationship.friendship_score,
      offense_tier: relationship.offense_tier,
      boundaries: relationship.boundaries.map((b) => ({
        topic: b.topic,
        flag_color: b.flag_color,
        notes: b.notes,
      })),
    };

    const evaluation = await evaluateSentimentWithGemini(newContent, sentimentContext);

    const brainContext: BrainPersonaContext = {
      id: persona.id,
      name: persona.name,
      temperament: persona.temperament,
      base_triggers: persona.base_triggers,
      current_mood: relationship.current_mood,
      tier: relationship.tier,
      friendship_score: relationship.friendship_score,
      offense_tier: relationship.offense_tier,
      cooldown_until: relationship.cooldown_until,
      boundaries: relationship.boundaries.map((b) => ({
        id: b.id,
        topic: b.topic,
        flag_color: b.flag_color,
        interaction_count: b.interaction_count,
        harmless_streak: b.harmless_streak,
        notes: b.notes,
      })),
      memories: userMemories.map((m) => ({
        category: m.category,
        fact: m.fact,
        updatedAt: m.updatedAt,
      })),
      worldContexts: worldContexts.map((w) => ({
        topic: w.topic,
        summary: w.summary,
        personaTake: w.personaTake,
      })),
      evolved_persona: relationship.evolved_persona,
      user_style_summary: user.styleSummary,
      collectiveUpgrades,
    };

    // History strictly before the edited message (scoped to the same conversation)
    const convScope = existingMsg.conversationId
      ? { conversationId: existingMsg.conversationId, userId: authUser.id }
      : { relationshipStateId: relationship.id, userId: authUser.id };

    const priorMessages = await prisma.message.findMany({
      where: {
        ...convScope,
        timestamp: { lt: existingMsg.timestamp },
      },
      orderBy: [{ timestamp: "desc" }, { id: "desc" }],
      take: 24,
      select: { role: true, content: true },
    });

    const history = priorMessages.reverse().map((m) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content,
    }));

    const newReplyText = await generatePersonaResponse({
      message: newContent,
      history,
      context: brainContext,
      evaluation,
      isLockedOut: false,
    });

    // 3. Find the immediate assistant reply for this turn (before any subsequent user message)
    const nextUserMsg = await prisma.message.findFirst({
      where: {
        ...convScope,
        role: "user",
        timestamp: { gt: existingMsg.timestamp },
      },
      orderBy: { timestamp: "asc" },
      select: { timestamp: true },
    });

    const existingAssistantReply = await prisma.message.findFirst({
      where: {
        ...convScope,
        role: "assistant",
        timestamp: {
          gt: existingMsg.timestamp,
          ...(nextUserMsg ? { lt: nextUserMsg.timestamp } : {}),
        },
      },
      orderBy: { timestamp: "asc" },
    });

    let updatedReply;
    let isNewReply = false;

    if (existingAssistantReply) {
      updatedReply = await prisma.message.update({
        where: { id: existingAssistantReply.id },
        data: { content: newReplyText },
        include: {
          replyTo: { select: { id: true, content: true, role: true } },
        },
      });
    } else {
      isNewReply = true;
      updatedReply = await saveMessage({
        conversationId: existingMsg.conversationId,
        relationshipStateId: relationship.id,
        userId: user.id,
        personaId: persona.id,
        role: "assistant",
        content: newReplyText,
        sentiment_score: evaluation.sentiment_score,
        replyToId: editedMessage.id,
        timestamp: new Date(existingMsg.timestamp.getTime() + 1000),
      });
    }

    return NextResponse.json({
      ok: true,
      editedMessage,
      updatedReply,
      isNewReply,
    });
  } catch (error: any) {
    console.error("Error in /api/chat/edit POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to edit message" },
      { status: 500 }
    );
  }
}
