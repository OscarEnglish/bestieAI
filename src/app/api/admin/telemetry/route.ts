import { NextResponse } from "next/server";
import { getAdminTelemetryData } from "@/lib/db/queries";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";

/**
 * Sector 3 — API Gateways: Admin Telemetry Endpoint
 * Restricted to authenticated user (and ADMIN_EMAIL if configured).
 */
export async function GET() {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (adminEmail && authUser.email?.toLowerCase() !== adminEmail) {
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
