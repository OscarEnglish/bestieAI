import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/client";
import { isPushConfigured } from "@/lib/push";

export async function GET() {
  return NextResponse.json({
    configured: isPushConfigured(),
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null,
  });
}

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
    const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh : "";
    const auth = typeof body?.keys?.auth === "string" ? body.keys.auth : "";

    if (!endpoint || !p256dh || !auth) {
      return NextResponse.json({ error: "Invalid push subscription payload." }, { status: 400 });
    }

    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: authUser.id, p256dh, auth },
      create: { userId: authUser.id, endpoint, p256dh, auth },
    });

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error("Error in /api/push/subscribe POST:", err);
    return NextResponse.json({ error: err?.message || "Failed to save subscription" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";

    if (endpoint) {
      await prisma.pushSubscription.deleteMany({
        where: { userId: authUser.id, endpoint },
      });
    } else {
      await prisma.pushSubscription.deleteMany({
        where: { userId: authUser.id },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error("Error in /api/push/subscribe DELETE:", err);
    return NextResponse.json({ error: err?.message || "Failed to remove subscription" }, { status: 500 });
  }
}
