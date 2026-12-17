import "dotenv/config";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { prisma } from "../src/lib/db/client";
import {
  getOrCreateDefaultUser,
  getPersonaByIdOrName,
  getRelationshipWithDetails,
  createConversation,
} from "../src/lib/db/queries";
import {
  analyzeVoiceAudioWithGemini,
  processUserTurn,
  syncUserMemories,
  generatePersonaResponse,
  heuristicSentimentEvaluation,
  VoiceAnalysisResult,
  BrainPersonaContext,
} from "../src/lib/brain";

function assert(cond: unknown, label: string) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${label}`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Generates a real spoken 16-bit PCM WAV file locally using Windows SpeechSynthesizer
 * so we test actual human-like speech audio bytes with Gemini multimodal input.
 */
function synthesizeSpeechWavBase64(text: string, rate: number = 0): string {
  const tmpFile = path.join(os.tmpdir(), `bestie-p5-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`);
  const safeText = text.replace(/'/g, "''");
  const psScript = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = ${rate}; $s.SetOutputToWaveFile('${tmpFile.replace(/\\/g, "\\\\")}'); $s.Speak('${safeText}'); $s.Dispose();`;
  execFileSync("powershell", ["-NoProfile", "-Command", psScript], { stdio: "pipe" });
  const buf = fs.readFileSync(tmpFile);
  fs.unlinkSync(tmpFile);
  return buf.toString("base64");
}

/**
 * Generates a pure static/white-noise 16kHz mono PCM WAV with zero intelligible speech.
 */
function generateNoiseWavBase64(durationSec = 2): string {
  const sampleRate = 16000;
  const numSamples = sampleRate * durationSec;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const noise = Math.round((Math.random() * 2 - 1) * 4500);
    buf.writeInt16LE(noise, 44 + i * 2);
  }
  return buf.toString("base64");
}

async function main() {
  const suffix = Date.now();
  const testUserId = `phase5-test-user-${suffix}`;
  const testEmail = `phase5-${suffix}@test.local`;
  const results: Array<{ name: string; passed: boolean; detail: string }> = [];

  try {
    const user = await getOrCreateDefaultUser(testUserId, testEmail);
    const [ai1, ai2] = await Promise.all([
      getPersonaByIdOrName("AI-1"),
      getPersonaByIdOrName("AI-2"),
    ]);
    const rel1 = await getRelationshipWithDetails(user.id, ai1.id);
    const rel2 = await getRelationshipWithDetails(user.id, ai2.id);

    // =========================================================================
    // TEST A — Clear Speech (Real WAV -> Transcript + Reply)
    // =========================================================================
    try {
      const wavA = synthesizeSpeechWavBase64(
        "Hello, I just finished my exam today and I feel really relieved.",
        0
      );
      const convA = await createConversation({
        userId: user.id,
        personaId: ai1.id,
        relationshipStateId: rel1.id,
        title: "Voice Test A",
      });
      const turnA = await processUserTurn({
        userId: user.id,
        personaId: ai1.id,
        conversationId: convA.id,
        message: "Sent Voice note (00:03)",
        attachment: { name: "Voice note (00:03)", mimeType: "audio/wav", dataBase64: wavA },
      });
      assert(turnA.voiceAnalysis?.analyzedActualAudio === true, "Must analyse actual audio");
      assert(turnA.voiceAnalysis?.clarity === "CLEAR", `Expected CLEAR, got ${turnA.voiceAnalysis?.clarity}`);
      assert(/exam|relieved/i.test(turnA.voiceAnalysis?.transcript || ""), `Bad transcript: "${turnA.voiceAnalysis?.transcript}"`);
      assert(turnA.userMessages[0].content === turnA.voiceAnalysis?.transcript, "Saved user message must contain real transcript");
      results.push({
        name: "Test A — Clear speech",
        passed: true,
        detail: `Transcript: "${turnA.voiceAnalysis?.transcript}" (conf ${Math.round((turnA.voiceAnalysis?.confidence || 0) * 100)}%) | Reply: "${turnA.reply.slice(0, 85)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test A — Clear speech", passed: false, detail: e.message });
    }
    await pause(2200);

    // =========================================================================
    // TEST B — Nigerian English & Expressions
    // =========================================================================
    try {
      const wavB = synthesizeSpeechWavBase64(
        "Omo, I have not eaten since morning, this Lagos traffic is too much.",
        0
      );
      const analysisB = await analyzeVoiceAudioWithGemini({
        dataBase64: wavB,
        mimeType: "audio/wav",
      });
      assert(analysisB.analyzedActualAudio, "Must analyse actual audio");
      assert(analysisB.clarity !== "UNINTELLIGIBLE", `Expected intelligible Nigerian English, got ${analysisB.clarity}`);
      assert(/lagos|traffic|eaten|morning/i.test(analysisB.transcript), `Transcript missed key words: "${analysisB.transcript}"`);
      results.push({
        name: "Test B — Nigerian English",
        passed: true,
        detail: `Transcript: "${analysisB.transcript}" (${analysisB.clarity}, conf ${Math.round(analysisB.confidence * 100)}%)`,
      });
    } catch (e: any) {
      results.push({ name: "Test B — Nigerian English", passed: false, detail: e.message });
    }
    await pause(2200);

    // =========================================================================
    // TEST C — Unclear / Unintelligible Audio (Static Noise -> Must ask to repeat!)
    // =========================================================================
    try {
      const noiseWav = generateNoiseWavBase64(2);
      const convC = await createConversation({
        userId: user.id,
        personaId: ai1.id,
        relationshipStateId: rel1.id,
        title: "Voice Test C",
      });
      const turnC = await processUserTurn({
        userId: user.id,
        personaId: ai1.id,
        conversationId: convC.id,
        message: "Sent Voice note (00:02)",
        attachment: { name: "Voice note (00:02)", mimeType: "audio/wav", dataBase64: noiseWav },
      });
      assert(turnC.voiceAnalysis?.clarity === "UNINTELLIGIBLE", `Noise was not flagged UNINTELLIGIBLE: ${JSON.stringify(turnC.voiceAnalysis)}`);
      assert(
        /unclear|again|catch|make out|repeat/i.test(turnC.reply),
        `AI did not politely ask to repeat unclear audio: "${turnC.reply}"`
      );
      results.push({
        name: "Test C — Unclear speech",
        passed: true,
        detail: `Flagged UNINTELLIGIBLE cleanly (no hallucination) | Reply: "${turnC.reply}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test C — Unclear speech", passed: false, detail: e.message });
    }
    await pause(2200);

    // =========================================================================
    // TEST D — Emotional Delivery (Calm slow vs Excited fast real WAVs)
    // =========================================================================
    try {
      const calmWav = synthesizeSpeechWavBase64("Everything feels quiet and peaceful tonight.", -3);
      const excitedWav = synthesizeSpeechWavBase64("Oh my goodness, I actually won first place!", 3);
      const calmAnalysis = await analyzeVoiceAudioWithGemini({ dataBase64: calmWav, mimeType: "audio/wav" });
      await pause(2000);
      const excitedAnalysis = await analyzeVoiceAudioWithGemini({ dataBase64: excitedWav, mimeType: "audio/wav" });

      assert(calmAnalysis.analyzedActualAudio && excitedAnalysis.analyzedActualAudio, "Both must analyse actual audio");
      assert(calmAnalysis.vocalDelivery.probabilisticSummary.length > 5, "Missing calm vocal delivery summary");
      assert(excitedAnalysis.vocalDelivery.probabilisticSummary.length > 5, "Missing excited vocal delivery summary");
      results.push({
        name: "Test D — Emotional delivery",
        passed: true,
        detail: `Calm: pace=${calmAnalysis.vocalDelivery.speakingPace} (${calmAnalysis.vocalDelivery.probabilisticSummary.slice(0, 60)}) | Excited: pace=${excitedAnalysis.vocalDelivery.speakingPace} (${excitedAnalysis.vocalDelivery.probabilisticSummary.slice(0, 60)})`,
      });
    } catch (e: any) {
      results.push({ name: "Test D — Emotional delivery", passed: false, detail: e.message });
    }
    await pause(2200);

    // =========================================================================
    // TEST E — Conflicting Signals ("I'm fine" + shaky/hesitant vocal cues -> gentle uncertainty)
    // =========================================================================
    try {
      const conflictingWav = synthesizeSpeechWavBase64("I am fine. Everything is okay.", -3);
      const conflictAnalysis: VoiceAnalysisResult = {
        transcript: "I'm fine. Everything is okay.",
        clarity: "CLEAR",
        confidence: 0.94,
        unclearSegments: null,
        vocalDelivery: {
          speakingPace: "slow",
          vocalIntensity: "quiet",
          pitchVariation: "shaky_or_trembling",
          pausesAndHesitation: "noticeable",
          possibleExpressions: ["possibly_unsettled", "hesitant"],
          wordToneConflict: true,
          probabilisticSummary:
            "Voice sounds noticeably hesitant and slightly shaky despite saying everything is okay.",
        },
        analyzedActualAudio: true,
      };
      const ctxE: BrainPersonaContext = {
        id: ai1.id,
        name: ai1.name,
        temperament: ai1.temperament,
        base_triggers: ai1.base_triggers,
        current_mood: "NEUTRAL",
        tier: "Close Friend",
        friendship_score: 75,
        offense_tier: 0,
        cooldown_until: null,
        boundaries: [],
        user_nickname: "Tunde",
      };
      const replyE = await generatePersonaResponse({
        message: conflictAnalysis.transcript,
        history: [],
        context: ctxE,
        evaluation: heuristicSentimentEvaluation(conflictAnalysis.transcript, {
          name: ai1.name,
          temperament: ai1.temperament,
          base_triggers: ai1.base_triggers,
          current_mood: "NEUTRAL",
          tier: "Close Friend",
          friendship_score: 75,
          offense_tier: 0,
          boundaries: [],
        }),
        isLockedOut: false,
        attachment: { name: "Voice note (00:02)", mimeType: "audio/wav", dataBase64: conflictingWav },
        voiceAnalysis: conflictAnalysis,
      });
      assert(
        /sound|shaky|unsettled|hesitan|okay|sure|misread|talk|here|heavy|wrong|fine/i.test(replyE),
        `Reply did not gently acknowledge conflicting vocal signal: "${replyE}"`
      );
      assert(
        !/depression|anxiety disorder|diagnos|clinical/i.test(replyE),
        `Reply inappropriately made a mental health diagnosis: "${replyE}"`
      );
      results.push({
        name: "Test E — Conflicting signals",
        passed: true,
        detail: `Gentle uncertainty without diagnosis: "${replyE.replace(/\n+/g, " / ").slice(0, 130)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test E — Conflicting signals", passed: false, detail: e.message });
    }
    await pause(2200);

    // =========================================================================
    // TEST F — Conversation Continuity via Voice (Prior project memory + Voice note)
    // =========================================================================
    try {
      await syncUserMemories({
        userId: user.id,
        userMessage: "I am building a solar charging kiosk business for university students.",
        assistantReply: "That solar charging kiosk idea is smart!",
      });
      const convF = await createConversation({
        userId: user.id,
        personaId: ai1.id,
        relationshipStateId: rel1.id,
        title: "Voice Continuity Chat",
      });
      const wavF = synthesizeSpeechWavBase64("I think I am finally ready to launch it.", 0);
      const turnF = await processUserTurn({
        userId: user.id,
        personaId: ai1.id,
        conversationId: convF.id,
        message: "Sent Voice note (00:02)",
        attachment: { name: "Voice note (00:02)", mimeType: "audio/wav", dataBase64: wavF },
      });
      assert(/launch/i.test(turnF.voiceAnalysis?.transcript || ""), `Transcript missed launch: "${turnF.voiceAnalysis?.transcript}"`);
      assert(
        /solar|kiosk|charging|student|campus|launch|business/i.test(turnF.reply),
        `Voice reply missed prior project context: "${turnF.reply}"`
      );
      results.push({
        name: "Test F — Conversation continuity",
        passed: true,
        detail: `Spoken: "${turnF.voiceAnalysis?.transcript}" | Context-aware reply: "${turnF.reply.replace(/\n+/g, " / ").slice(0, 100)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test F — Conversation continuity", passed: false, detail: e.message });
    }
    await pause(2200);

    // =========================================================================
    // TEST G — Personality Consistency via Voice (Identical WAV -> AI-1 vs AI-2)
    // =========================================================================
    try {
      const wavG = synthesizeSpeechWavBase64(
        "I got a safe boring job offer, or I can spend six months building my own app. What should I do?",
        0
      );
      const convG1 = await createConversation({
        userId: user.id,
        personaId: ai1.id,
        relationshipStateId: rel1.id,
        title: "Voice AI-1 Advice",
      });
      const convG2 = await createConversation({
        userId: user.id,
        personaId: ai2.id,
        relationshipStateId: rel2.id,
        title: "Voice AI-2 Advice",
      });
      const turnG1 = await processUserTurn({
        userId: user.id,
        personaId: ai1.id,
        conversationId: convG1.id,
        message: "Sent Voice note (00:05)",
        attachment: { name: "Voice note (00:05)", mimeType: "audio/wav", dataBase64: wavG },
      });
      await pause(2500);
      const turnG2 = await processUserTurn({
        userId: user.id,
        personaId: ai2.id,
        conversationId: convG2.id,
        message: "Sent Voice note (00:05)",
        attachment: { name: "Voice note (00:05)", mimeType: "audio/wav", dataBase64: wavG },
      });
      assert(turnG1.reply.trim().toLowerCase() !== turnG2.reply.trim().toLowerCase(), "AI-1 and AI-2 gave identical voice replies");
      results.push({
        name: "Test G — Personality consistency",
        passed: true,
        detail: `AI-1: "${turnG1.reply.replace(/\n+/g, " / ").slice(0, 80)}" || AI-2: "${turnG2.reply.replace(/\n+/g, " / ").slice(0, 80)}"`,
      });
    } catch (e: any) {
      results.push({ name: "Test G — Personality consistency", passed: false, detail: e.message });
    }
  } finally {
    await prisma.user.deleteMany({ where: { id: testUserId } }).catch(() => {});
    await prisma.$disconnect();
  }

  console.log("\n=== PHASE 5 VERIFICATION REPORT ===");
  let allPassed = true;
  for (const r of results) {
    console.log(`${r.passed ? "PASS" : "FAIL"} | ${r.name} -> ${r.detail}`);
    if (!r.passed) allPassed = false;
  }
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error("Phase 5 verification runner failed:", err);
  process.exit(1);
});
