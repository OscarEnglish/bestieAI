"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  Sparkles,
  Mail,
  Lock,
  User,
  KeyRound,
  ArrowRight,
  ArrowLeft,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

type AuthMode = "signin" | "signup" | "verify_signup" | "forgot" | "reset_otp";

const REMEMBER_KEY = "bestie_remembered_identifier";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [mode, setMode] = useState<AuthMode>("signin");
  const [identifier, setIdentifier] = useState(""); // Nickname or Email for Sign-In / Forgot
  const [nickname, setNickname] = useState(""); // Nickname for Sign-Up
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [pendingEmail, setPendingEmail] = useState("");
  const [pendingNickname, setPendingNickname] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(REMEMBER_KEY);
      if (saved) {
        setIdentifier(saved);
        setRememberMe(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    const msg = searchParams.get("message");
    const err = searchParams.get("error");
    if (msg === "password_set") {
      setInfo("Password saved! Sign in below with your nickname and password.");
      setMode("signin");
    } else if (err === "invalid_or_expired_link") {
      setError("That email link was invalid or expired. Use Forgot Password below to reset with a 6-digit code.");
    }
  }, [searchParams]);

  const resetAlerts = () => {
    setError(null);
    setInfo(null);
  };

  const resolveEmail = async (rawIdentifier: string): Promise<string> => {
    const res = await fetch("/api/auth/resolve-identifier", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: rawIdentifier.trim() }),
    });
    const data = await res.json();
    if (!res.ok || !data.email) {
      throw new Error(data.error || "Could not find an account with that nickname or email.");
    }
    return data.email;
  };

  const persistRememberPreference = (idValue: string) => {
    try {
      if (rememberMe) {
        localStorage.setItem(REMEMBER_KEY, idValue.trim());
        sessionStorage.removeItem("bestie_session_only");
      } else {
        localStorage.removeItem(REMEMBER_KEY);
        sessionStorage.setItem("bestie_session_only", "1");
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    resetAlerts();

    const cleanId = identifier.trim();
    if (!cleanId) {
      setError("Please enter your nickname or email.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    try {
      setLoading(true);
      const resolvedEmail = cleanId.includes("@") ? cleanId : await resolveEmail(cleanId);
      const supabase = createClient();

      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: resolvedEmail,
        password,
      });

      if (signInError) {
        if (signInError.message.toLowerCase().includes("email not confirmed")) {
          setPendingEmail(resolvedEmail);
          setMode("verify_signup");
          setInfo(`Your email isn't verified yet. Enter the 6-digit code sent to ${resolvedEmail}.`);
          return;
        }
        throw signInError;
      }

      persistRememberPreference(cleanId);
      router.push("/");
      router.refresh();
    } catch (err: any) {
      setError(err?.message || "Sign in failed. Check your nickname and password.");
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetAlerts();

    const cleanNick = nickname.trim();
    const cleanEmail = email.trim();

    if (!cleanNick || !/^[a-zA-Z0-9_.-]{2,24}$/.test(cleanNick)) {
      setError("Nickname must be 2–24 characters (letters, numbers, _, ., -).");
      return;
    }
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters long.");
      return;
    }

    try {
      setLoading(true);

      // 1. Check nickname availability first
      const availRes = await fetch(
        `/api/auth/resolve-identifier?username=${encodeURIComponent(cleanNick)}`
      );
      const availData = await availRes.json();
      if (!availRes.ok || !availData.available) {
        throw new Error(availData.error || "That nickname is already taken. Pick another one.");
      }

      // 2. Sign up directly with email + password + nickname metadata (no redirect required)
      const supabase = createClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            username: cleanNick,
            nickname: cleanNick,
          },
        },
      });

      if (signUpError) throw signUpError;

      // 3. If email confirmation is disabled, user gets an immediate session!
      if (data.session) {
        await fetch("/api/auth/register-profile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: cleanNick }),
        });
        persistRememberPreference(cleanNick);
        router.push("/");
        router.refresh();
        return;
      }

      // 4. If email confirmation is enabled, verify with 6-digit code in-page (no localhost redirect!)
      setPendingEmail(cleanEmail);
      setPendingNickname(cleanNick);
      setOtpCode("");
      setMode("verify_signup");
      setInfo(
        `Account created! Enter the 6-digit confirmation code sent to ${cleanEmail} (no link redirect needed).`
      );
    } catch (err: any) {
      setError(err?.message || "Could not create account.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySignupOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetAlerts();

    const code = otpCode.trim();
    if (!code) {
      setError("Enter the 6-digit code from your email.");
      return;
    }

    try {
      setLoading(true);
      const supabase = createClient();
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email: pendingEmail,
        token: code,
        type: "signup",
      });

      if (verifyError) throw verifyError;

      if (pendingNickname) {
        await fetch("/api/auth/register-profile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: pendingNickname }),
        });
      }

      persistRememberPreference(pendingNickname || pendingEmail);
      router.push("/");
      router.refresh();
    } catch (err: any) {
      setError(err?.message || "Invalid or expired code. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendSignupCode = async () => {
    resetAlerts();
    if (!pendingEmail) return;
    try {
      setLoading(true);
      const supabase = createClient();
      const { error: resendErr } = await supabase.auth.resend({
        type: "signup",
        email: pendingEmail,
      });
      if (resendErr) throw resendErr;
      setInfo(`New verification code sent to ${pendingEmail}.`);
    } catch (err: any) {
      setError(err?.message || "Failed to resend code.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetAlerts();

    const cleanId = identifier.trim();
    if (!cleanId) {
      setError("Enter your nickname or email to reset your password.");
      return;
    }

    try {
      setLoading(true);
      const resolvedEmail = cleanId.includes("@") ? cleanId : await resolveEmail(cleanId);
      const supabase = createClient();

      const redirectUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/auth/callback?next=/set-password`
          : undefined;

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(resolvedEmail, {
        redirectTo: redirectUrl,
      });
      if (resetError) throw resetError;

      setPendingEmail(resolvedEmail);
      setOtpCode("");
      setPassword("");
      setConfirmPassword("");
      setMode("reset_otp");
      setInfo(
        `We sent a password reset code to ${resolvedEmail}. Enter the 6-digit code and your new password below.`
      );
    } catch (err: any) {
      setError(err?.message || "Could not send password reset email.");
    } finally {
      setLoading(false);
    }
  };

  const handleCompletePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    resetAlerts();

    if (!otpCode.trim()) {
      setError("Enter the 6-digit reset code from your email.");
      return;
    }
    if (password.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    try {
      setLoading(true);
      const supabase = createClient();
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: pendingEmail,
        token: otpCode.trim(),
        type: "recovery",
      });
      if (verifyErr) throw verifyErr;

      const { error: updateErr } = await supabase.auth.updateUser({
        password,
      });
      if (updateErr) throw updateErr;

      setMode("signin");
      setPassword("");
      setConfirmPassword("");
      setOtpCode("");
      setInfo("Password updated! You can now sign in with your nickname and new password.");
    } catch (err: any) {
      setError(err?.message || "Invalid or expired reset code.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-[#0f172a] via-[#131c31] to-[#0d2426] p-4 font-sans text-zinc-100"
      style={{
        backgroundImage:
          "radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.14), transparent 45%), radial-gradient(circle at 80% 80%, rgba(99, 102, 241, 0.16), transparent 45%)",
      }}
    >
      <div className="w-full max-w-md rounded-3xl bg-white/[0.05] border border-white/10 backdrop-blur-xl p-7 shadow-2xl space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 flex items-center justify-center mx-auto shadow-lg shadow-emerald-950/50">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Bestie AI</h1>
          <p className="text-xs text-zinc-400">
            {mode === "signin" && "Sign in with your nickname & password on any device"}
            {mode === "signup" && "Create your account with a nickname, email & password"}
            {mode === "verify_signup" && "Enter the 6-digit code sent to your email"}
            {mode === "forgot" && "Recover your account via email"}
            {mode === "reset_otp" && "Enter your reset code and choose a new password"}
          </p>
        </div>

        {/* Mode Toggle for Sign In / Create Account */}
        {(mode === "signin" || mode === "signup") && (
          <div className="grid grid-cols-2 p-1 rounded-2xl bg-black/30 border border-white/5">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                resetAlerts();
              }}
              className={`py-2 rounded-xl text-xs font-semibold transition-all ${
                mode === "signin"
                  ? "bg-white/10 text-white shadow"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                resetAlerts();
              }}
              className={`py-2 rounded-xl text-xs font-semibold transition-all ${
                mode === "signup"
                  ? "bg-white/10 text-white shadow"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        {/* Alerts */}
        {error && (
          <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {info && (
          <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{info}</span>
          </div>
        )}

        {/* SIGN IN FORM */}
        {mode === "signin" && (
          <form onSubmit={handleSignIn} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">
                Nickname or Email
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="your_nickname or you@example.com"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between pl-1 pr-1">
                <label className="text-xs font-medium text-zinc-300">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setMode("forgot");
                    resetAlerts();
                  }}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 transition-colors"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none pl-1">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="rounded border-white/20 bg-black/40 text-emerald-500 focus:ring-emerald-500"
              />
              <span>Remember me on this device</span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-sm font-semibold shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* SIGN UP FORM */}
        {mode === "signup" && (
          <form onSubmit={handleSignUp} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">
                Nickname (Username)
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="e.g. oscar_vibe"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none pl-1">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="rounded border-white/20 bg-black/40 text-emerald-500 focus:ring-emerald-500"
              />
              <span>Remember me on this device</span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-sm font-semibold shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Create Account</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* IN-PAGE SIGNUP OTP VERIFICATION (NO REDIRECT NEEDED) */}
        {mode === "verify_signup" && (
          <form onSubmit={handleVerifySignupOtp} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">
                6-Digit Verification Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm tracking-widest text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-sm font-semibold shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Verify &amp; Enter Bestie AI</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
              <button
                type="button"
                onClick={handleResendSignupCode}
                disabled={loading}
                className="text-emerald-400 hover:text-emerald-300"
              >
                Resend code
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("signin");
                  resetAlerts();
                }}
                className="flex items-center gap-1 hover:text-zinc-200"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </div>
          </form>
        )}

        {/* FORGOT PASSWORD — STEP 1 */}
        {mode === "forgot" && (
          <form onSubmit={handleForgotPassword} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">
                Nickname or Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="your_nickname or you@example.com"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-sm font-semibold shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Send Recovery Code</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setMode("signin");
                resetAlerts();
              }}
              className="w-full flex items-center justify-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 pt-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Sign In
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD — STEP 2 (IN-PAGE OTP + NEW PASSWORD) */}
        {mode === "reset_otp" && (
          <form onSubmit={handleCompletePasswordReset} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">
                6-Digit Recovery Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm tracking-widest text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">New Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 pl-1">
                Confirm New Password
              </label>
              <div className="relative">
                <CheckCircle2 className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full bg-black/30 border border-white/10 focus:border-emerald-400/60 rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-sm font-semibold shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Reset Password</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setMode("signin");
                resetAlerts();
              }}
              className="w-full flex items-center justify-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 pt-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Sign In
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full flex items-center justify-center bg-[#0f172a] text-zinc-400 text-sm">
          Loading...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
