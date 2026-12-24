import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { saveMessage } from "@/lib/db/queries";
import { sendPushToUser, isPushConfigured } from "@/lib/push";
import { getGenAIClients, CANDIDATE_MODELS } from "@/lib/brain/sentiment";
import { evaluateCronAuthorization } from "@/lib/security/authGuards";

/**
 * Scheduled Vercel Cron Job (runs every 6 hours)
 * Checks users who haven't texted in 8–48 hours, saves a natural Bestie check-in
 * in their chat, and delivers a Web Push notification to their Home Screen app.
 */
export async function GET(req: NextRequest) {
  try {
    const cronAuth = evaluateCronAuthorization(req.headers.get("authorization"));
    if (!cronAuth.ok) {
      return NextResponse.json({ error: cronAuth.error }, { status: cronAuth.status });
    }

    if (!isPushConfigured()) {
      return NextResponse.json({ ok: true, skipped: true, reason: "VAPID keys not configured yet" });
    }

    const now = new Date();
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const seventyTwoHoursAgo = new Date(now.getTime() - 72 * 60 * 60 * 1000);
    const threeHoursCooldown = new Date(now.getTime() - 3 * 60 * 60 * 1000);

    // Find users who have an active push subscription and have been quiet 2–72 hours
    const candidates = await prisma.relationshipState.findMany({
      where: {
        last_user_message_at: {
          lt: twoHoursAgo,
          gt: seventyTwoHoursAgo,
        },
        OR: [{ last_push_sent_at: null }, { last_push_sent_at: { lt: threeHoursCooldown } }],
        user: {
          pushSubscriptions: { some: {} },
        },
      },
      include: {
        user: { select: { id: true, username: true, name: true } },
        persona: { select: { id: true, name: true, temperament: true } },
        conversations: {
          orderBy: { lastMessageAt: "desc" },
          take: 1,
          select: { id: true },
        },
        messages: {
          orderBy: { timestamp: "desc" },
          take: 2,
          select: { role: true },
        },
      },
      take: 25,
    });

    const clients = getGenAIClients();
    let notified = 0;

    for (const rel of candidates) {
      // Smart 2-ping backoff: if the user already ignored 2 AI messages in a row, don't spam them
      if (
        rel.messages.length >= 2 &&
        rel.messages[0]?.role === "assistant" &&
        rel.messages[1]?.role === "assistant"
      ) {
        continue;
      }
      const hoursAway = rel.last_user_message_at
        ? Math.round((now.getTime() - rel.last_user_message_at.getTime()) / (1000 * 60 * 60))
        : 10;
      const aiName = rel.persona_nickname || rel.persona.name;
      const userNick = rel.user_nickname || rel.user.username || rel.user.name || "";

      let bodyText =
        hoursAway >= 24
          ? `oh so you actually forgot about me today abi 👀 where you dey?`
          : `${userNick ? `${userNick} ` : ""}you went quiet since morning o, everything good?`;

      if (clients.length > 0) {
        outer: for (const model of CANDIDATE_MODELS) {
          for (const ai of clients) {
            try {
              const resp = await ai.models.generateContent({
                model,
                contents: [
                  {
                    role: "user",
                    parts: [
                      {
                        text: `The user (${userNick || "your friend"}) hasn't texted you in ${hoursAway} hours. Write 1 ultra-short WhatsApp check-in text (max 14 words) in character as ${aiName} (${rel.persona.temperament}). No quotes, no em-dashes.`,
                      },
                    ],
                  },
                ],
                config: { abortSignal: AbortSignal.timeout(7000) },
              });
              if (resp.text?.trim()) {
                bodyText = resp.text.trim().replace(/^["']|["']$/g, "");
                break outer;
              }
            } catch {}
          }
        }
      }

      const delivered = await sendPushToUser(rel.userId, {
        title: aiName,
        body: bodyText,
        url: "/",
      });

      if (delivered > 0) {
        await saveMessage({
          relationshipStateId: rel.id,
          userId: rel.userId,
          personaId: rel.personaId,
          conversationId: rel.conversations[0]?.id ?? null,
          role: "assistant",
          content: bodyText,
          sentiment_score: 0.2,
          timestamp: now,
        }).catch(() => {});

        await prisma.relationshipState
          .update({
            where: { id: rel.id },
            data: { last_push_sent_at: now },
          })
          .catch(() => {});

        notified++;
      }
    }

    return NextResponse.json({ ok: true, checked: candidates.length, notified });
  } catch (err: any) {
    console.error("Error in /api/cron/check-in:", err);
    return NextResponse.json({ error: err?.message || "Cron failed" }, { status: 500 });
  }
}
