// api/chat.js — Vercel Serverless v5.0 Parallel AI Collaborator

const ALLOWED = [
  "https://giing.mobie.in",
  "http://giing.mobie.in",
  "https://api-giing.vercel.app"
];

const ipHits = new Map();
const recentReq = new Map();

function checkAntiSpam(ip, fp) {
  const now = Date.now();
  const r = ipHits.get(ip) || { c: 0, t: now + 60000 };
  if (now > r.t) { r.c = 1; r.t = now + 60000; } else { r.c++; }
  ipHits.set(ip, r);
  if (r.c > 16) return "Terlalu banyak permintaan. Tunggu 1 menit.";

  const last = recentReq.get(fp) || 0;
  if (now - last < 2500) return "Permintaan ganda terdeteksi. Tunggu sebentar.";
  recentReq.set(fp, now);
  if (recentReq.size > 300) recentReq.clear();
  return null;
}

async function postJSON(url, headers, body, ms = 14000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || "HTTP " + res.status);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function parseAIJson(raw) {
  const clean = String(raw || "").replace(/```json|```/gi, "").trim();
  const s = clean.indexOf("{"), e = clean.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("Output bukan JSON");
  const obj = JSON.parse(clean.slice(s, e + 1));
  if (!Array.isArray(obj.hooks) || obj.hooks.length < 3) throw new Error("Hook kurang");
  return obj;
}

async function callGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("NO_KEY");
  const attempts = [
    { model: "gemini-2.5-flash", noThink: true },
    { model: "gemini-2.5-flash-lite", noThink: true },
    { model: "gemini-2.0-flash", noThink: false }
  ];
  let lastErr = "Gemini gagal";

  for (const a of attempts) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${a.model}:generateContent?key=${key}`;
      const genCfg = { temperature: 0.82, maxOutputTokens: 2600, responseMimeType: "application/json" };
      if (a.noThink) genCfg.thinkingConfig = { thinkingBudget: 0 };

      const d = await postJSON(url, {}, {
        contents: [{ parts: [{ text: "Kamu Creative Director konten viral Indonesia. Pahami nuansa topik secara akurat (vlog santai jangan dijadikan ceramah bisnis!). Balas HANYA JSON valid.\n\n" + prompt }] }],
        generationConfig: genCfg
      }, 13000);

      const parts = d.candidates?.[0]?.content?.parts || [];
      const txt = parts.map(p => p.text || "").join("").trim();
      return { name: "Gemini Turbo", data: parseAIJson(txt) };
    } catch (e) { lastErr = e.message; }
  }
  throw new Error("Gemini: " + lastErr);
}

async function callGroq(prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("NO_KEY");
  const models = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
  let lastErr = "Groq gagal";
  for (const model of models) {
    try {
      const d = await postJSON(
        "https://api.groq.com/openai/v1/chat/completions",
        { Authorization: "Bearer " + key },
        {
          model, temperature: 0.8, max_tokens: 2000,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Kamu copywriter hook viral 3 detik Indonesia (9-14 kata per hook, natural siap ucap TTS). Balas HANYA JSON valid." },
            { role: "user", content: prompt }
          ]
        }, 11000
      );
      return { name: "Groq Llama", data: parseAIJson(d.choices?.[0]?.message?.content) };
    } catch (e) { lastErr = e.message; }
  }
  throw new Error("Groq: " + lastErr);
}

async function callOpenRouter(prompt) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("NO_KEY");
  const models = [
    "openrouter/free",
    "google/gemma-3-27b-it:free",
    "meta-llama/llama-3.3-70b-instruct:free"
  ];
  let lastErr = "OpenRouter gagal";
  for (const model of models) {
    try {
      const d = await postJSON(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          Authorization: "Bearer " + key,
          "HTTP-Referer": "https://giing.mobie.in",
          "X-Title": "Giing Hook Studio"
        },
        {
          model, max_tokens: 2000, temperature: 0.8,
          messages: [
            { role: "system", content: "Balas HANYA JSON murni berbahasa Indonesia tanpa markdown atau teks tambahan." },
            { role: "user", content: prompt }
          ]
        }, 13000
      );
      return { name: "OpenRouter AI", data: parseAIJson(d.choices?.[0]?.message?.content) };
    } catch (e) { lastErr = e.message; }
  }
  throw new Error("OpenRouter: " + lastErr);
}

async function callDeepSeek(prompt, userKey) {
  if (!userKey || !userKey.startsWith("sk-")) throw new Error("NO_KEY");
  const d = await postJSON(
    "https://api.deepseek.com/v1/chat/completions",
    { Authorization: "Bearer " + userKey },
    {
      model: "deepseek-chat", max_tokens: 2000,
      messages: [
        { role: "system", content: "Balas HANYA JSON valid berbahasa Indonesia." },
        { role: "user", content: prompt }
      ]
    }, 14000
  );
  return { name: "DeepSeek BYOK", data: parseAIJson(d.choices?.[0]?.message?.content) };
}

function mergeParallelResults(results) {
  const find = k => results.find(r => r.name.toLowerCase().includes(k));
  const gem = find("gemini"), grq = find("groq"), otr = find("openrouter");
  const primary = gem || grq || otr || results[0];
  const partner = grq || otr || gem || results[0];

  const mergedHooks = [];
  for (let i = 0; i < 5; i++) {
    const srcA = i % 2 === 0 ? primary : partner;
    const srcB = i % 2 === 0 ? partner : primary;
    const hA = srcA.data.hooks[i], hB = srcB.data.hooks[i];
    const pick = hA || hB || results[0].data.hooks[i];
    if (!pick) continue;

    const bestScript = String(hB?.script || "").length > String(pick.script || "").length
      ? hB.script : (pick.script || "");

    mergedHooks.push({
      label: pick.label || `Hook Psikologis #${i + 1}`,
      text: String(pick.text || "").trim(),
      intonation: pick.intonation || hB?.intonation || "Tekankan kata kunci pertama dengan artikulasi jelas.",
      visual: pick.visual || hB?.visual || "Mulai langsung pada aksi utama + teks 3 kata kontras.",
      script: bestScript,
      by: srcA.name
    });
  }

  const tags = Array.from(new Set([
    ...(Array.isArray(primary.data.hashtags) ? primary.data.hashtags : []),
    ...(Array.isArray(partner.data.hashtags) ? partner.data.hashtags : [])
  ])).slice(0, 10);

  return {
    providers: results.map(r => r.name),
    mode: results.length > 1 ? "Kolaborasi Paralel" : "Turbo AI",
    data: {
      intent_summary: primary.data.intent_summary || partner.data.intent_summary || "",
      audience: primary.data.audience || partner.data.audience || "",
      emotion: partner.data.emotion || primary.data.emotion || "",
      angle: primary.data.angle || partner.data.angle || "",
      hashtags: tags,
      hooks: mergedHooks
    }
  };
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  res.setHeader("Access-Control-Allow-Origin", ALLOWED.includes(origin) ? origin : "https://giing.mobie.in");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method === "GET") {
    return res.status(200).json({
      status: "ONLINE",
      version: "5.0-collab-viral-engine",
      endpoint: "/api/chat",
      keys_detected: {
        groq: Boolean(process.env.GROQ_API_KEY),
        gemini: Boolean(process.env.GEMINI_API_KEY),
        openrouter: Boolean(process.env.OPENROUTER_API_KEY)
      }
    });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Gunakan POST." });

  let body = req.body || {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const prompt = String(body.prompt || body.messages?.[body.messages.length - 1]?.content || "").slice(0, 3400).trim();
  if (!prompt) return res.status(400).json({ error: "Prompt kosong." });

  const ip = (req.headers["x-forwarded-for"] || "anon").split(",")[0].trim();
  const spamErr = checkAntiSpam(ip, ip + ":" + prompt.slice(0, 70));
  if (spamErr) return res.status(429).json({ error: spamErr });

  const userKey = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const tasks = [];
  if (process.env.GEMINI_API_KEY) tasks.push(callGemini(prompt));
  if (process.env.GROQ_API_KEY) tasks.push(callGroq(prompt));
  if (process.env.OPENROUTER_API_KEY) tasks.push(callOpenRouter(prompt));
  if (userKey.startsWith("sk-")) tasks.push(callDeepSeek(prompt, userKey));

  if (!tasks.length) return res.status(503).json({ error: "API key Vercel belum diatur." });

  const settled = await Promise.allSettled(tasks);
  const winners = settled.filter(s => s.status === "fulfilled").map(s => s.value);
  const errs = settled.filter(s => s.status === "rejected").map(s => s.reason?.message || "err");

  if (!winners.length) return res.status(502).json({ error: errs.join(" | ") });
  return res.status(200).json(mergeParallelResults(winners));
};
