import { NextRequest, NextResponse } from "next/server";
import { APP_VERSION, APP_NAME, APP_BRAND, RELEASE_NOTES } from "@/lib/version";
import { CANDIDATE_MODELS, getGeminiApiKeys, getGenAIClients } from "@/lib/brain/sentiment";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const wantDiag = req.nextUrl.searchParams.get("diag") === "1";

  let diag: Record<string, any> | undefined;
  if (wantDiag) {
    const keys = getGeminiApiKeys();
    const envNamesPresent = [
      "GEMINI_API_KEYS",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      ...Array.from({ length: 10 }, (_, i) => `GEMINI_API_KEY_${i + 1}`),
    ].filter((name) => Boolean(process.env[name]?.trim()));

    const clients = getGenAIClients();
    const checks: Array<{
      model: string;
      keyIndex: number;
      ok: boolean;
      latencyMs: number;
      status?: number | string;
      error?: string;
    }> = [];

    for (const model of CANDIDATE_MODELS) {
      for (let i = 0; i < clients.length; i++) {
        const t0 = Date.now();
        try {
          const r = await clients[i].models.generateContent({
            model,
            contents: "reply OK",
            config: { abortSignal: AbortSignal.timeout(8000) },
          });
          checks.push({
            model,
            keyIndex: i + 1,
            ok: Boolean(r.text?.trim()),
            latencyMs: Date.now() - t0,
          });
        } catch (e: any) {
          checks.push({
            model,
            keyIndex: i + 1,
            ok: false,
            latencyMs: Date.now() - t0,
            status: e?.status || e?.code || e?.name || "ERR",
            error: String(e?.message || "unknown").slice(0, 140),
          });
        }
      }
    }

    diag = {
      keyCount: keys.length,
      envNamesPresent,
      candidateModels: CANDIDATE_MODELS,
      checks,
    };
  }

  return NextResponse.json(
    {
      version: APP_VERSION,
      name: APP_NAME,
      brand: APP_BRAND,
      notes: RELEASE_NOTES,
      ...(diag ? { diag } : {}),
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
