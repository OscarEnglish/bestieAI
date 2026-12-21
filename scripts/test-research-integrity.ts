import assert from "node:assert/strict";
import {
  decomposeResearchTopics,
  buildContextualSearchQuery,
  buildConciseSearchQuery,
  extractRelevanceAnchors,
  scoreAndFilterSources,
  selectFlowdaCandidatesForExtraction,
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

const failed = results.filter((r) => !r.passed);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) {
  process.exit(1);
}
