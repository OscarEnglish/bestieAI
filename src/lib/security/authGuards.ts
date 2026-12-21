import { getAuthenticatedAppUser } from "@/lib/supabase/server";

export interface MinimalAuthUser {
  id: string;
  email?: string | null;
}

/**
 * Fail-closed administrator check:
 * Returns true ONLY when ADMIN_EMAIL is configured (non-empty) and matches
 * the authenticated user's email (trimmed, case-insensitive).
 */
export function isAuthorizedAdminEmail(
  userEmail?: string | null,
  configuredAdminEmail: string | undefined = process.env.ADMIN_EMAIL
): boolean {
  const adminEmail = configuredAdminEmail?.trim().toLowerCase();
  const normalizedUserEmail = userEmail?.trim().toLowerCase();
  if (!adminEmail || !normalizedUserEmail) {
    return false;
  }
  return normalizedUserEmail === adminEmail;
}

/**
 * Evaluates authenticated administrator access for protected endpoints.
 * Fails closed (401 if unauthenticated, 403 if non-admin or ADMIN_EMAIL unset).
 */
export async function evaluateAdminAccess(
  resolveUser: () => Promise<MinimalAuthUser | null> = () => getAuthenticatedAppUser()
): Promise<
  | { ok: true; user: MinimalAuthUser }
  | { ok: false; status: 401 | 403; error: string }
> {
  let user: MinimalAuthUser | null = null;
  try {
    user = await resolveUser();
  } catch {
    user = null;
  }
  if (!user) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  if (!isAuthorizedAdminEmail(user.email)) {
    return { ok: false, status: 403, error: "Forbidden: Admin access only" };
  }
  return { ok: true, user };
}

/**
 * Evaluates CRON_SECRET Bearer authorization.
 * Fails closed when CRON_SECRET is missing/empty (503) or header mismatches (401).
 */
export function evaluateCronAuthorization(
  authHeader: string | null,
  configuredCronSecret: string | undefined = process.env.CRON_SECRET
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const cronSecret = configuredCronSecret?.trim();
  if (!cronSecret) {
    return { ok: false, status: 503, error: "Cron endpoint disabled: CRON_SECRET not configured" };
  }
  if (authHeader !== `Bearer ${cronSecret}`) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  return { ok: true };
}

/**
 * Returns true only in isolated local development (never in production or on Vercel).
 */
export function isLocalDevEnvironment(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (env.NODE_ENV === "production") return false;
  if (env.VERCEL === "1" || env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview") {
    return false;
  }
  return true;
}
