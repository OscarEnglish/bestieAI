import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import {
  getOrCreateDefaultUser,
  getUserMemories,
  deleteUserMemoryForUser,
  clearUserMemoriesAndStyle,
} from "@/lib/db/queries";

export async function GET() {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await getOrCreateDefaultUser(authUser.id, authUser.email);
    const memories = await getUserMemories(authUser.id, 30);

    return NextResponse.json({
      styleSummary: user.styleSummary || null,
      memories,
    });
  } catch (error: any) {
    console.error("Error in /api/memories GET:", error);
    return NextResponse.json({ error: "Failed to load memories" }, { status: 500 });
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
