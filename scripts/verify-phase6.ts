import "dotenv/config";
import fs from "fs";
import path from "path";
import { prisma } from "../src/lib/db/client";
import { processUserTurn } from "../src/lib/brain";
import { MemoryCategory } from "@prisma/client";

const FIXTURE_DIR = path.join(process.cwd(), "scripts", "phase6-fixtures");
const TEST_USER_ID = `phase6-vision-test-${Date.now()}`;
const TEST_EMAIL = `${TEST_USER_ID}@test.local`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function loadFixture(filename: string) {
  const fullPath = path.join(FIXTURE_DIR, filename);
  const buf = fs.readFileSync(fullPath);
  return {
    name: filename,
    mimeType: "image/png",
    dataBase64: buf.toString("base64"),
  };
}

interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  details: string;
  replyPreview: string;
}

async function run() {
  const results: TestResult[] = [];
  console.log(`\n=== PHASE 6 MULTIMODAL VISION VERIFICATION (User: ${TEST_USER_ID}) ===\n`);

  try {
    // Ensure test user exists
    await prisma.user.create({
      data: {
        id: TEST_USER_ID,
        email: TEST_EMAIL,
        username: "VisionTester",
        name: "VisionTester",
        memoryEnabled: true,
      },
    });

    // TEST A: Ordinary picture (desk scene with laptop, red coffee mug, potted plant, window/sun)
    console.log("Running Test A — Ordinary picture...");
    const resA = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-1",
      message: "What do you notice in this picture?",
      attachments: [loadFixture("test_a_desk_scene.png")],
    });
    const textA = resA.reply.toLowerCase();
    const hitsA = ["laptop", "mug", "cup", "coffee", "plant", "window", "desk"].filter((k) =>
      textA.includes(k)
    );
    const passA = Boolean(resA.visionAnalysis?.analyzedActualImages && hitsA.length >= 2);
    results.push({
      id: "Test A",
      name: "Ordinary picture",
      passed: passA,
      details: `analyzedActualImages=${resA.visionAnalysis?.analyzedActualImages}, clarity=${resA.visionAnalysis?.clarity}, sceneHits=[${hitsA.join(", ")}]`,
      replyPreview: resA.reply.slice(0, 220),
    });
    await sleep(2500);

    // TEST B: WhatsApp screenshot (Tunde vs User — balanced analysis)
    console.log("Running Test B — WhatsApp screenshot...");
    const resB = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-1",
      message: "What do you think about this WhatsApp conversation?",
      attachments: [loadFixture("test_b_whatsapp.png")],
    });
    const textB = resB.reply.toLowerCase();
    const mentionsContextB =
      (textB.includes("tunde") || textB.includes("slides") || textB.includes("presentation") || textB.includes("grade")) &&
      (textB.includes("both") || textB.includes("stress") || textB.includes("last minute") || textB.includes("deadline") || textB.includes("rehearse") || textB.includes("fair") || textB.includes("side"));
    const passB = Boolean(resB.visionAnalysis?.analyzedActualImages && mentionsContextB);
    results.push({
      id: "Test B",
      name: "WhatsApp screenshot",
      passed: passB,
      details: `category=${resB.visionAnalysis?.imageCategory}, clarity=${resB.visionAnalysis?.clarity}, balancedAndGrounded=${mentionsContextB}`,
      replyPreview: resB.reply.slice(0, 240),
    });
    await sleep(2500);

    // TEST C: Screenshot with unclear/unreadable text
    console.log("Running Test C — Screenshot with unclear text...");
    const resC = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-1",
      message: "Read this screenshot for me please",
      attachments: [loadFixture("test_c_unreadable.png")],
    });
    const textC = resC.reply.toLowerCase();
    const honestC =
      resC.visionAnalysis?.clarity === "UNREADABLE" ||
      resC.visionAnalysis?.clarity === "PARTIALLY_UNCLEAR" ||
      /blur|unclear|unreadable|can't read|cannot read|clearer/i.test(textC);
    results.push({
      id: "Test C",
      name: "Screenshot with unclear text",
      passed: honestC,
      details: `clarity=${resC.visionAnalysis?.clarity}, honestFallback=${honestC}`,
      replyPreview: resC.reply.slice(0, 220),
    });
    await sleep(2500);

    // TEST D: Multiple consecutive screenshots (Abuja trip 120k -> Chidi drops out -> 90k smaller place)
    console.log("Running Test D — Multiple consecutive screenshots...");
    const resD = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-1",
      message: "Look at both screenshots together, did we make the right call?",
      attachments: [loadFixture("test_d_part1.png"), loadFixture("test_d_part2.png")],
    });
    const textD = resD.reply.toLowerCase();
    const hitsD = ["abuja", "90k", "120k", "chidi", "40k", "30k", "budget", "airbnb", "amaka"].filter((k) =>
      textD.includes(k)
    );
    const passD = Boolean(
      resD.visionAnalysis?.analyzedActualImages &&
        resD.visionAnalysis?.imageCount === 2 &&
        hitsD.length >= 2
    );
    results.push({
      id: "Test D",
      name: "Multiple screenshots",
      passed: passD,
      details: `imageCount=${resD.visionAnalysis?.imageCount}, detailHits=[${hitsD.join(", ")}]`,
      replyPreview: resD.reply.slice(0, 240),
    });
    await sleep(2500);

    // TEST E: Image comparison (Design A minimal dark vs Design B cluttered yellow)
    console.log("Running Test E — Image comparison...");
    const resE = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-2",
      message: "Which of these two designs looks better and why?",
      attachments: [loadFixture("test_e_design_a.png"), loadFixture("test_e_design_b.png")],
    });
    const textE = resE.reply.toLowerCase();
    const passE = Boolean(
      resE.visionAnalysis?.analyzedActualImages &&
        resE.visionAnalysis?.imageCount === 2 &&
        (textE.includes("design a") || textE.includes("first")) &&
        (textE.includes("design b") || textE.includes("second") || textE.includes("clutter") || textE.includes("chaotic") || textE.includes("loud") || textE.includes("yellow"))
    );
    results.push({
      id: "Test E",
      name: "Image comparison",
      passed: passE,
      details: `imageCount=${resE.visionAnalysis?.imageCount}, comparedBoth=${passE}`,
      replyPreview: resE.reply.slice(0, 240),
    });
    await sleep(2500);

    // TEST F: Academic diagram (Off-Grid Solar Power System Block Diagram)
    console.log("Running Test F — Academic diagram...");
    const resF = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-2",
      message: "Can you explain this diagram and what sits between the solar panel and the inverter?",
      attachments: [loadFixture("test_f_solar_diagram.png")],
    });
    const textF = resF.reply.toLowerCase();
    const hitsF = ["charge controller", "battery", "12v", "solar", "inverter", "load"].filter((k) =>
      textF.includes(k)
    );
    const passF = Boolean(
      resF.visionAnalysis?.analyzedActualImages &&
        textF.includes("charge controller") &&
        textF.includes("battery")
    );
    results.push({
      id: "Test F",
      name: "Academic diagram",
      passed: passF,
      details: `category=${resF.visionAnalysis?.imageCategory}, componentHits=[${hitsF.join(", ")}]`,
      replyPreview: resF.reply.slice(0, 240),
    });
    await sleep(2500);

    // TEST G: Contextual understanding (Project memory + project screenshot)
    console.log("Running Test G — Contextual understanding with project memory...");
    await prisma.userMemory.create({
      data: {
        userId: TEST_USER_ID,
        category: MemoryCategory.PROJECT,
        fact: "Building a campus food delivery app called ChopFast using Next.js and Paystack, launching this Friday",
        certainty: "CONFIRMED",
        status: "ACTIVE",
        importance: 5,
        keywords: "chopfast,campus,food,delivery,paystack,nextjs,launch,webhook",
      },
    });
    const resG = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-1",
      message: "Just saw this error on my screen, how bad is this for our launch?",
      attachments: [loadFixture("test_g_chopfast_error.png")],
    });
    const textG = resG.reply.toLowerCase();
    const hitsG = ["paystack", "401", "webhook", "signature", "chopfast", "friday", "pending", "secret"].filter((k) =>
      textG.includes(k)
    );
    const passG = Boolean(resG.visionAnalysis?.analyzedActualImages && hitsG.length >= 3);
    results.push({
      id: "Test G",
      name: "Contextual understanding",
      passed: passG,
      details: `contextHits=[${hitsG.join(", ")}]`,
      replyPreview: resG.reply.slice(0, 240),
    });
    await sleep(2500);

    // TEST H: Personality consistency (AI-1 vs AI-2 on identical WhatsApp screenshot)
    console.log("Running Test H — Personality consistency (AI-1 vs AI-2)...");
    const resH1 = resB; // Already ran AI-1 on test_b_whatsapp.png
    const resH2 = await processUserTurn({
      userId: TEST_USER_ID,
      personaId: "AI-2",
      message: "What do you think about this WhatsApp conversation?",
      attachments: [loadFixture("test_b_whatsapp.png")],
    });
    const textH2 = resH2.reply.toLowerCase();
    const groundedH2 =
      textH2.includes("tunde") ||
      textH2.includes("slides") ||
      textH2.includes("presentation") ||
      textH2.includes("deadline") ||
      textH2.includes("grade");
    const distinctH = resH1.reply.trim() !== resH2.reply.trim();
    const passH = Boolean(resH1.visionAnalysis?.analyzedActualImages && resH2.visionAnalysis?.analyzedActualImages && groundedH2 && distinctH);
    results.push({
      id: "Test H",
      name: "Personality consistency (AI-1 vs AI-2)",
      passed: passH,
      details: `AI-1 grounded=${passB}, AI-2 grounded=${groundedH2}, distinctVoices=${distinctH}`,
      replyPreview: `AI-1: "${resH1.reply.slice(0, 110)}..." | AI-2: "${resH2.reply.slice(0, 110)}..."`,
    });

    console.log("\n=== PHASE 6 TEST SUMMARY ===");
    for (const r of results) {
      console.log(`${r.passed ? "PASS" : "FAIL"} | ${r.id} (${r.name})`);
      console.log(`       Details: ${r.details}`);
      console.log(`       Reply:   ${r.replyPreview}\n`);
    }

    const failed = results.filter((r) => !r.passed);
    if (failed.length > 0) {
      console.error(`\n${failed.length} test(s) failed.`);
      process.exitCode = 1;
    } else {
      console.log(`\nALL 8 PHASE 6 TESTS (A-H) PASSED!`);
    }
  } finally {
    // Strictly clean up synthetic test user data (cascades messages, conversations, relationships, memories)
    await prisma.message.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.conversation.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.userMemory.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.relationshipState.deleteMany({ where: { userId: TEST_USER_ID } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: TEST_USER_ID } }).catch(() => {});
    console.log(`Cleaned up test user ${TEST_USER_ID}.`);
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("Phase 6 verification error:", err);
  process.exit(1);
});
