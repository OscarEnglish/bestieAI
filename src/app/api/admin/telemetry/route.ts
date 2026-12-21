import { NextResponse } from "next/server";
import { getAdminTelemetryData } from "@/lib/db/queries";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { isAuthorizedAdminEmail } from "@/lib/security/authGuards";

/**
 * Sector 3 — API Gateways: Admin Telemetry Endpoint
 * Restricted to authenticated administrator (fails closed if ADMIN_EMAIL is unset).
 */
export async function GET() {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!isAuthorizedAdminEmail(authUser.email)) {
      return NextResponse.json({ error: "Forbidden: Admin access only" }, { status: 403 });
    }

    const data = await getAdminTelemetryData(authUser.id);
    return NextResponse.json(data, { status: 200 });
  } catch (error: any) {
    console.error("Error in /api/admin/telemetry GET:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load admin telemetry" },
      { status: 500 }
    );
  }
}
