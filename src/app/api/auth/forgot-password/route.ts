import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { findUserByIdentifier } from "@/lib/db/queries";

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "your email";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

async function resolveTargetEmail(identifier: string): Promise<string | null> {
  const clean = identifier.trim();
  if (!clean) return null;
  if (clean.includes("@")) return clean;
  const user = await findUserByIdentifier(clean);
  return user?.email || null;
}

/**
 * Server-side password recovery & signup OTP verification helpers.
 * Resolves nicknames on the server so raw emails are never exposed to unauthenticated clients.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body?.action as "request" | "verify_reset" | "verify_signup" | "resend_signup";
    const identifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";

    const targetEmail = await resolveTargetEmail(identifier);
    if (!targetEmail) {
      // Generic message for 'request' to avoid user enumeration
      if (action === "request") {
        return NextResponse.json({
          ok: true,
          maskedEmail: "your registered email",
        });
      }
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }

    const supabase = await createClient();

    if (action === "request") {
      const origin = req.nextUrl.origin;
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: `${origin}/auth/callback?next=/set-password`,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({
        ok: true,
        maskedEmail: maskEmail(targetEmail),
      });
    }

    if (action === "verify_reset") {
      const otpCode = typeof body?.otpCode === "string" ? body.otpCode.trim() : "";
      const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

      if (!otpCode || newPassword.length < 6) {
        return NextResponse.json(
          { error: "Enter the 6-digit code and a password of at least 6 characters." },
          { status: 400 }
        );
      }

      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: targetEmail,
        token: otpCode,
        type: "recovery",
      });
      if (verifyErr) {
        return NextResponse.json(
          { error: verifyErr.message || "Invalid or expired reset code." },
          { status: 400 }
        );
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateErr) {
        return NextResponse.json(
          { error: updateErr.message || "Failed to update password." },
          { status: 400 }
        );
      }

      await supabase.auth.signOut();
      return NextResponse.json({ ok: true });
    }

    if (action === "verify_signup") {
      const otpCode = typeof body?.otpCode === "string" ? body.otpCode.trim() : "";
      if (!otpCode) {
        return NextResponse.json({ error: "Enter the 6-digit verification code." }, { status: 400 });
      }

      const { error } = await supabase.auth.verifyOtp({
        email: targetEmail,
        token: otpCode,
        type: "signup",
      });
      if (error) {
        return NextResponse.json(
          { error: error.message || "Invalid or expired verification code." },
          { status: 400 }
        );
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "resend_signup") {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: targetEmail,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, maskedEmail: maskEmail(targetEmail) });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (error: any) {
    console.error("Error in /api/auth/forgot-password POST:", error);
    return NextResponse.json(
      { error: "Request failed. Please try again." },
      { status: 500 }
    );
  }
}
