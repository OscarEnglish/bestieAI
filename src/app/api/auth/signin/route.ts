import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { findUserByIdentifier } from "@/lib/db/queries";

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "your email";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

/**
 * Server-side sign-in by nickname (username) or email + password.
 * Resolves nickname -> email on the server so raw user emails are never leaked to the client.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const identifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";

    if (!identifier || !password) {
      return NextResponse.json(
        { error: "Please enter both your nickname/email and password." },
        { status: 400 }
      );
    }

    let targetEmail = identifier;
    if (!identifier.includes("@")) {
      const user = await findUserByIdentifier(identifier);
      if (!user?.email) {
        return NextResponse.json(
          { error: "Invalid nickname or password." },
          { status: 401 }
        );
      }
      targetEmail = user.email;
    }

    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email: targetEmail,
      password,
    });

    if (error) {
      if (error.message.toLowerCase().includes("email not confirmed")) {
        return NextResponse.json(
          {
            needsVerification: true,
            maskedEmail: maskEmail(targetEmail),
            error: `Your email isn't verified yet. Enter the 6-digit code sent to ${maskEmail(targetEmail)}.`,
          },
          { status: 403 }
        );
      }

      return NextResponse.json(
        { error: "Invalid nickname/email or password." },
        { status: 401 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("Error in /api/auth/signin POST:", error);
    return NextResponse.json(
      { error: "Authentication failed. Please try again." },
      { status: 500 }
    );
  }
}
