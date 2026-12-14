import { NextRequest, NextResponse } from "next/server";
import { isUsernameAvailable } from "@/lib/db/queries";

/**
 * Checks nickname (username) availability during sign-up.
 * Note: Nickname-to-email resolution for sign-in and password reset is handled
 * strictly server-side in /api/auth/signin and /api/auth/forgot-password.
 */
export async function GET(req: NextRequest) {
  try {
    const username = req.nextUrl.searchParams.get("username")?.trim() || "";
    if (!username || username.length < 2) {
      return NextResponse.json(
        { available: false, error: "Nickname must be at least 2 characters." },
        { status: 400 }
      );
    }

    const validFormat = /^[a-zA-Z0-9_.-]{2,24}$/.test(username);
    if (!validFormat) {
      return NextResponse.json(
        {
          available: false,
          error: "Nickname can only use letters, numbers, underscores, dots, or hyphens (2-24 chars).",
        },
        { status: 400 }
      );
    }

    const available = await isUsernameAvailable(username);
    return NextResponse.json({ available });
  } catch (error: any) {
    console.error("Error in /api/auth/resolve-identifier GET:", error);
    return NextResponse.json(
      { available: false, error: "Could not verify nickname availability." },
      { status: 500 }
    );
  }
}
