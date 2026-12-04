// api/chat.js — Audit Patch (Anti-504 + Strict Whitelist + Stealth)
const ORIGIN_OK = /^https?:\/\/(www\.)?giing\.mobie\.in$/i;
const GUARD = "gng-hk-26";
const NICHE_OK = new Set(["umum", "jualan", "edukasi", "gaming", "cerita"]);
const TONE_OK = new Set(["santai", "tegas", "misterius"]);
const PLAT_OK = new Set(["tiktok", "reels", "shorts", "shopee"]);
const BAD_RE = /(ignore\s+(all\s+)?previous|abaikan\s+instruksi|system\s*prompt|process\.env|api[_\s-]?key|jailbreak|<\s*script|javascript:|https?:\/\/|www\.)/i;
const ipMap = new Map();

function checkGuard(ip, fp) {
  const now = Date.now();
  const r = ipMap.get(ip) || { last: 0, m: 0, mt: now + 6e4, h: 0, ht: now + 36e5, fp: "", fpt: 0 };
  if (now > r.mt) { r.m = 0; r.mt = now + 6e4; }
  if (now > r.ht) { r.h = 0; r.ht = now + 36e5; }
  if (now - r.last < 7000) return "Tunggu beberapa detik sebelum mencoba lagi.";
  if (r.fp === fp && now - r.fpt < 18000) return "Topik yang sama baru saja diproses.";
  if (r.m >= 5) return "Batas kecepatan tercapai. Tunggu 1 menit.";
  if (r.h >= 25) return "Batas pemakaian jam ini tercapai.";
  r.last = now; r.m++; r.h++; r.fp = fp; r.fpt = now;
  ipMap.set(ip, r);
  if (ipMap.size > 350) ipMap.clear();
  return null;
}

async function postJSON(url, headers, body, ms = 6800) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error("HTTP " + res.status);
    return d;
  } finally { clearTimeout(t); }
}

function parseJ(raw) {
  const c = String(raw || "").replace(/```json|```/gi, "").trim();
  const s = c.indexOf("{"), e = c.lastIndexOf("}");
  if (s < 0 || e < 0) throw new Error("BAD");
  const o = JSON.parse(c.slice(s, e + 1));
  if (!Array.isArray(o.hooks) || o.hooks.length < 3) throw new Error("SHORT");
  return o;
}

const toTagArr = v => Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : [];

async function runA(p) {
  const k = process.env.GEMINI_API_KEY; if (!k) throw new Error("0");
  for (const [m, nt, ms] of [["gemini-2.5-flash", 1, 4600], ["gemini-2.0-flash", 0, 2600]]) {
    try {
      const g = { temperature: 0.8, maxOutputTokens: 2200, responseMimeType: "application/json" };
      if (nt) g.thinkingConfig = { thinkingBudget: 0 };
      const d = await postJSON(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${k}`, {}, {
        contents: [{ parts: [{ text: "Creative Director konten Indonesia. Balas HANYA JSON valid.\n\n" + p }] }],
        generationConfig: g
      }, ms);
      return { r: "a", d: parseJ((d.candidates?.[0]?.content?.parts || []).map(x => x.text || "").join("")) };
    } catch {}
  }
  throw new Error("A");
}

async function runB(p) {
  const k = process.env.GROQ_API_KEY; if (!k) throw new Error("0");
  for (const [m, ms] of [["llama-3.3-70b-versatile", 4200], ["llama-3.1-8b-instant", 2600]]) {
    try {
      const d = await postJSON("https://api.groq.com/openai/v1/chat/completions", { Authorization: "Bearer " + k }, {
        model: m, temperature: 0.8, max_tokens: 1800, response_format: { type: "json_object" },
        messages: [{ role: "system", content: "Balas HANYA JSON valid Bahasa Indonesia." }, { role: "user", content: p }]
      }, ms);
      return { r: "b", d: parseJ(d.choices?.[0]?.message?.content) };
    } catch {}
  }
  throw new Error("B");
}

async function runC(p) {
  const k = process.env.OPENROUTER_API_KEY; if (!k) throw new Error("0");
  const d = await postJSON("https://openrouter.ai/api/v1/chat/completions", {
    Authorization: "Bearer " + k, "HTTP-Referer": "https://giing.mobie.in", "X-Title": "Creator Studio"
  }, { model: "openrouter/free", max_tokens: 1800, temperature: 0.8, messages: [{ role: "system", content: "Balas HANYA JSON valid Bahasa Indonesia." }, { role: "user", content: p }] }, 6800);
  return { r: "c", d: parseJ(d.choices?.[0]?.message?.content) };
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  const okOrg = ORIGIN_OK.test(origin);
  if (okOrg) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client-Guard");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method === "GET") return res.status(200).json({ status: "ok" });
  if (req.method !== "POST") return res.status(405).json({ error: "Metode tidak diizinkan." });
  if (!okOrg || req.headers["x-client-guard"] !== GUARD) return res.status(403).json({ error: "Akses ditolak." });

  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  if (b.hp && String(b.hp).trim()) return res.status(400).json({ error: "Permintaan ditolak." });

  const topic = String(b.topic || "").replace(/[<>{}[\]`$\\]/g, " ").replace(/\s+/g, " ").trim();
  if (topic.length < 4 || topic.length > 160 || BAD_RE.test(topic) || /(.)\1{5,}/.test(topic)) {
    return res.status(400).json({ error: "Topik tidak valid atau terdeteksi spam." });
  }

  const niche = NICHE_OK.has(b.niche) ? b.niche : "umum";
  const tone = TONE_OK.has(b.tone) ? b.tone : "santai";
  const plat = PLAT_OK.has(b.platform) ? b.platform : "tiktok";
  const vibe = b.vibe === "sensory_vlog" ? "Nuansa vlog/suasana/hiburan/kuliner (JANGAN jadikan ceramah bisnis)." : "Nuansa solusi praktis/edukasi/bisnis.";

  const ip = (req.headers["x-forwarded-for"] || "anon").split(",")[0].trim();
  const lim = checkGuard(ip, topic.toLowerCase());
  if (lim) return res.status(429).json({ error: lim });

  const prompt = [
    `Topik: "${topic}" | Kategori: ${niche} | Gaya: ${tone} | Platform: ${plat}`,
    vibe,
    "Buat 5 hook viral Bahasa Indonesia siap ucap (WAJIB 9-14 kata per hook, durasi 2.8-4.1 detik), 10 hashtag spesifik, dan skrip lengkap ([HOOK],[JEMBATAN],[ISI 3 POIN],[CTA]).",
    'Balas HANYA JSON: {"intent_summary":"...","audience":"...","emotion":"...","angle":"...","hashtags":["#tag1"],"hooks":[{"label":"...","text":"...","intonation":"...","visual":"...","script":"..."}]}'
  ].join("\n");

  const tasks = [];
  if (process.env.GEMINI_API_KEY) tasks.push(runA(prompt));
  if (process.env.GROQ_API_KEY) tasks.push(runB(prompt));
  if (process.env.OPENROUTER_API_KEY) tasks.push(runC(prompt));
  if (!tasks.length) return res.status(503).json({ error: "Layanan sibuk." });

  const win = (await Promise.allSettled(tasks)).filter(x => x.status === "fulfilled").map(x => x.value);
  if (!win.length) return res.status(503).json({ error: "Layanan sedang padat." });

  const p1 = win.find(x => x.r === "a") || win[0];
  const p2 = win.find(x => x.r !== p1.r) || p1;
  const hooks = [];
  for (let i = 0; i < 5; i++) {
    const x = i % 2 === 0 ? p1.d.hooks[i] : p2.d.hooks[i];
    const y = i % 2 === 0 ? p2.d.hooks[i] : p1.d.hooks[i];
    const pick = x || y || win[0].d.hooks[i];
    if (!pick) continue;
    hooks.push({
      label: pick.label || `Opsi Hook #${i + 1}`,
      text: String(pick.text || "").trim(),
      intonation: pick.intonation || y?.intonation || "Tekankan kata kunci awal dengan jelas.",
      visual: pick.visual || y?.visual || "Mulai langsung di adegan inti + teks kontras.",
      script: String(y?.script || "").length > String(pick.script || "").length ? y.script : (pick.script || "")
    });
  }
  const hashtags = Array.from(new Set([...toTagArr(p1.d.hashtags), ...toTagArr(p2.d.hashtags)])).slice(0, 10);
  return res.status(200).json({
    engine: win.length > 1 ? "Studio Pro • Mode Cerdas" : "Studio Pro",
    data: { intent_summary: String(p1.d.intent_summary || ""), audience: String(p1.d.audience || ""), emotion: String(p2.d.emotion || p1.d.emotion || ""), angle: String(p1.d.angle || ""), hashtags, hooks }
  });
};
// === AKHIR FILE ===
