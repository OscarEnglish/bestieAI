import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { getFastTurnContext, saveMessage } from "@/lib/db/queries";
import { BESTIE_SYSTEM_PROMPT } from "@/lib/brain/bestiePrompt";
import { normalizeCallTone } from "@/lib/voice/callTone";
import {
  CANDIDATE_MODELS,
  getGenAIClients,
  isQuotaError,
  QuotaExhaustedError,
  extractRetryDelayMs,
} from "@/lib/brain/sentiment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser({ skipInit: true });
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
    }

    const audioFile = formData.get("audio");
    const personaId = typeof formData.get("personaId") === "string" ? String(formData.get("personaId")) : undefined;
    const conversationId =
      typeof formData.get("conversationId") === "string" ? String(formData.get("conversationId")) : null;

    if (!(audioFile instanceof Blob) || audioFile.size < 400) {
      return NextResponse.json({ transcript: "", reply: "" }, { status: 200 });
    }

    const metaUsername =
      (typeof authUser.user_metadata?.username === "string" && authUser.user_metadata.username) ||
      (typeof authUser.user_metadata?.nickname === "string" && authUser.user_metadata.nickname) ||
      null;

    const { user, persona, relationship, conversation } = await getFastTurnContext(
      authUser.id,
      personaId,
      authUser.email,
      metaUsername,
      conversationId
    );

    const recentLines = (relationship.messages || [])
      .slice(-8)
      .map((m: { role: string; content: string }) => {
        const who = m.role === "user" ? relationship.user_nickname || user.username || "User" : persona.name;
        return `${who}: ${m.content}`;
      })
      .join("\n");

    const arrayBuf = await audioFile.arrayBuffer();
    const audioBase64 = Buffer.from(arrayBuf).toString("base64");
    const mimeType = audioFile.type && audioFile.type.startsWith("audio/") ? audioFile.type : "audio/wav";

    const clients = getGenAIClients();
    if (clients.length === 0) {
      return NextResponse.json({ error: "No Gemini API key configured" }, { status: 503 });
    }

    const userNickname = relationship.user_nickname || user.username || user.name || "bestie";
    const systemPrompt = [
      BESTIE_SYSTEM_PROMPT,
      `Persona name: ${persona.name}. User's name/nickname: ${userNickname}.`,
      "You are on a LIVE VOICE CALL with the user.",
      "Listen carefully to the audio clip (including Nigerian English, Nigerian Pidgin, UK/US English, slang, and casual phrasing).",
      "1) Transcribe ONLY the exact words you clearly hear in `transcript`. NEVER guess, hallucinate, or invent words from recent chat history if the audio is unclear.",
      "2) If the audio is only silence, breathing, or background noise with no clear speech, set `transcript` and `reply` to \"\", `tone` to \"neutral\", and `end_call` to false.",
      "3) If the user clearly tried to speak but the words are too muffled/unclear to be sure, set `transcript` to \"(unclear audio)\" and reply naturally like \"Sorry, you broke up a bit — say that again?\" (do NOT pretend you understood).",
      "4) Otherwise, write your spoken `reply` as their bestie: natural, expressive (you can start with natural cues like 'Haha,', 'Hmm,', 'Ahh,', 'Omo,' when fitting), 1 to 2 short spoken sentences max (~25 words), NO lists, NO markdown, NO emojis.",
      "5) Pick the best vocal `tone` from: \"happy\", \"laughing\", \"thinking\", \"sad\", \"angry\", \"serious\", \"neutral\".",
      "6) Set `end_call` to true ONLY if the user clearly asks to cut/end the call, hang up, or says goodbye to end the call (in that case, give a quick natural goodbye in `reply`).",
      "Return ONLY valid JSON: {\"transcript\": \"...\", \"reply\": \"...\", \"tone\": \"...\", \"end_call\": false}",
    ].join("\n\n");

    let parsed: { transcript?: string; reply?: string; tone?: string; end_call?: boolean } | null = null;
    let sawQuota = false;
    let maxRetryMs = 0;

    for (const model of CANDIDATE_MODELS) {
      for (const client of clients) {
        try {
          const response = await client.models.generateContent({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: recentLines
                      ? `Recent chat:\n${recentLines}\n\nNow listen to the user's voice clip and respond in JSON:`
                      : "Listen to the user's voice clip and respond in JSON:",
                  },
                  {
                    inlineData: {
                      mimeType,
                      data: audioBase64,
                    },
                  },
                ],
              },
            ],
            config: {
              systemInstruction: systemPrompt,
              responseMimeType: "application/json",
              temperature: 0.7,
              maxOutputTokens: 220,
              abortSignal: AbortSignal.timeout(12000),
            },
          });

          const raw = (response.text || "").trim();
          if (!raw) continue;
          const jsonCandidate = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
          parsed = JSON.parse(jsonCandidate);
          break;
        } catch (err: any) {
          if (isQuotaError(err)) {
            sawQuota = true;
            const r = extractRetryDelayMs(err);
            if (r && r > maxRetryMs) maxRetryMs = r;
          }
        }
      }
      if (parsed) break;
    }

    if (!parsed) {
      if (sawQuota) {
        const renewAt = new Date(Date.now() + (maxRetryMs || 60 * 60 * 1000));
        throw new QuotaExhaustedError(renewAt);
      }
      return NextResponse.json({ error: "Could not process voice audio" }, { status: 502 });
    }

    const transcript = typeof parsed.transcript === "string" ? parsed.transcript.trim() : "";
    const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
    const tone = normalizeCallTone(parsed.tone);
    const end_call = Boolean(parsed.end_call);

    if (transcript && reply) {
      await Promise.all([
        saveMessage({
          conversationId: conversation.id,
          relationshipStateId: relationship.id,
          userId: user.id,
          personaId: persona.id,
          role: "user",
          content: transcript,
        }),
        saveMessage({
          conversationId: conversation.id,
          relationshipStateId: relationship.id,
          userId: user.id,
          personaId: persona.id,
          role: "assistant",
          content: reply,
        }),
      ]).catch((e) => console.warn("[/api/voice-turn] saveMessage warning:", e));
    }

    return NextResponse.json({
      transcript,
      reply,
      tone,
      end_call,
      conversationId: conversation.id,
    });
  } catch (error: any) {
    if (error?.name === "QuotaExhaustedError") {
      return NextResponse.json(
        {
          error: "Free-tier quota finished.",
          quota_exhausted: true,
          renew_at: error.renewAt,
        },
        { status: 429 }
      );
    }
    console.error("Error in /api/voice-turn POST:", error);
    return NextResponse.json({ error: error?.message || "Voice turn failed" }, { status: 500 });
  }
}
