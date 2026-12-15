import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import {
  getAllCollectiveUpgrades,
  getAnonymousFeedbackPatterns,
  reviewCollectiveUpgrade,
} from "@/lib/db/queries";
import { prisma } from "@/lib/db/client";
import { runCollectiveSelfUpgrade, syncUpgradesToGitHub } from "@/lib/brain/selfUpgrade";

function isAdminUser(email?: string | null) {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return !adminEmail || email?.toLowerCase() === adminEmail;
}

export async function GET() {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isAdminUser(authUser.email)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [upgrades, patterns] = await Promise.all([
      getAllCollectiveUpgrades(30),
      getAnonymousFeedbackPatterns(),
    ]);

    return NextResponse.json({
      upgrades,
      patterns,
      github_configured: Boolean(process.env.GITHUB_TOKEN?.trim()),
      github_repo: process.env.GITHUB_REPO || "OscarEnglish/bestieAI",
    });
  } catch (error: any) {
    console.error("Error in /api/brain/evolve GET:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load collective upgrades" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isAdminUser(authUser.email)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const action = body?.action || "evolve";

    if (action === "approve" && typeof body?.id === "string") {
      const updated = await reviewCollectiveUpgrade(body.id, "APPROVED");
      return NextResponse.json({ ok: true, upgrade: updated });
    }

    if (action === "reject" && typeof body?.id === "string") {
      const updated = await reviewCollectiveUpgrade(body.id, "REJECTED");
      return NextResponse.json({ ok: true, upgrade: updated });
    }

    if (action === "sync_github") {
      const gitSync = await syncUpgradesToGitHub();
      return NextResponse.json({ ok: gitSync.synced, gitSync });
    }

    if (action === "toggle" && typeof body?.id === "string") {
      const updated = await prisma.collectiveUpgrade.update({
        where: { id: body.id },
        data: { active: Boolean(body.active) },
      });
      return NextResponse.json({ ok: true, upgrade: updated });
    }

    // Generate a PENDING prompt suggestion only — never auto-applies or auto-edits code
    const result = await runCollectiveSelfUpgrade({ autoSyncGitHub: false });
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Error in /api/brain/evolve POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to run self-upgrade" },
      { status: 500 }
    );
  }
}
