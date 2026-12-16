import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { ensureUserInitialized } from "@/lib/db/queries";

export async function createClient() {
  const cookieStore = await cookies();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

  return createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Called from a Server Component where setting cookies is ignored;
          // session refresh is handled by src/middleware.ts.
        }
      },
    },
  });
}

/**
 * Resolves the authenticated Supabase user on the server and ensures
 * their Prisma User, RelationshipState (Stranger, score 10), and DynamicBoundary
 * records are initialized for AI-1 and AI-2.
 */
export async function getAuthenticatedAppUser(options?: { skipInit?: boolean }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  if (!options?.skipInit) {
    const metaUsername =
      (typeof user.user_metadata?.username === "string" && user.user_metadata.username) ||
      (typeof user.user_metadata?.nickname === "string" && user.user_metadata.nickname) ||
      null;

    await ensureUserInitialized(user.id, user.email, metaUsername);
  }
  return user;
}
