import fs from "fs";

const env = fs.readFileSync(".env", "utf8");
const key = env.match(/GEMINI_API_KEY="?([^\r\n"]+)/)?.[1] || "";
console.log("Key prefix:", key.slice(0, 8), "len:", key.length);

const models = [
  "gemini-2.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.8-flash",
];

for (const m of models) {
  const t0 = Date.now();
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Say OK" }] }] }),
        signal: AbortSignal.timeout(6000),
      }
    );
    const text = await res.text();
    console.log(m, "HTTP", res.status, "in", Date.now() - t0, "ms ->", text.slice(0, 220).replace(/\s+/g, " "));
  } catch (e) {
    console.log(m, "FETCH ERR in", Date.now() - t0, "ms ->", e.name, e.message);
  }
}
