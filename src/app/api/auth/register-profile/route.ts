import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isUsernameAvailable, setUserUsername } from "@/lib/db/queries";

/**
 * Persists the authenticated user's nickname (username) in PostgreSQL.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const rawUsername = typeof body?.username === "string" ? body.username.trim() : "";

    if (!rawUsername || !/^[a-zA-Z0-9_.-]{2,24}$/.test(rawUsername)) {
      return NextResponse.json(
        { error: "Nickname must be 2-24 characters (letters, numbers, _, ., -)." },
        { status: 400 }
      );
    }

    const available = await isUsernameAvailable(rawUsername, user.id);
    if (!available) {
      return NextResponse.json(
        { error: "That nickname is already taken. Please choose another." },
        { status: 409 }
      );
    }

    const saved = await setUserUsername(user.id, rawUsername, user.email);
    return NextResponse.json({
      ok: true,
      user: { id: saved.id, email: saved.email, username: saved.username },
    });
  } catch (error: any) {
    console.error("Error in /api/auth/register-profile POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to save profile." },
      { status: 500 }
    );
  }
}
