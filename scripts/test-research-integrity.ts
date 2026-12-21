import assert from "node:assert/strict";
import {
  decomposeResearchTopics,
  buildContextualSearchQuery,
  buildConciseSearchQuery,
  extractRelevanceAnchors,
  scoreAndFilterSources,
  selectFlowdaCandidatesForExtraction,
  buildResearchPromptBlock,
  extractRequestedFactSlots,
  partitionAndVerifyTopicSources,
  TopicResearchOutcome,
  VerifiedSource,
} from "../src/lib/brain/webResearch";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function runTest(name: string, fn: () => void) {
  try {
    fn();
    results.push({ name, passed: true });
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, error: err?.message || String(err) });
    console.error(`FAIL: ${name}\n  ${err?.message || String(err)}`);
  }
}

// Case A: Single-subject question with dependent follow-up sentence
runTest("Case A — Single-subject question stays one coherent research topic", () => {
  const msg = "What is Nigeria's Monetary Policy Rate? When was it last changed and when did it take effect?";
  const topics = decomposeResearchTopics({ message: msg });
  assert.equal(topics.length, 1, `Expected 1 topic, got ${topics.length}: ${JSON.stringify(topics)}`);
  assert.match(topics[0].topic.toLowerCase(), /nigeria/);
  assert.match(topics[0].topic.toLowerCase(), /monetary policy rate/);
  assert.match(topics[0].topic.toLowerCase(), /take effect/);
  const concise = buildConciseSearchQuery(topics[0].query);
  assert.match(concise.toLowerCase(), /nigeria/);
});

// Case B: Genuine multiple subjects in one message
runTest("Case B — Genuine dual-subject question decomposes into two independent topics", () => {
  const msg = "What is Nigeria's MPR, and what is the current US Federal Reserve interest rate?";
  const topics = decomposeResearchTopics({ message: msg });
  assert.equal(topics.length, 2, `Expected 2 topics, got ${topics.length}: ${JSON.stringify(topics)}`);
  assert.match(topics[0].topic.toLowerCase(), /nigeria/);
  assert.match(topics[0].topic.toLowerCase(), /mpr/);
  assert.match(topics[1].topic.toLowerCase(), /federal reserve/);
  assert.doesNotMatch(topics[0].topic.toLowerCase(), /federal reserve/);
  assert.doesNotMatch(topics[1].topic.toLowerCase(), /nigeria/);
});

// Case C: Explicit current subject with unrelated historical context
runTest("Case C — Explicit current subject is not displaced by unrelated history/memories", () => {
  const history = [
    { role: "user" as const, content: "Tell me about Donald Trump's trade war tariffs this year" },
    { role: "assistant" as const, content: "Here is what happened with trade tariffs..." },
    { role: "user" as const, content: "What about Albany County COVID policy updates?" },
  ];
  const memories = [
    { category: "EPISODIC", fact: "User read an article about Donald Trump trade war and Albany County COVID." },
  ];
  const msg = "What is Nigeria's MPR right now?";
  const query = buildContextualSearchQuery({ message: msg, history, memories });
  const concise = buildConciseSearchQuery(query);
  assert.match(concise.toLowerCase(), /\bnigeria\b/);
  assert.match(concise.toLowerCase(), /\bmpr\b/);
  assert.doesNotMatch(concise.toLowerCase(), /\btrump\b|\balbany\b|\bcovid\b|\btariff/);
});

// Case D: Vague follow-up resolves from recent Nigeria MPR context
runTest("Case D — Vague follow-up resolves anaphoric reference to Nigeria's MPR", () => {
  const history = [
    { role: "user" as const, content: "What is Nigeria's current Monetary Policy Rate (MPR)?" },
    { role: "assistant" as const, content: "The CBN Monetary Policy Committee announced the latest MPR." },
  ];
  const msg = "When did it take effect?";
  const query = buildContextualSearchQuery({ message: msg, history });
  const concise = buildConciseSearchQuery(query);
  assert.match(concise.toLowerCase(), /\bnigeria\b/);
  assert.match(concise.toLowerCase(), /\bmpr\b|monetary/);
  assert.match(concise.toLowerCase(), /effect|take/);
});

// Case E: Acronym ambiguity (Nigeria's MPR must reject Minnesota Public Radio)
runTest("Case E — Nigeria's MPR rejects Minnesota Public Radio (mprnews.org) contamination", () => {
  const topic = "What is Nigeria's current MPR?";
  const query = "nigeria mpr";
  const candidates: VerifiedSource[] = [
    {
      title: "MPR News: Donald Trump's trade war impacts Midwest farmers",
      url: "https://www.mprnews.org/story/2026/03/10/trump-trade-war-tariffs",
      domain: "mprnews.org",
      snippet: "MPR News reports on Donald Trump's trade war and new tariff policy rates announced this week.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
    {
      title: "CBN Monetary Policy Decisions - Central Bank of Nigeria",
      url: "https://www.cbn.gov.ng/MonetaryPolicy/decisions.html",
      domain: "cbn.gov.ng",
      snippet: "Central Bank of Nigeria Monetary Policy Rate (MPR) decisions and MPC communique updates.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.some((s) => s.domain === "mprnews.org"), false, "mprnews.org should be rejected");
  assert.equal(scored.some((s) => s.domain === "cbn.gov.ng"), true, "cbn.gov.ng should be retained");

  const { selected, unselectedLeads } = selectFlowdaCandidatesForExtraction(candidates, topic, query);
  assert.equal(selected.some((s) => s.domain === "mprnews.org"), false);
  assert.equal(unselectedLeads.some((s) => s.domain === "mprnews.org"), false, "Off-entity source must not leak into unselectedLeads");
});

// Case F: Foreign-source contamination (Albany County COVID rejected for Nigeria CBN policy)
runTest("Case F — Nigeria CBN policy rejects unrelated Albany County COVID results", () => {
  const topic = "Central Bank of Nigeria CBN monetary policy rate and effective date";
  const query = "nigeria cbn monetary policy rate effective date";
  const candidates: VerifiedSource[] = [
    {
      title: "Albany County COVID-19 Policy Rate and Effective Date Update",
      url: "https://www.albanycounty.com/departments/health/covid-policy-update",
      domain: "albanycounty.com",
      snippet: "Albany County announces updated COVID policy rate metrics and effective date for county offices.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, `Expected 0 sources, got ${JSON.stringify(scored)}`);
  const { selected, unselectedLeads } = selectFlowdaCandidatesForExtraction(candidates, topic, query);
  assert.equal(selected.length, 0);
  assert.equal(unselectedLeads.length, 0);
});

// Case G: Genuine relevant secondary source is NOT rejected by relevance filtering
runTest("Case G — Genuine relevant secondary source passes relevance filtering", () => {
  const topic = "What is Nigeria's current Monetary Policy Rate (MPR)?";
  const query = "nigeria monetary policy rate mpr";
  const candidates: VerifiedSource[] = [
    {
      title: "Nigeria's central bank holds benchmark interest rate at 27.5%",
      url: "https://www.reuters.com/world/africa/nigeria-central-bank-holds-interest-rate-2026-03-25/",
      domain: "reuters.com",
      snippet: "Nigeria's central bank kept its Monetary Policy Rate (MPR) steady at 27.5% on March 25, 2026, citing inflation risks.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 1, "Relevant secondary Reuters article should pass relevance filtering");
  assert.equal(scored[0].domain, "reuters.com");
  assert.equal(scored[0].sourceTier, "SECONDARY", "Secondary source must retain SECONDARY tier (not elevated to PRIMARY)");
});

// Review Fix A: Dependent follow-up with ordinary verbs/nouns ("approved", "signed")
runTest("Review Fix A — Dependent follow-up with 'approved' and 'signed' stays one coherent topic", () => {
  const msg = "What is Nigeria's Monetary Policy Rate? When was it approved and who signed it?";
  const topics = decomposeResearchTopics({ message: msg });
  assert.equal(topics.length, 1, `Expected 1 topic, got ${topics.length}: ${JSON.stringify(topics)}`);
  assert.match(topics[0].topic.toLowerCase(), /nigeria/);
  assert.match(topics[0].topic.toLowerCase(), /signed/);
});

// Review Fix B: Generic-word contamination ("benchmark") must NOT bypass Nigeria entity anchor
runTest("Review Fix B — 'benchmark' does not let US Fed article pass Nigeria entity-anchor check", () => {
  const topic = "What is the benchmark interest rate in Nigeria?";
  const query = "benchmark interest rate nigeria";
  const { strongAnchors } = extractRelevanceAnchors(topic);
  assert.deepEqual(strongAnchors, ["nigeria"], `Expected only ['nigeria'] anchor, got ${JSON.stringify(strongAnchors)}`);

  const candidates: VerifiedSource[] = [
    {
      title: "US Federal Reserve keeps benchmark interest rate unchanged",
      url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20260318a.htm",
      domain: "federalreserve.gov",
      snippet: "The Federal Reserve held its benchmark interest rate steady following its March FOMC meeting.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, "US Fed benchmark rate article must NOT pass Nigeria entity-anchor gate");
});

// Review Fix C: Legitimate short acronym (ECB) preserved alongside 4+ char generic word ("repo")
runTest("Review Fix C — ECB repo rate preserves 'ecb' anchor and rejects unrelated institutional rates", () => {
  const topic = "What is the ECB repo rate?";
  const query = "ecb repo rate";
  const { strongAnchors } = extractRelevanceAnchors(topic);
  assert.equal(strongAnchors.includes("ecb"), true, `Expected 'ecb' in anchors: ${JSON.stringify(strongAnchors)}`);
  assert.equal(strongAnchors.includes("repo"), false, `'repo' must not be an entity anchor: ${JSON.stringify(strongAnchors)}`);

  const candidates: VerifiedSource[] = [
    {
      title: "RBI holds repo rate steady at 6.25%",
      url: "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=12345",
      domain: "rbi.org.in",
      snippet: "The Reserve Bank of India kept its repo rate unchanged at 6.25%.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
    {
      title: "European Central Bank monetary policy repo rate decision",
      url: "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp260312.en.html",
      domain: "ecb.europa.eu",
      snippet: "The Governing Council of the ECB decided on the main refinancing repo rate.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.some((s) => s.domain === "rbi.org.in"), false, "RBI article must be rejected for ECB query");
  assert.equal(scored.some((s) => s.domain === "ecb.europa.eu"), true, "ECB article must be retained");
});

// Review Fix D: Contextual preamble does not displace Nigeria, CBN, MPR
runTest("Review Fix D — Contextual preamble preserves Nigeria, CBN, MPR on vague follow-up", () => {
  const history = [
    { role: "user" as const, content: "By the way before I forget, quick random question about Nigeria's CBN MPR." },
    { role: "assistant" as const, content: "Sure, what did you want to know?" },
  ];
  const query = buildContextualSearchQuery({ message: "When did it take effect?", history });
  const concise = buildConciseSearchQuery(query);
  assert.match(concise.toLowerCase(), /\bnigeria\b/);
  assert.match(concise.toLowerCase(), /\bcbn\b/);
  assert.match(concise.toLowerCase(), /\bmpr\b/);
});

// Review Fix E: Temporal intent ("latest") is preserved in final search query
runTest("Review Fix E — 'Find Apple's latest iOS release.' preserves 'latest' temporal intent", () => {
  const query = buildContextualSearchQuery({ message: "Find Apple's latest iOS release." });
  const concise = buildConciseSearchQuery(query);
  assert.match(concise.toLowerCase(), /\bapple\b/);
  assert.match(concise.toLowerCase(), /\bios\b/);
  assert.match(concise.toLowerCase(), /\blatest\b/, `Expected 'latest' in concise query, got: "${concise}"`);
});

// Review Fix F: Historical intent ("last changed") is retained and not rewritten into "latest/current"
runTest("Review Fix F — 'When was Nigeria's MPR last changed?' retains historical timing", () => {
  const query = buildContextualSearchQuery({ message: "When was Nigeria's MPR last changed?" });
  const concise = buildConciseSearchQuery(query);
  assert.match(concise.toLowerCase(), /\bnigeria\b/);
  assert.match(concise.toLowerCase(), /\bmpr\b/);
  assert.match(concise.toLowerCase(), /\blast\b/);
  assert.match(concise.toLowerCase(), /\bchanged\b/);
  assert.doesNotMatch(concise.toLowerCase(), /\blatest\b|\bcurrent\b/);
});

// Final Review Fix 1: Nigeria's MPC query rejects unrelated Indian or British MPC article
runTest("Final Fix 1 — Nigeria's MPC query rejects Indian/British MPC articles without Nigeria context", () => {
  const topic = "What is Nigeria's MPC decision?";
  const query = "nigeria mpc decision";
  const candidates: VerifiedSource[] = [
    {
      title: "Bank of England MPC votes to hold UK Bank Rate at 4.5%",
      url: "https://www.bankofengland.co.uk/monetary-policy-summary-and-minutes/2026/march-2026",
      domain: "bankofengland.co.uk",
      snippet: "The Monetary Policy Committee (MPC) voted to maintain Bank Rate in the United Kingdom.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
    {
      title: "RBI MPC keeps India repo rate unchanged",
      url: "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=99999",
      domain: "rbi.org.in",
      snippet: "The Monetary Policy Committee (MPC) of the Reserve Bank of India met in Mumbai.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, "Indian/British MPC articles must not pass Nigeria's MPC query");
});

// Final Review Fix 2: Nigeria's MPR query does not accept an unrelated article merely because it contains "react"
runTest("Final Fix 2 — 'How did markets react to Nigeria's MPR?' rejects unrelated React article", () => {
  const topic = "How did markets react to Nigeria's MPR?";
  const query = "markets react nigeria mpr";
  const candidates: VerifiedSource[] = [
    {
      title: "How to react to state updates in React 19",
      url: "https://react.dev/blog/2026/react-19-updates",
      domain: "react.dev",
      snippet: "Learn how React components react to market data streams and state updates.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, "Unrelated React article must not pass Nigeria MPR query");
});

// Final Review Fix 3: Nigeria-related Reuters article passes (international domain)
runTest("Final Fix 3 — International Reuters article on Nigeria's MPC passes entity-anchor gate", () => {
  const topic = "What is Nigeria's MPC decision?";
  const query = "nigeria mpc decision";
  const candidates: VerifiedSource[] = [
    {
      title: "Nigeria's MPC holds benchmark rate steady at 27.5%",
      url: "https://www.reuters.com/world/africa/nigeria-mpc-holds-rate-2026-03-25/",
      domain: "reuters.com",
      snippet: "Nigeria's Monetary Policy Committee (MPC) voted to keep the benchmark interest rate unchanged.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 1, "Reuters article about Nigeria's MPC must pass");
  assert.equal(scored[0].domain, "reuters.com");
});

// Final Review Fix 4: CBN and Central Bank of Nigeria remain equivalent within same entity group
runTest("Final Fix 4 — CBN and Central Bank of Nigeria remain equivalent", () => {
  const topic = "What is the latest CBN MPR announcement?";
  const query = "cbn mpr announcement";
  const candidates: VerifiedSource[] = [
    {
      title: "Central Bank of Nigeria Monetary Policy Communique",
      url: "https://www.cbn.gov.ng/Out/2026/mp-communique.html",
      domain: "cbn.gov.ng",
      snippet: "The Central Bank of Nigeria announced its latest Monetary Policy Rate (MPR) decision.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 1, "Central Bank of Nigeria page must satisfy CBN query");
});

// Final Review Fix 5: Legitimate ECB or BOJ query recognizes its intended institution
runTest("Final Fix 5 — BOJ policy rate query recognizes Bank of Japan and rejects Federal Reserve", () => {
  const topic = "What is the current BOJ policy rate?";
  const query = "current boj policy rate";
  const candidates: VerifiedSource[] = [
    {
      title: "Bank of Japan Monetary Policy Statement",
      url: "https://www.boj.or.jp/en/mopo/mpmdeci/state_2026/index.htm",
      domain: "boj.or.jp",
      snippet: "The Bank of Japan decided to set the uncollateralized overnight call policy rate.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
    {
      title: "Federal Reserve policy rate statement",
      url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary2026.htm",
      domain: "federalreserve.gov",
      snippet: "The Federal Reserve announced its current policy rate.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.some((s) => s.domain === "boj.or.jp"), true, "Bank of Japan article must pass");
  assert.equal(scored.some((s) => s.domain === "federalreserve.gov"), false, "Fed article must be rejected");
});

// Final Review Fix 6: API and SDK do not independently establish institutional relevance
runTest("Final Fix 6 — API and SDK are not treated as institutional anchors", () => {
  const { strongAnchors, anchorGroups } = extractRelevanceAnchors("What is the Stripe API SDK pricing?");
  assert.equal(strongAnchors.includes("api"), false, "'api' must not be an institutional anchor");
  assert.equal(strongAnchors.includes("sdk"), false, "'sdk' must not be an institutional anchor");
  assert.equal(anchorGroups.some((g) => g.includes("stripe")), true, "'stripe' must remain the anchor");
});

// Final Review Fix 7: Unknown sentence-initial proper nouns (possessive) without making generic starters anchors
runTest("Final Fix 7 — Sentence-initial possessive proper noun anchors, generic starters do not", () => {
  const unknownPossessive = extractRelevanceAnchors("Dangote's refinery latest fuel price");
  assert.equal(unknownPossessive.strongAnchors.includes("dangote"), true, "Sentence-initial possessive 'Dangote's' should anchor");

  const genericStarter = extractRelevanceAnchors("Benchmark interest rates latest update");
  assert.equal(genericStarter.strongAnchors.includes("benchmark"), false, "'Benchmark' starter must not anchor");

  const explainStarter = extractRelevanceAnchors("Explain the current inflation rate");
  assert.equal(explainStarter.strongAnchors.includes("explain"), false, "'Explain' starter must not anchor");
});

// Group Split Test 1: CBN monetary policy rejects unrelated FIRS/NRS tax sources and unrelated .ng blogs
runTest("Group Split 1 — CBN monetary policy rejects FIRS, NRS, and unrelated .ng blog", () => {
  const topic = "What is CBN's latest monetary policy decision?";
  const query = "cbn latest monetary policy decision";
  const candidates: VerifiedSource[] = [
    {
      title: "FIRS announces new tax compliance policy decision",
      url: "https://www.firs.gov.ng/tax-policy-decision-2026",
      domain: "firs.gov.ng",
      snippet: "The Federal Inland Revenue Service (FIRS) announced a new policy decision on tax filings.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
    {
      title: "NRS issues updated revenue policy decision",
      url: "https://www.nrs.gov.ng/revenue-policy-2026",
      domain: "nrs.gov.ng",
      snippet: "The Nigeria Revenue Service (NRS) published a policy decision for taxpayers.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
    {
      title: "Lagos tech blog discusses monetary policy decision",
      url: "https://techcabal.com.ng/2026/03/monetary-policy-decision-opinion",
      domain: "techcabal.com.ng",
      snippet: "An opinion piece on monetary policy decisions in West Africa.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, `Expected 0 sources, got: ${JSON.stringify(scored.map((s) => s.domain))}`);
});

// Group Split Test 2: Nigeria federal income-tax queries do NOT require Federal Reserve references
runTest("Group Split 2 — Nigeria federal income-tax query accepts Nigerian tax source without Federal Reserve", () => {
  const topic = "What is Nigeria's federal income tax framework?";
  const query = "nigeria federal income tax framework";
  const candidates: VerifiedSource[] = [
    {
      title: "Nigeria federal personal income tax framework and bands",
      url: "https://www.firs.gov.ng/personal-income-tax-framework",
      domain: "firs.gov.ng",
      snippet: "Nigeria's federal income tax framework sets progressive tax bands and exemptions.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 1, "Nigerian federal income tax source must not be rejected for lacking Federal Reserve");
});

// Group Split Test 3: Apple Q1 earnings rejects unrelated iOS-only or MacBook article
runTest("Group Split 3 — Apple Q1 earnings rejects iOS-only and MacBook-only articles", () => {
  const topic = "What were Apple's Q1 earnings and revenue?";
  const query = "apple q1 earnings revenue";
  const candidates: VerifiedSource[] = [
    {
      title: "Best iOS 19 tips, earnings tracker apps and widgets",
      url: "https://ioshacks.example.com/ios-19-earnings-widgets",
      domain: "ioshacks.example.com",
      snippet: "Top iOS 19 widgets to track your Q1 revenue and personal earnings.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
    {
      title: "MacBook Pro Q1 resale value and revenue report",
      url: "https://laptopguide.example.com/macbook-q1-report",
      domain: "laptopguide.example.com",
      snippet: "MacBook resale earnings and Q1 laptop market revenue.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, "iOS-only and MacBook-only articles must not pass Apple earnings query");
});

// Group Split Test 4: Gemini API pricing rejects unrelated Android article
runTest("Group Split 4 — Gemini API pricing rejects unrelated Android article", () => {
  const topic = "What is the latest Gemini API pricing?";
  const query = "latest gemini api pricing";
  const candidates: VerifiedSource[] = [
    {
      title: "Android 16 pricing for enterprise device management",
      url: "https://androiddev.example.com/android-16-pricing",
      domain: "androiddev.example.com",
      snippet: "Latest Android enterprise API pricing tiers and developer license updates.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.length, 0, "Android-only article must not pass Gemini API pricing query");
});

// Group Split Test 5: Legitimate relevant sources still pass (Reuters on Nigeria CBN/MPC + Gemini API docs)
runTest("Group Split 5 — Legitimate Nigeria CBN/MPC Reuters report and Gemini API docs still pass", () => {
  const nigeriaTopic = "What is Nigeria's CBN MPC decision?";
  const nigeriaQuery = "nigeria cbn mpc decision";
  const nigeriaCandidates: VerifiedSource[] = [
    {
      title: "Central Bank of Nigeria MPC holds rate steady",
      url: "https://www.reuters.com/world/africa/nigeria-cbn-mpc-decision-2026-03-25/",
      domain: "reuters.com",
      snippet: "Nigeria's central bank (CBN) Monetary Policy Committee (MPC) announced its rate decision.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const nigeriaScored = scoreAndFilterSources(nigeriaCandidates, nigeriaTopic, nigeriaQuery);
  assert.equal(nigeriaScored.length, 1, "Reuters reporting on Nigeria's CBN/MPC must pass");

  const geminiTopic = "What is the latest Gemini API pricing?";
  const geminiQuery = "latest gemini api pricing";
  const geminiCandidates: VerifiedSource[] = [
    {
      title: "Gemini API Pricing | Google AI for Developers",
      url: "https://ai.google.dev/gemini-api/docs/pricing",
      domain: "ai.google.dev",
      snippet: "Official Gemini API token pricing for Standard, Flex, and Batch tiers.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    },
  ];
  const geminiScored = scoreAndFilterSources(geminiCandidates, geminiTopic, geminiQuery);
  assert.equal(geminiScored.length, 1, "Official Gemini API pricing docs must pass");
});

// MPR Production Regression 1: Exact MPR question + citation directive stays 1 topic and preserves key search terms
runTest("MPR Regression 1 — Citation directives stay attached and concise query preserves key concepts", () => {
  const exactMsg =
    "According to the Central Bank of Nigeria's official Monetary Policy Decisions records, what is the latest Monetary Policy Rate (MPR), and what was the date of the decision? Cite the official CBN source.";
  const topics = decomposeResearchTopics({ message: exactMsg });
  assert.equal(topics.length, 1, `Expected 1 topic, got ${topics.length}: ${JSON.stringify(topics)}`);
  assert.match(topics[0].topic, /Cite the official CBN source/i);

  const concise = buildConciseSearchQuery(topics[0].query);
  const lowerConcise = concise.toLowerCase();
  for (const required of ["nigeria", "cbn", "central", "bank", "monetary", "policy", "mpr", "rate", "latest", "date"]) {
    assert.match(lowerConcise, new RegExp(`\\b${required}\\b`), `Expected '${required}' in concise query: "${concise}"`);
  }
  for (const noise of ["according", "cite", "source", "records"]) {
    assert.doesNotMatch(lowerConcise, new RegExp(`\\b${noise}\\b`), `Did not expect '${noise}' in concise query: "${concise}"`);
  }

  // Other citation/formatting directives also remain attached
  for (const directive of ["Include your sources.", "Provide links and references."]) {
    const t = decomposeResearchTopics({
      message: `What is Nigeria's latest Monetary Policy Rate (MPR)? ${directive}`,
    });
    assert.equal(t.length, 1, `Expected directive "${directive}" not to split into a second topic`);
  }
});

// MPR Production Regression 2: "Monetary Policy Decisions" does not create a 'decisions' entity anchor
runTest("MPR Regression 2 — 'Monetary Policy Decisions' does not create a 'decisions' anchor group", () => {
  const exactMsg =
    "According to the Central Bank of Nigeria's official Monetary Policy Decisions records, what is the latest Monetary Policy Rate (MPR), and what was the date of the decision? Cite the official CBN source.";
  const { strongAnchors, anchorGroups } = extractRelevanceAnchors(exactMsg);
  assert.equal(strongAnchors.includes("decisions"), false, `'decisions' must not be an anchor: ${JSON.stringify(strongAnchors)}`);
  assert.equal(strongAnchors.includes("records"), false, `'records' must not be an anchor: ${JSON.stringify(strongAnchors)}`);
  assert.equal(
    anchorGroups.some((g) => g.includes("decisions")),
    false,
    `anchorGroups must not include 'decisions': ${JSON.stringify(anchorGroups)}`
  );
});

// MPR Production Regression 3: "The CBN's rate reset" passes Nigerian CBN context while "Christian Broadcasting Network" is rejected
runTest("MPR Regression 3 — CBN financial headline passes without repeating 'Nigeria', while Christian Broadcasting Network is rejected", () => {
  const topic =
    "According to the Central Bank of Nigeria's official Monetary Policy Decisions records, what is the latest Monetary Policy Rate (MPR), and what was the date of the decision? Cite the official CBN source.";
  const query = "nigeria cbn mpr latest central bank monetary policy decisions rate date";
  const candidates: VerifiedSource[] = [
    {
      title: "The CBN's rate reset: easing with discipline",
      url: "https://nairametrics.com/2026/03/25/the-cbns-rate-reset-easing-with-discipline/",
      domain: "nairametrics.com",
      snippet: "The CBN Monetary Policy Committee eased the policy rate while maintaining anti-inflation discipline.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
    {
      title: "Christian Broadcasting Network - Wikipedia",
      url: "https://en.wikipedia.org/wiki/Christian_Broadcasting_Network",
      domain: "en.wikipedia.org",
      snippet: "The Christian Broadcasting Network (CBN) is an American conservative Christian television network.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
    {
      title: "CBN News: 700 Club policy rate commentary",
      url: "https://www.cbn.com/cbnnews/us/2026/03/policy-rate-update",
      domain: "cbn.com",
      snippet: "Christian Broadcasting Network reports on latest rate decisions.",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "SECONDARY",
    },
  ];
  const scored = scoreAndFilterSources(candidates, topic, query);
  assert.equal(scored.some((s) => s.domain === "nairametrics.com"), true, "Nairametrics CBN article should pass");
  assert.equal(scored.some((s) => s.domain === "en.wikipedia.org"), false, "Christian Broadcasting Network Wikipedia must be rejected");
  assert.equal(scored.some((s) => s.domain === "cbn.com"), false, "Christian Broadcasting Network (cbn.com) must be rejected");
});

// Partial Evidence & Recency Honesty 1: Old official source with PARTIAL_EVIDENCE cannot establish latest value
runTest("Recency Honesty 1 — Old official source with PARTIAL_EVIDENCE is labeled partial/historical, not current", () => {
  const outcome: TopicResearchOutcome = {
    topic: "What is Nigeria's latest Monetary Policy Rate (MPR)?",
    query: "nigeria latest mpr cbn",
    status: "PARTIAL_EVIDENCE",
    verifiedSources: [
      {
        title: "CBN Communique No. 155 — July 2025 MPC Decisions",
        url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
        domain: "cbn.gov.ng",
        snippet: "The Monetary Policy Committee held the MPR at 27.50% in July 2025.",
        publishedAt: "2025-07-22",
        provider: "flowda_search",
        urlResolved: true,
        sourceTier: "PRIMARY",
      },
    ],
    unverifiedLeads: [],
    unresolvedSources: [],
    rawCandidatesCount: 1,
    sources: [],
    providerErrors: 0,
    unsupportedFactSlots: ["Explicit release, confirmation, or announcement calendar date"],
    factSlots: [
      {
        id: "percentage",
        label: "Exact percentage or rate figure",
        kind: "percentage",
        supported: true,
        supportingSourceUrl: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
        supportingSourceTitle: "CBN Communique No. 155 — July 2025 MPC Decisions",
        evidenceSnippet: "MPR at 27.50%",
      },
      {
        id: "announcement_date",
        label: "Explicit release, confirmation, or announcement calendar date",
        kind: "announcement_date",
        supported: false,
        supportingSourceUrl: null,
        supportingSourceTitle: null,
        evidenceSnippet: null,
      },
    ],
    evidenceNote: "PARTIAL_EVIDENCE (1 qualifying source(s), 0 unverified lead(s)).",
  };
  const block = buildResearchPromptBlock({
    message: outcome.topic,
    combinedQuery: outcome.query,
    overallStatus: "PARTIAL",
    topicOutcomes: [outcome],
    todayStr: "2026-12-21",
  });
  assert.match(block, /Overall Status: PARTIAL/);
  assert.match(block, /\[PARTIAL EVIDENCE ONLY/);
  assert.match(block, /Evidence Scope: PARTIAL \/ HISTORICAL EVIDENCE ONLY/);
  assert.match(block, /do \*\*NOT\*\* present an older verified figure as the current\/latest figure/i);
});

// Partial Evidence & Recency Honesty 2: Unsupported latest-value fact must be disclosed as unverified
runTest("Recency Honesty 2 — Unsupported latest-value fact slot is preserved and marked unverified", () => {
  const outcome: TopicResearchOutcome = {
    topic: "What is Nigeria's latest Monetary Policy Rate (MPR) as of today?",
    query: "nigeria latest mpr today",
    status: "PARTIAL_EVIDENCE",
    verifiedSources: [
      {
        title: "CBN July 2025 MPC Communique",
        url: "https://www.cbn.gov.ng/Out/2025/communique.pdf",
        domain: "cbn.gov.ng",
        snippet: "MPR was retained at 27.50%.",
        publishedAt: "2025-07-22",
        provider: "flowda_search",
        urlResolved: true,
        sourceTier: "PRIMARY",
      },
    ],
    unverifiedLeads: [],
    unresolvedSources: [],
    rawCandidatesCount: 1,
    sources: [],
    providerErrors: 0,
    unsupportedFactSlots: ["Explicit release, confirmation, or announcement calendar date"],
    evidenceNote: "PARTIAL_EVIDENCE.",
  };
  const block = buildResearchPromptBlock({
    message: outcome.topic,
    combinedQuery: outcome.query,
    overallStatus: "PARTIAL",
    topicOutcomes: [outcome],
    todayStr: "2026-12-21",
  });
  assert.match(block, /\[UNSUPPORTED — MUST REPORT AS UNVERIFIED\] Explicit release, confirmation, or announcement calendar date/);
  assert.match(block, /has \*\*not\*\* been verified from available official evidence/i);
});

// Partial Evidence & Recency Honesty 3: Newer unverified secondary report stays in UNVERIFIED_SECONDARY_LEADS only
runTest("Recency Honesty 3 — Newer unverified secondary report cannot enter VERIFIED_CITABLE_SOURCES", () => {
  const outcome: TopicResearchOutcome = {
    topic: "What is Nigeria's latest MPR?",
    query: "nigeria latest mpr",
    status: "PARTIAL_EVIDENCE",
    verifiedSources: [],
    unverifiedLeads: [
      {
        title: "PM News: CBN cuts MPR to 23% on September 22, 2026",
        url: "https://pmnewsnigeria.com/2026/09/22/cbn-cuts-mpr-23/",
        domain: "pmnewsnigeria.com",
        snippet: "PM News reports CBN reduced the Monetary Policy Rate to 23%.",
        publishedAt: "2026-09-22",
        provider: "flowda_search",
        urlResolved: true,
        sourceTier: "SECONDARY",
        leadReason: "Search result not selected for extraction (unverified lead only)",
      },
    ],
    unresolvedSources: [],
    rawCandidatesCount: 1,
    sources: [],
    providerErrors: 0,
    unsupportedFactSlots: ["Exact percentage or rate figure"],
  };
  const block = buildResearchPromptBlock({
    message: outcome.topic,
    combinedQuery: outcome.query,
    overallStatus: "PARTIAL",
    topicOutcomes: [outcome],
    todayStr: "2026-12-21",
  });
  const verifiedSection = block.split("<VERIFIED_CITABLE_SOURCES>")[1].split("</VERIFIED_CITABLE_SOURCES>")[0];
  assert.doesNotMatch(verifiedSection, /pmnewsnigeria\.com/);
  assert.match(block, /<UNVERIFIED_SECONDARY_LEADS>[\s\S]*pmnewsnigeria\.com[\s\S]*DO NOT label as verified official fact/);
  assert.match(block, /mention any newer `<UNVERIFIED_SECONDARY_LEADS>` strictly as unverified reports \(never as established facts\)/i);
});

// Partial Evidence & Recency Honesty 4: Verified historical question is not blocked
runTest("Recency Honesty 4 — Verified historical question can be answered directly without partial-evidence warning", () => {
  const outcome: TopicResearchOutcome = {
    topic: "What was Nigeria's MPR in July 2025?",
    query: "nigeria mpr july 2025",
    status: "VERIFIED",
    verifiedSources: [
      {
        title: "CBN Communique No. 155 — July 2025 MPC Decisions",
        url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
        domain: "cbn.gov.ng",
        snippet: "On July 22, 2025, the MPC retained the Monetary Policy Rate (MPR) at 27.50%.",
        publishedAt: "2025-07-22",
        provider: "flowda_search",
        urlResolved: true,
        sourceTier: "PRIMARY",
      },
    ],
    unverifiedLeads: [],
    unresolvedSources: [],
    rawCandidatesCount: 1,
    sources: [],
    providerErrors: 0,
    unsupportedFactSlots: [],
  };
  const block = buildResearchPromptBlock({
    message: outcome.topic,
    combinedQuery: outcome.query,
    overallStatus: "VERIFIED",
    topicOutcomes: [outcome],
    todayStr: "2026-12-21",
  });
  assert.match(block, /Overall Status: VERIFIED/);
  assert.doesNotMatch(block, /\[PARTIAL EVIDENCE ONLY/);
  assert.doesNotMatch(block, /Evidence Scope: PARTIAL/);
  assert.match(block, /when the user asks a \*\*historical\*\* question .* answer directly using that verified historical source/i);
});

// Partial Evidence & Recency Honesty 5: Fully verified current answer is not unnecessarily blocked
runTest("Recency Honesty 5 — Fully verified current answer is not labeled partial or blocked", () => {
  const outcome: TopicResearchOutcome = {
    topic: "What is Nigeria's latest Monetary Policy Rate (MPR)?",
    query: "nigeria latest mpr",
    status: "VERIFIED",
    verifiedSources: [
      {
        title: "CBN Communique No. 161 — November 2026 MPC Decisions",
        url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
        domain: "cbn.gov.ng",
        snippet: "On November 24, 2026, the MPC set the Monetary Policy Rate (MPR) at 23.00%.",
        publishedAt: "2026-11-24",
        provider: "flowda_search",
        urlResolved: true,
        sourceTier: "PRIMARY",
      },
    ],
    unverifiedLeads: [],
    unresolvedSources: [],
    rawCandidatesCount: 1,
    sources: [],
    providerErrors: 0,
    unsupportedFactSlots: [],
  };
  const block = buildResearchPromptBlock({
    message: outcome.topic,
    combinedQuery: outcome.query,
    overallStatus: "VERIFIED",
    topicOutcomes: [outcome],
    todayStr: "2026-12-21",
  });
  assert.match(block, /Overall Status: VERIFIED/);
  assert.doesNotMatch(block, /\[PARTIAL EVIDENCE ONLY/);
  assert.doesNotMatch(block, /Evidence Scope: PARTIAL/);
});

// Partial Evidence & Recency Honesty 6: Historical PARTIAL_EVIDENCE omits currentness-as-of-today wording, while current query keeps it
runTest("Recency Honesty 6 — Historical PARTIAL_EVIDENCE avoids currentness wording; current PARTIAL_EVIDENCE keeps it", () => {
  const historicalSource: VerifiedSource = {
    title: "CBN Communique No. 155 — July 2025 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
    domain: "cbn.gov.ng",
    snippet: "In July 2025, the MPC held the Monetary Policy Rate (MPR) at 27.50%.",
    publishedAt: "2025-07-22",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };

  const historicalPartial: TopicResearchOutcome = {
    topic: "What was Nigeria's MPR in July 2025 and who was the CBN governor?",
    query: "nigeria mpr july 2025 cbn governor",
    status: "PARTIAL_EVIDENCE",
    verifiedSources: [historicalSource],
    unverifiedLeads: [],
    unresolvedSources: [],
    rawCandidatesCount: 1,
    sources: [],
    providerErrors: 0,
    unsupportedFactSlots: ["Specific named individual/entity involved"],
  };
  const historicalBlock = buildResearchPromptBlock({
    message: historicalPartial.topic,
    combinedQuery: historicalPartial.query,
    overallStatus: "PARTIAL",
    topicOutcomes: [historicalPartial],
    todayStr: "2026-12-21",
  });
  assert.match(historicalBlock, /Evidence Scope: PARTIAL \/ HISTORICAL EVIDENCE ONLY/);
  assert.doesNotMatch(historicalBlock, /currentness as of 2026-12-21/i);

  const currentPartial: TopicResearchOutcome = {
    ...historicalPartial,
    topic: "What is Nigeria's latest MPR?",
    query: "nigeria latest mpr",
  };
  const currentBlock = buildResearchPromptBlock({
    message: currentPartial.topic,
    combinedQuery: currentPartial.query,
    overallStatus: "PARTIAL",
    topicOutcomes: [currentPartial],
    todayStr: "2026-12-21",
  });
  assert.match(currentBlock, /currentness as of 2026-12-21/i);
});

// Currentness Fact Slot 1: Latest query + old official decision + no newer evidence => currentness unsupported
runTest("Currentness Slot 1 — Latest query + old official decision (no newer evidence) => PARTIAL_EVIDENCE", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const oldOfficial: VerifiedSource = {
    title: "CBN Communique No. 155 — July 2025 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
    domain: "cbn.gov.ng",
    snippet: "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee retained the Monetary Policy Rate (MPR) at 27.50%.",
    publishedAt: "2025-07-22",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [oldOfficial], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot, "Expected a 'currentness' fact slot");
  assert.equal(cSlot.supported, false, "July 2025 decision must NOT establish currentness in Dec 2026");
  assert.equal(res.status, "PARTIAL_EVIDENCE");
});

// Currentness Fact Slot 2: Latest query + recent official decision => currentness supported => VERIFIED
runTest("Currentness Slot 2 — Latest query + recent official decision => VERIFIED", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const recentOfficial: VerifiedSource = {
    title: "CBN Communique No. 161 — November 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
    domain: "cbn.gov.ng",
    snippet: "On November 24, 2026, the Central Bank of Nigeria Monetary Policy Committee set the Monetary Policy Rate (MPR) at 23.00%.",
    publishedAt: "2026-11-24",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [recentOfficial], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot, "Expected a 'currentness' fact slot");
  assert.equal(cSlot.supported, true, "November 24, 2026 decision should establish currentness as of 2026-12-21");
  assert.equal(res.status, "VERIFIED");
});

// Currentness Fact Slot 3: Newer unverified secondary lead invalidates older official currentness without being promoted
runTest("Currentness Slot 3 — Newer unverified secondary lead blocks currentness and stays unverified", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const novOfficial: VerifiedSource = {
    title: "CBN Communique No. 160 — October 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique160.pdf",
    domain: "cbn.gov.ng",
    snippet: "On October 20, 2026, the Central Bank of Nigeria Monetary Policy Committee retained the Monetary Policy Rate (MPR) at 25.00%.",
    publishedAt: "2026-10-20",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const newerSecondary: VerifiedSource = {
    title: "PM News: CBN cuts MPR to 23% on December 15, 2026",
    url: "https://pmnewsnigeria.com/2026/12/15/cbn-cuts-mpr-23/",
    domain: "pmnewsnigeria.com",
    snippet: "On December 15, 2026, the Central Bank of Nigeria (CBN) reduced the Monetary Policy Rate (MPR) to 23%.",
    publishedAt: "2026-12-15",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "SECONDARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [novOfficial, newerSecondary], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, false, "Newer Dec 15 lead must prevent Oct 20 source from establishing currentness");
  assert.equal(res.status, "PARTIAL_EVIDENCE");
  assert.equal(res.verifiedSources.some((s) => s.domain === "pmnewsnigeria.com"), false, "Newer secondary lead must NOT become verified");
  assert.equal(res.unverifiedLeads.some((s) => s.domain === "pmnewsnigeria.com"), true, "Newer secondary lead must remain in unverifiedLeads");
});

// Currentness Fact Slot 4: Historical July 2025 query gets NO currentness slot and achieves VERIFIED
runTest("Currentness Slot 4 — Historical July 2025 query has no currentness slot and stays VERIFIED", () => {
  const topic = "What was Nigeria's MPR in July 2025?";
  const slots = extractRequestedFactSlots(topic, "2026-12-21");
  assert.equal(slots.some((s) => s.kind === "currentness"), false, "Historical query must NOT acquire a currentness slot");

  const julyOfficial: VerifiedSource = {
    title: "CBN Communique No. 155 — July 2025 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
    domain: "cbn.gov.ng",
    snippet: "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee retained the Monetary Policy Rate (MPR) at 27.50%.",
    publishedAt: "2025-07-22",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [julyOfficial], { referenceDate: "2026-12-21" });
  assert.equal(res.status, "VERIFIED");
});

// Currentness Fact Slot 5: Newer webpage publishedAt cannot override older decision date in text
runTest("Currentness Slot 5 — Newer webpage publishedAt does not override older decision date", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const republishedOldDecision: VerifiedSource = {
    title: "CBN Archive: July 2025 MPC Decision",
    url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
    domain: "cbn.gov.ng",
    snippet: "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee retained the Monetary Policy Rate (MPR) at 27.50%.",
    publishedAt: "2026-12-10",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [republishedOldDecision], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, false, "Webpage publishedAt 2026-12-10 must NOT mask July 22, 2025 decision date");
  assert.equal(res.status, "PARTIAL_EVIDENCE");
});

// Currentness Fact Slot 6: Undated source cannot establish currentness without another reliable current-state signal
runTest("Currentness Slot 6 — Undated source cannot establish currentness", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const undatedOfficial: VerifiedSource = {
    title: "CBN Monetary Policy Rate Overview",
    url: "https://www.cbn.gov.ng/MonetaryPolicy/mpr-overview.html",
    domain: "cbn.gov.ng",
    snippet: "The Central Bank of Nigeria Monetary Policy Committee sets the Monetary Policy Rate (MPR) at 27.50%.",
    publishedAt: null,
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [undatedOfficial], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, false, "Undated source must NOT establish currentness");
  assert.equal(res.status, "PARTIAL_EVIDENCE");
});

// Percentage Fact-Slot Format Regression: 27.50%, 23.00%., 27.50% , 25 bps, and 27.50 percent via partitionAndVerifyTopicSources
runTest("Percentage Slot — '27.50%', '23.00%.', '27.50% ', '25 bps', and '27.50 percent' all pass verification", () => {
  const topic = "What was Nigeria's MPR in July 2025?";
  const snippets = [
    "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee held MPR at 27.50%",
    "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee set MPR at 23.00%.",
    "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee held MPR at 27.50% on inflation concerns.",
    "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee raised MPR by 25 bps in Abuja.",
    "On July 22, 2025, the Central Bank of Nigeria Monetary Policy Committee held MPR at 27.50 percent.",
  ];
  for (const snippet of snippets) {
    const src: VerifiedSource = {
      title: "CBN Communique No. 155 — July 2025 MPC Decisions",
      url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
      domain: "cbn.gov.ng",
      snippet,
      publishedAt: "2025-07-22",
      provider: "flowda_search",
      urlResolved: true,
      sourceTier: "PRIMARY",
    };
    const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
    const pctSlot = res.factSlots.find((s) => s.kind === "percentage");
    assert.ok(pctSlot, `Expected percentage slot for snippet: ${snippet}`);
    assert.equal(pctSlot.supported, true, `Expected percentage slot supported for snippet: "${snippet}"`);
    assert.equal(res.status, "VERIFIED", `Expected VERIFIED for snippet: "${snippet}", got ${res.status}: ${res.evidenceNote}`);
  }
});

// Projection Date Guard 1: Old official document mentioning a future/2026 projection date must NOT establish currentness
runTest("Projection Date 1 — Old July 2025 decision with 2026 projection/target date stays PARTIAL_EVIDENCE", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const oldWithProjection: VerifiedSource = {
    title: "CBN Communique No. 155 — July 2025 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
    domain: "cbn.gov.ng",
    snippet:
      "On July 22, 2025, the Central Bank of Nigeria MPC retained MPR at 27.50%, projecting inflation moderation by October 15, 2026 and December 31, 2026.",
    publishedAt: "2025-07-22",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [oldWithProjection], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, false, "Projection dates in an old document must NOT establish currentness");
  assert.equal(res.status, "PARTIAL_EVIDENCE");
});

// Projection Date 2: Secondary lead with future forecast date must NOT block a valid recent official decision
runTest("Projection Date 2 — Future forecast date in secondary lead does not block recent official decision", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const recentOfficial: VerifiedSource = {
    title: "CBN Communique No. 161 — November 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
    domain: "cbn.gov.ng",
    snippet:
      "On November 24, 2026, the Central Bank of Nigeria Monetary Policy Committee set the Monetary Policy Rate (MPR) at 23.00%, targeting single-digit inflation by December 31, 2027.",
    publishedAt: "2026-11-24",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const forecastLead: VerifiedSource = {
    title: "Analysts project CBN rate path through June 15, 2027",
    url: "https://nairametrics.com/2026/11/25/analysts-mpr-forecast-2027/",
    domain: "nairametrics.com",
    snippet:
      "On November 25, 2026, analysts project the Central Bank of Nigeria (CBN) could adjust MPR by June 15, 2027.",
    publishedAt: "2026-11-25",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "SECONDARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [recentOfficial, forecastLead], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, true, "Future forecast date June 15, 2027 in secondary lead must not invalidate Nov 24, 2026 decision");
  assert.equal(res.status, "VERIFIED");
});

// Date Filter Refinement 1-7: Edge cases for projection language, multiple dates, arrived effective dates, and future events
runTest("Date Filter 1 — Genuine decision date preceded by 'inflation outlook' in same sentence passes", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const src: VerifiedSource = {
    title: "CBN Communique No. 161 — November 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
    domain: "cbn.gov.ng",
    snippet: "Given the inflation outlook, the Central Bank of Nigeria MPC met on November 24, 2026, and retained the Monetary Policy Rate (MPR) at 23.00%.",
    publishedAt: "2026-11-24",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  assert.equal(res.status, "VERIFIED");
});

runTest("Date Filter 2 — Genuine decision date preceded by 'expected review' in same sentence passes", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const src: VerifiedSource = {
    title: "CBN Communique No. 161 — November 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
    domain: "cbn.gov.ng",
    snippet: "Following its expected review, the Central Bank of Nigeria MPC met on November 24, 2026 and set the Monetary Policy Rate (MPR) at 23.00%.",
    publishedAt: "2026-11-24",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  assert.equal(res.status, "VERIFIED");
});

runTest("Date Filter 3 — Multiple dates in one sentence (old comparison date + newer decision date) passes", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const src: VerifiedSource = {
    title: "CBN Communique No. 161 — November 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
    domain: "cbn.gov.ng",
    snippet: "Compared with July 22, 2025, on November 24, 2026 the Central Bank of Nigeria MPC set the Monetary Policy Rate (MPR) at 23.00%.",
    publishedAt: "2026-11-24",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  assert.equal(res.status, "VERIFIED");
});

runTest("Date Filter 4 — Projection language in one sentence followed by decision date in next sentence passes", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const src: VerifiedSource = {
    title: "CBN Communique No. 161 — November 2026 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Communique161.pdf",
    domain: "cbn.gov.ng",
    snippet: "The inflation outlook remains elevated. On November 24, 2026, the Central Bank of Nigeria MPC held the Monetary Policy Rate (MPR) at 23.00%.",
    publishedAt: "2026-11-24",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  assert.equal(res.status, "VERIFIED");
});

runTest("Date Filter 5 — Arrived effective date > 14 days after publication passes currentness", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR) regulation?";
  const src: VerifiedSource = {
    title: "Official CBN Regulation Notice — Effective November 2026",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Notice-Oct2026.pdf",
    domain: "cbn.gov.ng",
    snippet: "Official notice published October 1, 2026: the new Central Bank of Nigeria Monetary Policy Rate (MPR) regulation at 23.00% takes effect November 1, 2026.",
    publishedAt: "2026-10-01",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, true, "Arrived effective date November 1, 2026 should establish currentness on Dec 21, 2026");
  assert.equal(res.status, "VERIFIED");
});

runTest("Date Filter 6 — Old document with future projection date still fails currentness", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const src: VerifiedSource = {
    title: "CBN Communique No. 155 — July 2025 MPC Decisions",
    url: "https://www.cbn.gov.ng/Out/2025/MPD/Communique155.pdf",
    domain: "cbn.gov.ng",
    snippet: "On July 22, 2025, the Central Bank of Nigeria MPC held the Monetary Policy Rate (MPR) at 27.50%, projecting inflation moderation by November 15, 2026.",
    publishedAt: "2025-07-22",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  assert.equal(res.status, "PARTIAL_EVIDENCE");
});

runTest("Date Filter 7 — Future scheduled event is not mistaken for a completed decision", () => {
  const topic = "What is Nigeria's latest Monetary Policy Rate (MPR)?";
  const src: VerifiedSource = {
    title: "CBN MPC Schedule — December 2026",
    url: "https://www.cbn.gov.ng/Out/2026/MPD/Schedule.pdf",
    domain: "cbn.gov.ng",
    snippet: "The Central Bank of Nigeria Monetary Policy Rate (MPR) review at 23.00% is scheduled for December 28, 2026.",
    publishedAt: "2026-12-01",
    provider: "flowda_search",
    urlResolved: true,
    sourceTier: "PRIMARY",
  };
  const res = partitionAndVerifyTopicSources(topic, [src], { referenceDate: "2026-12-21" });
  const cSlot = res.factSlots.find((s) => s.kind === "currentness");
  assert.ok(cSlot);
  assert.equal(cSlot.supported, false, "Future scheduled event Dec 28, 2026 must NOT establish currentness on Dec 21, 2026");
  assert.equal(res.status, "PARTIAL_EVIDENCE");
});

const failed = results.filter((r) => !r.passed);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) {
  process.exit(1);
}
