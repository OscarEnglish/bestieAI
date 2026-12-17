import { NextRequest, NextResponse } from "next/server";
import { MemoryCategory } from "@prisma/client";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import {
  getOrCreateDefaultUser,
  getUserMemories,
  deleteUserMemoryForUser,
  clearUserMemoriesAndStyle,
  updateUserMemoryForUser,
  setUserMemoryEnabled,
} from "@/lib/db/queries";
import { containsSensitiveCredential } from "@/lib/brain/memory";

export async function GET() {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await getOrCreateDefaultUser(authUser.id, authUser.email);
    const memories = await getUserMemories(authUser.id, 50);

    return NextResponse.json({
      memoryEnabled: user.memoryEnabled !== false,
      styleSummary: user.styleSummary || null,
      memories,
    });
  } catch (error: any) {
    console.error("Error in /api/memories GET:", error);
    return NextResponse.json({ error: "Failed to load memories" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();

    // 1. Toggle whether BestieAI is allowed to save new memories for this user
    if (typeof body?.memoryEnabled === "boolean") {
      const updated = await setUserMemoryEnabled(authUser.id, body.memoryEnabled);
      return NextResponse.json({ ok: true, memoryEnabled: updated.memoryEnabled });
    }

    // 2. Edit / correct an inaccurate stored memory
    const id = typeof body?.id === "string" ? body.id : "";
    const fact = typeof body?.fact === "string" ? body.fact.trim() : "";
    const rawCat = typeof body?.category === "string" ? body.category : undefined;

    if (!id || fact.length < 3) {
      return NextResponse.json(
        { error: "Valid memory id and fact (at least 3 chars) are required." },
        { status: 400 }
      );
    }

    if (containsSensitiveCredential(fact)) {
      return NextResponse.json(
        { error: "For your security, passwords, PINs, and API keys cannot be stored in memory." },
        { status: 400 }
      );
    }

    const category =
      rawCat && rawCat in MemoryCategory
        ? MemoryCategory[rawCat as keyof typeof MemoryCategory]
        : undefined;

    const updatedMemory = await updateUserMemoryForUser(authUser.id, id, {
      fact,
      category,
    });

    if (!updatedMemory) {
      return NextResponse.json({ error: "Memory not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true, memory: updatedMemory });
  } catch (error: any) {
    console.error("Error in /api/memories PATCH:", error);
    return NextResponse.json({ error: "Failed to update memory" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const memoryId = req.nextUrl.searchParams.get("id");
    const clearAll = req.nextUrl.searchParams.get("all") === "true";

    if (clearAll) {
      await clearUserMemoriesAndStyle(authUser.id);
      return NextResponse.json({ ok: true, cleared: true });
    }

    if (!memoryId) {
      return NextResponse.json({ error: "Memory id or all=true is required" }, { status: 400 });
    }

    await deleteUserMemoryForUser(authUser.id, memoryId);
    return NextResponse.json({ ok: true, deletedId: memoryId });
  } catch (error: any) {
    console.error("Error in /api/memories DELETE:", error);
    return NextResponse.json({ error: "Failed to delete memory" }, { status: 500 });
  }
}
