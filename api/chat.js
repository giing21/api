// api/chat.js — Vercel Serverless Multi-AI Parallel Collaborator (Zero Dependencies)

const ALLOWED = [
  "https://giing.mobie.in",
  "http://giing.mobie.in",
  "https://api-giing.vercel.app"
];

const ipHits = new Map();
const recentReq = new Map();

function checkAntiSpam(ip, fingerprint) {
  const now = Date.now();
  const r = ipHits.get(ip) || { c: 0, t: now + 60000 };
  if (now > r.t) { r.c = 1; r.t = now + 60000; } else { r.c++; }
  ipHits.set(ip, r);
  if (r.c > 12) return "Terlalu banyak permintaan. Tunggu 1 menit.";

  const last = recentReq.get(fingerprint) || 0;
  if (now - last < 4000) return "Permintaan ganda terdeteksi. Tunggu sebentar.";
  recentReq.set(fingerprint, now);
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
  if (s === -1 || e === -1) throw new Error("Bukan JSON");
  const obj = JSON.parse(clean.slice(s, e + 1));
  if (!Array.isArray(obj.hooks) || obj.hooks.length < 3) throw new Error("Hook kurang");
  return obj;
}

async function callGroq(prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("NO_KEY");
  const models = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
  for (const model of models) {
    try {
      const d = await postJSON(
        "https://api.groq.com/openai/v1/chat/completions",
        { Authorization: "Bearer " + key },
        {
          model,
          temperature: 0.75,
          max_tokens: 1200,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Kamu spesialis hook viral 3 detik yang tajam, singkat, dan emosional (Bahasa Indonesia). Balas hanya JSON murni." },
            { role: "user", content: prompt }
          ]
        }
      );
      return { name: "Groq " + (model.includes("70b") ? "Llama 70B" : "Llama 8B"), data: parseAIJson(d.choices?.[0]?.message?.content) };
    } catch {}
  }
  throw new Error("Groq gagal");
}

async function callGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("NO_KEY");
  const models = ["gemini-2.5-flash", "gemini-2.0-flash"];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
      const d = await postJSON(url, {}, {
        contents: [{ parts: [{ text: "Kamu pakar strategi konten, storytelling, dan psikologi audiens Indonesia. Balas HANYA JSON valid.\n\n" + prompt }] }],
        generationConfig: { temperature: 0.75, maxOutputTokens: 1300, responseMimeType: "application/json" }
      });
      const txt = d.candidates?.[0]?.content?.parts?.[0]?.text;
      return { name: "Gemini Flash", data: parseAIJson(txt) };
    } catch {}
  }
  throw new Error("Gemini gagal");
}

async function callOpenRouter(prompt) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("NO_KEY");
  const d = await postJSON(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      Authorization: "Bearer " + key,
      "HTTP-Referer": "https://giing.mobie.in",
      "X-Title": "Giing Hook Studio"
    },
    {
      model: "openrouter/free",
      max_tokens: 1200,
      messages: [
        { role: "system", content: "Jawab hanya JSON valid berbahasa Indonesia." },
        { role: "user", content: prompt }
      ]
    }
  );
  return { name: "OpenRouter Free", data: parseAIJson(d.choices?.[0]?.message?.content) };
}

async function callDeepSeek(prompt, userKey) {
  if (!userKey || !userKey.startsWith("sk-")) throw new Error("NO_KEY");
  const d = await postJSON(
    "https://api.deepseek.com/v1/chat/completions",
    { Authorization: "Bearer " + userKey },
    {
      model: "deepseek-chat",
      max_tokens: 1200,
      messages: [
        { role: "system", content: "Jawab hanya JSON valid berbahasa Indonesia." },
        { role: "user", content: prompt }
      ]
    }
  );
  return { name: "DeepSeek BYOK", data: parseAIJson(d.choices?.[0]?.message?.content) };
}

function mergeParallelResults(results) {
  const byName = name => results.find(r => r.name.toLowerCase().includes(name));
  const groq = byName("groq");
  const gemini = byName("gemini");
  const primary = gemini || groq || results[0];
  const punchy = groq || gemini || results[0];

  // Kolaborasi: Hook 1-3 (tajam/pattern interrupt) prioritaskan Groq, Hook 4-5 & riset audiens prioritaskan Gemini
  const mergedHooks = [];
  for (let i = 0; i < 5; i++) {
    const srcA = i < 3 ? punchy : primary;
    const srcB = i < 3 ? primary : punchy;
    const hA = srcA.data.hooks[i];
    const hB = srcB.data.hooks[i];
    const pick = hA || hB || results[0].data.hooks[i];
    if (!pick) continue;

    // Ambil skrip yang paling lengkap dari kolaborasi
    const bestScript = (hB?.script && String(hB.script).length > String(pick.script || "").length)
      ? hB.script : (pick.script || "");

    mergedHooks.push({
      label: pick.label || `Hook Psikologis #${i + 1}`,
      text: String(pick.text || "").trim(),
      intonation: pick.intonation || hB?.intonation || "Tekankan kata pertama dengan jeda tegas.",
      visual: pick.visual || hB?.visual || "Tampilkan teks 3 kata kunci besar di detik ke-1.",
      script: bestScript,
      by: srcA.name
    });
  }

  return {
    providers: results.map(r => r.name),
    mode: results.length > 1 ? "Kolaborasi Paralel" : "AI Tunggal",
    data: {
      audience: primary.data.audience || punchy.data.audience || "",
      emotion: punchy.data.emotion || primary.data.emotion || "",
      angle: primary.data.angle || punchy.data.angle || "",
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
      version: "3.0-parallel-collab",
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
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const prompt = String(body.prompt || body.messages?.[body.messages.length - 1]?.content || "").slice(0, 2600).trim();
  if (!prompt) return res.status(400).json({ error: "Prompt kosong." });

  const ip = (req.headers["x-forwarded-for"] || "anon").split(",")[0].trim();
  const spamErr = checkAntiSpam(ip, ip + ":" + prompt.slice(0, 80));
  if (spamErr) return res.status(429).json({ error: spamErr });

  const userKey = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const tasks = [];
  if (process.env.GROQ_API_KEY) tasks.push(callGroq(prompt));
  if (process.env.GEMINI_API_KEY) tasks.push(callGemini(prompt));
  if (process.env.OPENROUTER_API_KEY) tasks.push(callOpenRouter(prompt));
  if (userKey.startsWith("sk-")) tasks.push(callDeepSeek(prompt, userKey));

  if (!tasks.length) {
    return res.status(503).json({ error: "Belum ada API key di Environment Variables Vercel." });
  }

  const settled = await Promise.allSettled(tasks);
  const winners = settled.filter(s => s.status === "fulfilled").map(s => s.value);

  if (!winners.length) {
    return res.status(502).json({ error: "Semua AI server sedang sibuk/limit. Beralih ke mode lokal." });
  }

  return res.status(200).json(mergeParallelResults(winners));
};
