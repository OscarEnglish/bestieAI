import { NextResponse } from "next/server";
import { APP_VERSION, APP_NAME, APP_BRAND, RELEASE_NOTES } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      version: APP_VERSION,
      name: APP_NAME,
      brand: APP_BRAND,
      notes: RELEASE_NOTES,
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        Pragma: "no-cache",
        Expires: "0",
      },
    }
  );
}
