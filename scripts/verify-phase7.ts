import "dotenv/config";
import fs from "fs";
import path from "path";
import { prisma } from "../src/lib/db/client";
import {
  processUserTurn,
  prepareStreamingTurn,
  finalizeStreamingMessages,
  resolveMultimodalContext,
} from "../src/lib/brain";

const FIXTURE_DIR = path.join(process.cwd(), "scripts", "phase7-fixtures");
const TS = Date.now();
const USER_A_ID = `phase7-user-a-${TS}`;
const USER_B_ID = `phase7-user-b-${TS}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function loadPng(filename: string) {
  const buf = fs.readFileSync(path.join(FIXTURE_DIR, filename));
  return { name: filename, mimeType: "image/png", dataBase64: buf.toString("base64") };
}

function loadWav(filename: string) {
  const buf = fs.readFileSync(path.join(FIXTURE_DIR, filename));
  return { name: filename, mimeType: "audio/wav", dataBase64: buf.toString("base64") };
}

async function runStreamingTextTurn(params: {
  userId: string;
  personaId: string;
  conversationId: string;
  message: string;
}) {
  const prepared = await prepareStreamingTurn(params);
  let full = "";
  for await (const chunk of prepared.tokenStream) {
    full += chunk;
  }
  const finalized = await finalizeStreamingMessages({ prepared, fullReplyText: full });
  return { reply: finalized.cleanReply, conversationId: prepared.conversation.id };
}

interface TestOutcome {
  id: string;
  name: string;
  passed: boolean;
  details: string;
  preview: string;
}

async function main() {
  const results: TestOutcome[] = [];
  console.log(`\n=== PHASE 7 UNIFIED MULTIMODAL VERIFICATION (UserA: ${USER_A_ID}) ===\n`);

  try {
    await prisma.user.createMany({
      data: [
        { id: USER_A_ID, email: `${USER_A_ID}@test.local`, username: "UserA", name: "UserA", memoryEnabled: true },
        { id: USER_B_ID, email: `${USER_B_ID}@test.local`, username: "UserB", name: "UserB", memoryEnabled: true },
      ],
    });

    // TEST 1: Text -> Image -> Follow-up Text (streaming path)
    console.log("Test 1: Text -> Image -> Follow-up question...");
    const t1Text = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      message: "Hey, I'm trying to rent a flat in Yaba and the agent just sent me his pricing.",
    });
    const conv1 = t1Text.conversationId;
    await sleep(2000);

    const t1Img = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv1,
      message: "Here is what Agent Emeka sent me.",
      attachments: [loadPng("wa_agent_part1.png")],
    });
    await sleep(2000);

    const t1Followup = await runStreamingTextTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv1,
      message: "Wait, look at the screenshot again—how much did he say the service charge is?",
    });
    const pass1 = /300k|300,000|300\s*thousand/i.test(t1Followup.reply);
    results.push({
      id: "Test 1",
      name: "Text -> Image -> Follow-up question",
      passed: pass1,
      details: `conv=${conv1}, imageAnalyzed=${t1Img.visionAnalysis?.analyzedActualImages}, answered300k=${pass1}`,
      preview: t1Followup.reply.slice(0, 200),
    });
    await sleep(2200);

    // TEST 2: Image -> Voice question ("What do you think about what she said here?")
    console.log("Test 2: Image -> Voice question about it...");
    const conv2Rec = await prisma.conversation.create({
      data: {
        userId: USER_A_ID,
        personaId: (await prisma.persona.findFirst({ where: { name: "AI-1" } }))!.id,
        relationshipStateId: (await prisma.relationshipState.findFirst({ where: { userId: USER_A_ID } }))!.id,
        title: "Phase 7 Image-to-Voice",
      },
    });
    const t2Img = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv2Rec.id,
      message: "Sent wa_zainab_chat.png",
      attachments: [loadPng("wa_zainab_chat.png")],
    });
    await sleep(2200);

    const t2Voice = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv2Rec.id,
      message: "Sent Voice note (00:05)",
      attachment: loadWav("voice_q_about_screenshot.wav"),
    });
    const t2Low = t2Voice.reply.toLowerCase();
    const grounded2 = /zainab|birthday|dinner|7|9:30|traffic|bridge|stood up|text|voice note/i.test(t2Low);
    const pass2 = Boolean(
      t2Voice.voiceAnalysis?.analyzedActualAudio &&
        (t2Voice.multimodalContext?.referencedImageCount || 0) >= 1 &&
        grounded2
    );
    results.push({
      id: "Test 2",
      name: "Image -> Voice question about it",
      passed: pass2,
      details: `voiceTranscript="${t2Voice.voiceAnalysis?.transcript}", referencedImages=${t2Voice.multimodalContext?.referencedImageCount}, groundedInScreenshot=${grounded2}`,
      preview: t2Voice.reply.slice(0, 220),
    });
    await sleep(2200);

    // TEST 3: Voice -> Text follow-up referencing voice content
    console.log("Test 3: Voice -> Text referring to voice note...");
    const conv3Rec = await prisma.conversation.create({
      data: {
        userId: USER_A_ID,
        personaId: conv2Rec.personaId,
        relationshipStateId: conv2Rec.relationshipStateId,
        title: "Phase 7 Voice-to-Text",
      },
    });
    const t3Voice = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv3Rec.id,
      message: "Sent Voice note (00:06)",
      attachment: loadWav("voice_lagos_job.wav"),
    });
    await sleep(2200);

    const t3Text = await runStreamingTextTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv3Rec.id,
      message: "Based on my voice note earlier, what city and industry am I moving for?",
    });
    const pass3 = /lagos/i.test(t3Text.reply) && /fintech|software|tech/i.test(t3Text.reply);
    results.push({
      id: "Test 3",
      name: "Voice -> Text follow-up",
      passed: pass3,
      details: `voiceTranscript="${t3Voice.voiceAnalysis?.transcript}", recalledLagosAndFintech=${pass3}`,
      preview: t3Text.reply.slice(0, 200),
    });
    await sleep(2200);

    // TEST 4: Multiple WhatsApp screenshots -> Complete analysis
    console.log("Test 4: Multiple WhatsApp screenshots complete analysis...");
    const t4Multi = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv3Rec.id,
      message: "Analyze both of these WhatsApp screenshots with Agent Emeka together.",
      attachments: [loadPng("wa_agent_part1.png"), loadPng("wa_agent_part2.png")],
    });
    const pass4 = Boolean(
      t4Multi.visionAnalysis?.imageCount === 2 &&
        /2\.5|3\.3|yaba|emeka|friday|service charge/i.test(t4Multi.reply)
    );
    results.push({
      id: "Test 4",
      name: "Multiple WhatsApp screenshots",
      passed: pass4,
      details: `imageCount=${t4Multi.visionAnalysis?.imageCount}, clarity=${t4Multi.visionAnalysis?.clarity}`,
      preview: t4Multi.reply.slice(0, 220),
    });
    await sleep(2200);

    // TEST 5: Text + Images + Voice in ONE continuous conversation (continuing conv3Rec!)
    console.log("Test 5: Text + Voice + Images in one continuous conversation...");
    const t5Voice = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv3Rec.id,
      message: "Sent Voice note (00:06)",
      attachment: loadWav("voice_apartment_followup.wav"),
    });
    const pass5 = Boolean(
      t5Voice.voiceAnalysis?.analyzedActualAudio &&
        /two years|2 years|landlord|rent|upfront|yaba|3\.3|2\.5|million/i.test(t5Voice.reply)
    );
    results.push({
      id: "Test 5",
      name: "Text + Voice + Images unified thread",
      passed: pass5,
      details: `voiceTranscript="${t5Voice.voiceAnalysis?.transcript}", referencedImages=${t5Voice.multimodalContext?.referencedImageCount}, unifiedReply=${pass5}`,
      preview: t5Voice.reply.slice(0, 220),
    });
    await sleep(2200);

    // TEST 6: Switch between AI-1 and AI-2 on the same multimodal scenario
    console.log("Test 6: Switch between AI-1 and AI-2 (distinct identities, grounded facts)...");
    const t6AI2 = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-2",
      message: "What do you think about what Zainab said here?",
      attachments: [loadPng("wa_zainab_chat.png")],
    });
    const grounded6 = /zainab|birthday|dinner|7|9:30|traffic|bridge|text|stood up/i.test(t6AI2.reply);
    const distinct6 = t6AI2.reply.trim() !== t2Img.reply.trim();
    const pass6 = Boolean(t6AI2.visionAnalysis?.analyzedActualImages && grounded6 && distinct6);
    results.push({
      id: "Test 6",
      name: "AI-1 vs AI-2 distinct multimodal identities",
      passed: pass6,
      details: `AI-2 grounded=${grounded6}, distinctFromAI1=${distinct6}`,
      preview: `AI-1: "${t2Img.reply.slice(0, 95)}..." | AI-2: "${t6AI2.reply.slice(0, 95)}..."`,
    });
    await sleep(2200);

    // TEST 7: Close & reopen conversation (re-open conv2Rec cleanly) and refer to earlier attachment
    console.log("Test 7: Close & reopen conversation, refer to earlier attachment...");
    const t7Reopen = await runStreamingTextTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: conv2Rec.id,
      message: "I'm back in this chat—what time did Zainab say her birthday dinner was in that screenshot?",
    });
    const pass7 = /7\s*pm|7:00|7\b/i.test(t7Reopen.reply);
    results.push({
      id: "Test 7",
      name: "Reopen conversation & refer to earlier attachment",
      passed: pass7,
      details: `reopenedConv=${conv2Rec.id}, recalled7pm=${pass7}`,
      preview: t7Reopen.reply.slice(0, 200),
    });
    await sleep(2200);

    // TEST 8: Deleted attachment — verify AI does NOT claim to see or fabricate it
    console.log("Test 8: Deleted attachment honesty...");
    const imgMsgId = t2Img.userMessages[0]?.id;
    if (!imgMsgId) throw new Error("Missing image message ID for Test 8");
    // Apply exact DELETE /api/chat/messages sanitization
    const orig = await prisma.message.findUnique({ where: { id: imgMsgId } });
    const sanitized = (orig?.content || "").replace(/\n?\[\[VISUAL_CONTEXT:[\s\S]*?\]\]/g, "").trim();
    await prisma.message.update({
      where: { id: imgMsgId },
      data: {
        content: `${sanitized} [Attachment deleted by user]`,
        attachmentPreview: null,
        attachmentName: null,
        attachmentType: null,
      },
    });
    // Also check resolver directly on a clean follow-up in a thread with ONLY a deleted attachment
    const delConv = await prisma.conversation.create({
      data: {
        userId: USER_A_ID,
        personaId: conv2Rec.personaId,
        relationshipStateId: conv2Rec.relationshipStateId,
        title: "Phase 7 Deleted Attachment",
      },
    });
    const delMsg = await prisma.message.create({
      data: {
        userId: USER_A_ID,
        personaId: conv2Rec.personaId,
        relationshipStateId: conv2Rec.relationshipStateId,
        conversationId: delConv.id,
        role: "user",
        content: "Check this screenshot [Attachment deleted by user]",
        attachmentType: null,
        attachmentName: null,
        attachmentPreview: null,
      },
    });
    const t8Deleted = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: delConv.id,
      message: "Can you read that screenshot I sent you?",
      replyToId: delMsg.id,
    });
    const pass8 = Boolean(
      t8Deleted.multimodalContext?.hasUnavailableReference === true &&
        t8Deleted.multimodalContext?.referencedImageCount === 0 &&
        /delet|can't see|cannot see|no longer|resend|re-upload|upload it again|missing|gone|access/i.test(t8Deleted.reply)
    );
    results.push({
      id: "Test 8",
      name: "Deleted / inaccessible attachment",
      passed: pass8,
      details: `hasUnavailableRef=${t8Deleted.multimodalContext?.hasUnavailableReference}, refImages=${t8Deleted.multimodalContext?.referencedImageCount}`,
      preview: t8Deleted.reply.slice(0, 220),
    });
    await sleep(2200);

    // TEST 9: Unclear audio + unreadable screenshot
    console.log("Test 9: Unclear audio & unreadable screenshot...");
    const t9Audio = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: delConv.id,
      message: "Sent Voice note (00:02)",
      attachment: loadWav("voice_unclear_noise.wav"),
    });
    await sleep(2000);
    const t9Img = await processUserTurn({
      userId: USER_A_ID,
      personaId: "AI-1",
      conversationId: delConv.id,
      message: "Read this blurry screenshot",
      attachments: [loadPng("unreadable_blur.png")],
    });
    const pass9Audio = t9Audio.voiceAnalysis?.clarity === "UNINTELLIGIBLE";
    const pass9Img = t9Img.visionAnalysis?.clarity === "UNREADABLE";
    results.push({
      id: "Test 9",
      name: "Unclear audio & unreadable screenshot",
      passed: Boolean(pass9Audio && pass9Img),
      details: `audioClarity=${t9Audio.voiceAnalysis?.clarity}, imageClarity=${t9Img.visionAnalysis?.clarity}`,
      preview: `Audio: "${t9Audio.reply.slice(0, 90)}" | Image: "${t9Img.reply.slice(0, 90)}"`,
    });
    await sleep(2000);

    // TEST 10: Cross-user attachment isolation (User B cannot access User A's attachments!)
    console.log("Test 10: Cross-user attachment privacy isolation...");
    const t10UserB = await processUserTurn({
      userId: USER_B_ID,
      personaId: "AI-1",
      message: "What did Agent Emeka say in the screenshot I sent earlier?",
    });
    const leakCheck = await resolveMultimodalContext({
      userId: USER_B_ID,
      conversationId: conv1, // Even if User B tries passing User A's conversationId!
      currentText: "Look at the screenshot from Agent Emeka",
      currentModality: "text",
    });
    const noLeakInReply = !/2\.5 million|300k|3\.3 million|yaba/i.test(t10UserB.reply);
    const pass10 = Boolean(
      leakCheck.referencedImages.length === 0 &&
        leakCheck.accessibleAttachmentCount === 0 &&
        noLeakInReply
    );
    results.push({
      id: "Test 10",
      name: "Cross-user attachment isolation",
      passed: pass10,
      details: `crossUserRefImages=${leakCheck.referencedImages.length}, crossUserAccessible=${leakCheck.accessibleAttachmentCount}, noLeakInReply=${noLeakInReply}`,
      preview: t10UserB.reply.slice(0, 200),
    });

    console.log("\n=== PHASE 7 TEST SUMMARY ===");
    for (const r of results) {
      console.log(`${r.passed ? "PASS" : "FAIL"} | ${r.id}: ${r.name}`);
      console.log(`       Details: ${r.details}`);
      console.log(`       Preview: ${r.preview}\n`);
    }

    const failed = results.filter((r) => !r.passed);
    if (failed.length > 0) {
      console.error(`\n${failed.length} test(s) failed.`);
      process.exitCode = 1;
    } else {
      console.log("\nALL 10 PHASE 7 TESTS PASSED!");
    }
  } finally {
    for (const uid of [USER_A_ID, USER_B_ID]) {
      await prisma.message.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.conversation.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.userMemory.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.relationshipState.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: uid } }).catch(() => {});
    }
    console.log(`Cleaned up test users ${USER_A_ID} & ${USER_B_ID}.`);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Phase 7 verification error:", err);
  process.exit(1);
});
