import { NextRequest, NextResponse } from "next/server";
import { findUserByIdentifier, isUsernameAvailable } from "@/lib/db/queries";

/**
 * Resolves a nickname (username) or email into an email for password sign-in / recovery,
 * and checks nickname availability during sign-up.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const identifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";

    if (!identifier) {
      return NextResponse.json(
        { error: "Please enter your nickname or email." },
        { status: 400 }
      );
    }

    const user = await findUserByIdentifier(identifier);
    if (user) {
      return NextResponse.json({
        found: true,
        email: user.email,
        username: user.username || user.name || null,
      });
    }

    if (identifier.includes("@")) {
      return NextResponse.json({
        found: false,
        email: identifier,
      });
    }

    return NextResponse.json(
      { found: false, error: "No account found with that nickname. Try your email or create an account." },
      { status: 404 }
    );
  } catch (error: any) {
    console.error("Error in /api/auth/resolve-identifier POST:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to resolve account." },
      { status: 500 }
    );
  }
}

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
