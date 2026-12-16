import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { saveMessage } from "@/lib/db/queries";
import { sendPushToUser, isPushConfigured } from "@/lib/push";
import { getGenAIClient, CANDIDATE_MODELS } from "@/lib/brain/sentiment";

/**
 * Scheduled Vercel Cron Job (runs every 6 hours)
 * Checks users who haven't texted in 8–48 hours, saves a natural Bestie check-in
 * in their chat, and delivers a Web Push notification to their Home Screen app.
 */
export async function GET(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    if (cronSecret) {
      const authHeader = req.headers.get("authorization");
      if (authHeader !== `Bearer ${cronSecret}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    if (!isPushConfigured()) {
      return NextResponse.json({ ok: true, skipped: true, reason: "VAPID keys not configured yet" });
    }

    const now = new Date();
    const eightHoursAgo = new Date(now.getTime() - 8 * 60 * 60 * 1000);
    const seventyTwoHoursAgo = new Date(now.getTime() - 72 * 60 * 60 * 1000);
    const twelveHoursAgo = new Date(now.getTime() - 12 * 60 * 60 * 1000);

    // Find users who have at least one active push subscription and a quiet relationship
    const candidates = await prisma.relationshipState.findMany({
      where: {
        last_user_message_at: {
          lt: eightHoursAgo,
          gt: seventyTwoHoursAgo,
        },
        OR: [{ last_push_sent_at: null }, { last_push_sent_at: { lt: twelveHoursAgo } }],
        user: {
          pushSubscriptions: { some: {} },
        },
      },
      include: {
        user: { select: { id: true, username: true, name: true } },
        persona: { select: { id: true, name: true, temperament: true } },
      },
      take: 25,
    });

    const ai = getGenAIClient();
    let notified = 0;

    for (const rel of candidates) {
      const hoursAway = rel.last_user_message_at
        ? Math.round((now.getTime() - rel.last_user_message_at.getTime()) / (1000 * 60 * 60))
        : 10;
      const aiName = rel.persona_nickname || rel.persona.name;
      const userNick = rel.user_nickname || rel.user.username || rel.user.name || "";

      let bodyText =
        hoursAway >= 24
          ? `oh so you actually forgot about me today abi 👀 where you dey?`
          : `${userNick ? `${userNick} ` : ""}you went quiet since morning o, everything good?`;

      if (ai) {
        for (const model of CANDIDATE_MODELS) {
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
            });
            if (resp.text?.trim()) {
              bodyText = resp.text.trim().replace(/^["']|["']$/g, "");
              break;
            }
          } catch {}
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
