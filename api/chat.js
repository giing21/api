// api/chat.js — Vercel Serverless Function (Zero Dependencies)

const ALLOWED_ORIGINS = [
  "https://giing.mobie.in",
  "http://giing.mobie.in",
  "https://api-giing.vercel.app](https://api-giing.vercel.app"
];

// Rate limiter ringan di memori (maks 12 request/menit per IP)
const ipHits = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const rec = ipHits.get(ip) || { count: 0, reset: now + 60000 };
  if (now > rec.reset) { rec.count = 1; rec.reset = now + 60000; }
  else rec.count++;
  ipHits.set(ip, rec);
  return rec.count > 12;
}

async function fetchJSON(url, opts, ms = 18000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return data;
  } finally {
    clearTimeout(t);
  }
}

export default async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Gunakan metode POST." });

  const ip = (req.headers["x-forwarded-for"] || "anon").split(",")[0].trim();
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: "Terlalu cepat! Tunggu 1 menit lalu coba lagi." });
  }

  const { messages, jsonMode = true } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "Format messages tidak valid." });
  }

  // Batasi panjang input agar tidak disalahgunakan
  const safeMessages = messages.slice(-4).map(m => ({
    role: m.role === "system" ? "system" : "user",
    content: String(m.content || "").slice(0, 2500)
  }));

  // OPSI 0: Jika user mengirim key DeepSeek pribadi (BYOK seperti server.js awal)
  const userKey = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (userKey && userKey.startsWith("sk-")) {
    try {
      const data = await fetchJSON("https://api.deepseek.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${userKey}` },
        body: JSON.stringify({ model: "deepseek-chat", messages: safeMessages, max_tokens: 1100 })
      });
      return res.status(200).json({ provider: "DeepSeek (BYOK)", content: data.choices?.[0]?.message?.content || "" });
    } catch (e) {
      return res.status(502).json({ error: "DeepSeek error: " + e.message });
    }
  }

  // LAPIS 1: GROQ FREE TIER (Utama — Super Cepat)
  if (process.env.GROQ_API_KEY) {
    try {
      const payload = {
        model: "llama-3.3-70b-versatile",
        messages: safeMessages,
        temperature: 0.75,
        max_tokens: 1100
      };
      if (jsonMode) payload.response_format = { type: "json_object" };

      const data = await fetchJSON("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`
        },
        body: JSON.stringify(payload)
      });
      return res.status(200).json({ provider: "Groq Llama 3.3 70B", content: data.choices?.[0]?.message?.content || "" });
    } catch (err) {
      console.warn("Groq fallback:", err.message);
    }
  }

  // LAPIS 2: GOOGLE GEMINI 3.8 FLASH FREE TIER (Cadangan Utama — Bahasa Indonesia Natural)
  if (process.env.GEMINI_API_KEY) {
    try {
      const joined = safeMessages.map(m => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n");
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const data = await fetchJSON(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: joined }] }],
          generationConfig: {
            temperature: 0.75,
            maxOutputTokens: 1200,
            ...(jsonMode ? { responseMimeType: "application/json" } : {})
          }
        })
      });
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (text) return res.status(200).json({ provider: "Gemini 3.8 Flash", content: text });
    } catch (err) {
      console.warn("Gemini fallback:", err.message);
    }
  }

  // LAPIS 3: OPENROUTER FREE MODEL (Cadangan Terakhir)
  if (process.env.OPENROUTER_API_KEY) {
    try {
      const data = await fetchJSON("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          "HTTP-Referer": "https://giing.mobie.in",
          "X-Title": "Giing Auto-Hook Studio"
        },
        body: JSON.stringify({
          model: "openrouter/free",
          messages: safeMessages,
          max_tokens: 1100
        })
      });
      return res.status(200).json({ provider: "OpenRouter Free", content: data.choices?.[0]?.message?.content || "" });
    } catch (err) {
      console.warn("OpenRouter fallback:", err.message);
    }
  }

  return res.status(503).json({
    error: "Semua server AI sedang padat/limit. Mesin otomatis beralih ke mode lokal."
  });
                                   }
