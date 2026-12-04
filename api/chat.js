// api/chat.js — Hardened Serverless Engine (Stealth + Guard + Anti-Hijack)

const ALLOWED = [
  "https://giing.mobie.in",
  "http://giing.mobie.in"
];
const GUARD_TOKEN = "gng-hk-guard-2026";

const ipStore = new Map();
const INJECTION_RE = /(ignore\s+(all\s+)?previous|abaikan\s+instruksi|system\s*prompt|reveal\s+prompt|process\.env|api[_\s-]?key|jailbreak|<\s*script|javascript:|onerror\s*=)/i;
const URL_RE = /(https?:\/\/|www\.|\.[a-z]{2,4}\/)/i;

function checkRateGuard(ip, fp) {
  const now = Date.now();
  const rec = ipStore.get(ip) || {
    lastAt: 0, minCount: 0, minReset: now + 60000,
    hrCount: 0, hrReset: now + 3600000, lastFp: "", lastFpAt: 0
  };

  if (now > rec.minReset) { rec.minCount = 0; rec.minReset = now + 60000; }
  if (now > rec.hrReset) { rec.hrCount = 0; rec.hrReset = now + 3600000; }

  if (now - rec.lastAt < 8000) return "Mohon tunggu beberapa detik sebelum mencoba lagi.";
  if (rec.lastFp === fp && now - rec.lastFpAt < 20000) return "Topik yang sama baru saja diproses.";
  if (rec.minCount >= 4) return "Batas kecepatan tercapai. Tunggu 1 menit.";
  if (rec.hrCount >= 25) return "Batas pemakaian jam ini tercapai. Coba lagi nanti.";

  rec.lastAt = now;
  rec.minCount++;
  rec.hrCount++;
  rec.lastFp = fp;
  rec.lastFpAt = now;
  ipStore.set(ip, rec);
  if (ipStore.size > 400) ipStore.clear();
  return null;
}

function sanitizeTopic(raw) {
  const clean = String(raw || "")
    .replace(/[<>{}[\]`$\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 4 || clean.length > 160) return { err: "Topik harus 4–160 karakter." };
  if (INJECTION_RE.test(clean)) return { err: "Input tidak diizinkan oleh sistem keamanan." };
  if (URL_RE.test(clean)) return { err: "Jangan masukkan tautan/link di kolom topik." };
  if (/(.)\1{5,}/.test(clean)) return { err: "Terdeteksi karakter spam berulang." };
  return { text: clean };
}

function buildSecurePrompt(payload) {
  const niche = ["umum","jualan","edukasi","gaming","cerita"].includes(payload.niche) ? payload.niche : "umum";
  const tone = ["santai","tegas","misterius"].includes(payload.tone) ? payload.tone : "santai";
  const platMap = {
    tiktok: "TikTok FYP (cepat, punchy, obrolan harian)",
    reels: "Instagram Reels (relatable, bernilai simpan)",
    shorts: "YouTube Shorts (padat rasa penasaran)",
    shopee: "Shopee Video (soft-selling jujur, bukti nyata)"
  };
  const plat = platMap[payload.platform] || platMap.tiktok;
  const vibeNote = payload.vibe === "sensory_vlog"
    ? "Nuansa vlog/hiburan/kuliner/suasana (JANGAN jadikan ceramah bisnis atau kata '90% orang gagal')."
    : "Nuansa solusi praktis, edukasi, atau bisnis sesuai konteks topik.";
  const fact = String(payload.webFact || "").replace(/[<>{}]/g, "").slice(0, 220);

  return [
    "Buat strategi konten dan 5 hook viral Bahasa Indonesia siap ucap (target retensi 3 detik tertinggi).",
    `Topik konten: "${payload.topic}"`,
    `Kategori: ${niche} | Gaya bahasa: ${tone} | Platform: ${plat}`,
    vibeNote,
    fact ? `Konteks pendukung: ${fact}` : "",
    "ATURAN WAJIB:",
    "1. Panjang tiap hook WAJIB 9–14 kata saja (pas 2.8–4.2 detik saat dibaca).",
    "2. Kosakata natural kreator Indonesia, tajam, konkret, tidak klise, tanpa emoji berlebihan.",
    "3. Buat 5 pola psikologis berbeda yang 100% relevan dengan topik.",
    "4. Berikan 10 hashtag Indonesia spesifik dalam array 'hashtags'.",
    "5. Di tiap hook sertakan script lengkap: [HOOK], [JEMBATAN], [ISI 3 POIN], [CTA].",
    'Balas HANYA JSON valid: {"intent_summary":"...","audience":"...","emotion":"...","angle":"...","hashtags":["#tag1"],"hooks":[{"label":"...","text":"9-14 kata","intonation":"...","visual":"...","script":"..."}]}'
  ].filter(Boolean).join("\n");
}

async function postJSON(url, headers, body, ms = 13500) {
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
    if (!res.ok) throw new Error("HTTP " + res.status);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function parseAIJson(raw) {
  const clean = String(raw || "").replace(/```json|```/gi, "").trim();
  const s = clean.indexOf("{"), e = clean.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("INVALID");
  const obj = JSON.parse(clean.slice(s, e + 1));
  if (!Array.isArray(obj.hooks) || obj.hooks.length < 3) throw new Error("SHORT");
  return obj;
}

async function callPrimary(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("OFF");
  const list = [
    { m: "gemini-2.5-flash", nt: true },
    { m: "gemini-2.5-flash-lite", nt: true },
    { m: "gemini-2.0-flash", nt: false }
  ];
  for (const x of list) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${x.m}:generateContent?key=${key}`;
      const genCfg = { temperature: 0.82, maxOutputTokens: 2500, responseMimeType: "application/json" };
      if (x.nt) genCfg.thinkingConfig = { thinkingBudget: 0 };
      const d = await postJSON(url, {}, {
        contents: [{ parts: [{ text: "Kamu Creative Director konten media sosial Indonesia. Balas HANYA JSON valid.\n\n" + prompt }] }],
        generationConfig: genCfg
      }, 13000);
      const txt = (d.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
      return { role: "p", data: parseAIJson(txt) };
    } catch {}
  }
  throw new Error("FAIL");
}

async function callFast(prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("OFF");
  for (const model of ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]) {
    try {
      const d = await postJSON(
        "https://api.groq.com/openai/v1/chat/completions",
        { Authorization: "Bearer " + key },
        {
          model, temperature: 0.8, max_tokens: 2000,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Balas HANYA JSON valid berbahasa Indonesia." },
            { role: "user", content: prompt }
          ]
        }, 11000
      );
      return { role: "f", data: parseAIJson(d.choices?.[0]?.message?.content) };
    } catch {}
  }
  throw new Error("FAIL");
}

async function callBackup(prompt) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OFF");
  for (const model of ["openrouter/free", "google/gemma-3-27b-it:free", "meta-llama/llama-3.3-70b-instruct:free"]) {
    try {
      const d = await postJSON(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          Authorization: "Bearer " + key,
          "HTTP-Referer": "https://giing.mobie.in",
          "X-Title": "Creator Studio"
        },
        {
          model, max_tokens: 2000, temperature: 0.8,
          messages: [
            { role: "system", content: "Balas HANYA JSON murni berbahasa Indonesia." },
            { role: "user", content: prompt }
          ]
        }, 13000
      );
      return { role: "b", data: parseAIJson(d.choices?.[0]?.message?.content) };
    } catch {}
  }
  throw new Error("FAIL");
}

function mergeClean(results) {
  const primary = results.find(r => r.role === "p") || results[0];
  const partner = results.find(r => r.role !== primary.role) || primary;
  const hooks = [];

  for (let i = 0; i < 5; i++) {
    const a = i % 2 === 0 ? primary.data.hooks[i] : partner.data.hooks[i];
    const b = i % 2 === 0 ? partner.data.hooks[i] : primary.data.hooks[i];
    const pick = a || b || results[0].data.hooks[i];
    if (!pick) continue;
    const bestScript = String(b?.script || "").length > String(pick.script || "").length ? b.script : (pick.script || "");
    hooks.push({
      label: pick.label || `Opsi Hook #${i + 1}`,
      text: String(pick.text || "").trim(),
      intonation: pick.intonation || b?.intonation || "Tekankan kata kunci pertama dengan jelas.",
      visual: pick.visual || b?.visual || "Mulai langsung di aksi inti + teks besar 3 kata.",
      script: bestScript
    });
  }

  const hashtags = Array.from(new Set([
    ...(Array.isArray(primary.data.hashtags) ? primary.data.hashtags : []),
    ...(Array.isArray(partner.data.hashtags) ? partner.data.hashtags : [])
  ])).slice(0, 10);

  return {
    engine: results.length > 1 ? "Studio Pro • Kolaborasi Cerdas" : "Studio Pro",
    data: {
      intent_summary: primary.data.intent_summary || partner.data.intent_summary || "",
      audience: primary.data.audience || partner.data.audience || "",
      emotion: partner.data.emotion || primary.data.emotion || "",
      angle: primary.data.angle || partner.data.angle || "",
      hashtags,
      hooks
    }
  };
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  const isAllowedOrigin = ALLOWED.includes(origin);

  if (isAllowedOrigin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client-Guard");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method === "OPTIONS") return res.status(200).end();

  // Stealth GET: tidak membocorkan versi, model, ataupun status API key ke publik
  if (req.method === "GET") {
    return res.status(200).json({ status: "ok" });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Metode tidak diizinkan." });

  // Guard 1: Wajib berasal dari domain giing.mobie.in + token guard valid
  if (!isAllowedOrigin || req.headers["x-client-guard"] !== GUARD_TOKEN) {
    return res.status(403).json({ error: "Akses tidak diizinkan." });
  }

  let body = req.body || {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }

  // Guard 2: Honeypot anti-bot
  if (body.hp && String(body.hp).trim() !== "") {
    return res.status(400).json({ error: "Permintaan ditolak." });
  }

  // Guard 3: Sanitasi & anti prompt-injection
  const check = sanitizeTopic(body.topic);
  if (check.err) return res.status(400).json({ error: check.err });

  // Guard 4: Rate-limit per IP (cooldown + menit + jam)
  const ip = (req.headers["x-forwarded-for"] || "anon").split(",")[0].trim();
  const limitErr = checkRateGuard(ip, check.text.toLowerCase());
  if (limitErr) return res.status(429).json({ error: limitErr });

  const prompt = buildSecurePrompt({ ...body, topic: check.text });
  const tasks = [];
  if (process.env.GEMINI_API_KEY) tasks.push(callPrimary(prompt));
  if (process.env.GROQ_API_KEY) tasks.push(callFast(prompt));
  if (process.env.OPENROUTER_API_KEY) tasks.push(callBackup(prompt));
  if (!tasks.length) return res.status(503).json({ error: "Layanan sedang sibuk." });

  const settled = await Promise.allSettled(tasks);
  const winners = settled.filter(s => s.status === "fulfilled").map(s => s.value);
  if (!winners.length) return res.status(503).json({ error: "Layanan sedang padat. Coba sebentar lagi." });

  return res.status(200).json(mergeClean(winners));
};
