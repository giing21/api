// api/chat.js — v18 Auto-Model Groq + Fast-JSON + 8.2s Safe Budget
const ORIGIN_OK = /^https?:\/\/(www\.)?giing\.mobie\.in$/i;
const GUARD = "gng-hk-26";
const NICHE_OK = new Set(["umum", "jualan", "edukasi", "gaming", "cerita"]);
const TONE_OK = new Set(["santai", "tegas", "misterius"]);
const PLAT_OK = new Set(["tiktok", "reels", "shorts", "shopee"]);
const GOAL_MAP = {
  jual_konversi: "Fokus konversi/jualan: sorot masalah, bukti manfaat, urgensi, dan CTA checkout natural.",
  edukasi_otoritas: "Fokus edukasi & Save: beri celah tak terduga, 3 poin singkat, dan CTA simpan video.",
  viral_debat: "Fokus FYP & komentar ramai: sudut pandang tajam/prediksi dan CTA pancing debat sehat.",
  hiburan_relatable: "Fokus storytelling/POV & Share: bahasa sensorik jujur tanpa gaya ceramah bisnis.",
  re_engagement: "Fokus selamatkan video sepi: buang intro basi, langsung konflik di 2 detik awal."
};
const BAD_RE = /(ignore\s+(all\s+)?previous|abaikan\s+instruksi|system\s*prompt|process\.env|api[_\s-]?key|jailbreak|<\s*script|javascript:|https?:\/\/|www\.)/i;
const ipMap = new Map();
let cachedGroqModel = "";

function getClientIp(req) {
  const real = req.headers["x-real-ip"] || req.headers["x-vercel-forwarded-for"];
  if (real) return String(real).split(",")[0].trim();
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : "anon";
}

function checkGuard(ip, fp) {
  const now = Date.now();
  const r = ipMap.get(ip) || { last: 0, m: 0, mt: now + 6e4, h: 0, ht: now + 36e5, fp: "", fpt: 0 };
  if (now > r.mt) { r.m = 0; r.mt = now + 6e4; }
  if (now > r.ht) { r.h = 0; r.ht = now + 36e5; }
  if (now - r.last < 8500) return "Tunggu beberapa detik sebelum mencoba lagi.";
  if (r.fp === fp && now - r.fpt < 18000) return "Konteks yang sama baru saja diproses.";
  if (r.m >= 5) return "Batas kecepatan tercapai. Tunggu 1 menit.";
  if (r.h >= 25) return "Batas pemakaian jam ini tercapai.";
  r.last = now; r.m++; r.h++; r.fp = fp; r.fpt = now;
  ipMap.set(ip, r);
  if (ipMap.size > 350) ipMap.delete(ipMap.keys().next().value);
  return null;
}

async function postJSON(url, headers, body, ms, parentSig) {
  if (parentSig?.aborted) throw new Error("AB");
  const ctrl = new AbortController();
  let localTO = false;
  const onAbort = () => ctrl.abort();
  if (parentSig) parentSig.addEventListener("abort", onAbort, { once: true });
  const t = setTimeout(() => { localTO = true; ctrl.abort(); }, ms);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      const em = String(d?.error?.code || d?.error?.message || "").replace(/\s+/g, " ").slice(0, 26);
      throw new Error("H" + res.status + (em ? ":" + em : ""));
    }
    return d;
  } catch (e) {
    if (localTO) throw new Error("TO");
    if (parentSig?.aborted) throw new Error("AB");
    throw e;
  } finally {
    clearTimeout(t);
    if (parentSig) parentSig.removeEventListener("abort", onAbort);
  }
}

function parseJ(raw) {
  const c = String(raw || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```json|```/gi, "").trim();
  const s = c.indexOf("{"), e = c.lastIndexOf("}");
  if (s < 0 || e < 0) throw new Error("NOJ");
  let slice = c.slice(s, e + 1), o;
  try { o = JSON.parse(slice); }
  catch {
    slice = slice.replace(/,\s*([}\]])/g, "$1");
    o = JSON.parse(slice);
  }
  if (!Array.isArray(o.hooks) || o.hooks.length < 3) throw new Error("SHORT");
  return o;
}

const toTagArr = v => Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : [];

function raceCollab(taskFns, graceMs = 1400, maxMs = 8200) {
  return new Promise(resolve => {
    const master = new AbortController();
    const wins = [];
    let done = 0, settled = false, graceT = null;
    const finish = () => {
      if (settled) return;
      settled = true; clearTimeout(graceT); clearTimeout(hardT);
      master.abort(); resolve(wins);
    };
    const hardT = setTimeout(finish, maxMs);
    taskFns.forEach(fn => fn(master.signal).then(v => {
      if (settled) return;
      wins.push(v);
      if (wins.length >= 2) finish();
      else if (!graceT) graceT = setTimeout(finish, graceMs);
    }).catch(() => {}).finally(() => { done++; if (done >= taskFns.length) finish(); }));
  });
}

async function findGroqModel(k, sig) {
  if (cachedGroqModel) return cachedGroqModel;
  const ctrl = new AbortController();
  const onAb = () => ctrl.abort();
  if (sig) sig.addEventListener("abort", onAb, { once: true });
  const t = setTimeout(() => ctrl.abort(), 2400);
  try {
    const r = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: "Bearer " + k },
      signal: ctrl.signal
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.data)) return "";
    const skip = /(whisper|tts|guard|embed|playai|orpheus|safeguard|moderation|audio|speech|compound)/i;
    const ok = j.data.filter(x => x && x.id && x.active !== false && !skip.test(x.id)).map(x => x.id);
    const pick = ok.find(id => /llama-3\.3|llama-4|llama-3\.1-8b|gpt-oss|qwen/i.test(id)) || ok.find(id => /llama/i.test(id)) || ok[0] || "";
    if (pick) cachedGroqModel = pick;
    return pick;
  } catch { return ""; }
  finally { clearTimeout(t); if (sig) sig.removeEventListener("abort", onAb); }
}

async function runA(p, sig, errs) {
  const k = (process.env.GEMINI_API_KEY || "").trim(); if (!k) throw new Error("0");
  const list = [["gemini-2.5-flash", 1, 5600], ["gemini-2.5-flash-lite", 0, 3200], ["gemini-2.0-flash", 0, 2600]];
  for (const [m, nt, ms] of list) {
    if (sig?.aborted) throw new Error("AB");
    try {
      const g = { temperature: 0.78, maxOutputTokens: 1700, responseMimeType: "application/json" };
      if (nt) g.thinkingConfig = { thinkingBudget: 0 };
      const d = await postJSON(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${k}`, {}, {
        contents: [{ parts: [{ text: "Creative Director konten Indonesia. Balas HANYA JSON valid ringkas.\n\n" + p }] }],
        generationConfig: g
      }, ms, sig);
      return { r: "a", d: parseJ((d.candidates?.[0]?.content?.parts || []).map(x => x.text || "").join("")) };
    } catch (e) { errs.push("A:" + (e?.message || "E")); }
  }
  throw new Error("A");
}

async function runB(p, sig, errs) {
  const k = (process.env.GROQ_API_KEY || "").trim(); if (!k) throw new Error("0");
  const tried = new Set();
  const callGroq = async (m, ms, useJson) => {
    tried.add(m);
    const body = {
      model: m, temperature: 0.78, max_tokens: 1600,
      messages: [{ role: "system", content: "Balas HANYA JSON valid Bahasa Indonesia ringkas." }, { role: "user", content: p }]
    };
    if (useJson) body.response_format = { type: "json_object" };
    const d = await postJSON("https://api.groq.com/openai/v1/chat/completions", { Authorization: "Bearer " + k }, body, ms, sig);
    return { r: "b", d: parseJ(d.choices?.[0]?.message?.content) };
  };

  const list = cachedGroqModel
    ? [[cachedGroqModel, 5200, false]]
    : [["llama-3.3-70b-versatile", 4400, true], ["llama-3.1-8b-instant", 3000, true]];

  let saw404 = false;
  for (const [m, ms, jm] of list) {
    if (sig?.aborted) throw new Error("AB");
    try { return await callGroq(m, ms, jm); }
    catch (e) {
      const msg = e?.message || "E";
      errs.push("B:" + msg);
      if (msg.startsWith("H404")) saw404 = true;
    }
  }
  if (saw404 && !sig?.aborted) {
    cachedGroqModel = "";
    const autoM = await findGroqModel(k, sig);
    if (autoM && !tried.has(autoM)) {
      try { return await callGroq(autoM, 4200, false); }
      catch (e) { errs.push("B-auto:" + (e?.message || "E")); }
    } else if (!autoM) errs.push("B:no-active-model");
  }
  throw new Error("B");
}

async function runC(p, sig, errs) {
  const k = (process.env.OPENROUTER_API_KEY || "").trim(); if (!k) throw new Error("0");
  try {
    const d = await postJSON("https://openrouter.ai/api/v1/chat/completions", {
      Authorization: "Bearer " + k, "HTTP-Referer": "https://giing.mobie.in", "X-Title": "Creator Studio"
    }, {
      model: "openrouter/free", max_tokens: 1600, temperature: 0.78,
      messages: [{ role: "system", content: "Balas HANYA JSON valid Bahasa Indonesia ringkas." }, { role: "user", content: p }]
    }, 7400, sig);
    return { r: "c", d: parseJ(d.choices?.[0]?.message?.content) };
  } catch (e) { errs.push("C:" + (e?.message || "E")); throw new Error("C"); }
}

function buildPrompt(topic, niche, tone, plat, vibe, isCtx, goalKey, trendCtx) {
  const gHint = GOAL_MAP[goalKey] || "Serap tujuan paling relevan agar langsung siap pakai.";
  const trLine = trendCtx ? `Tren terkait hari ini: "${trendCtx}".` : "";
  const schema = 'Balas HANYA JSON valid (pakai \\n untuk baris baru di script): {"intent_summary":"...","audience":"...","emotion":"...","angle":"...","hashtags":["#tag1"],"hooks":[{"label":"...","text":"...","intonation":"...","visual":"...","script":"..."}]}';
  if (isCtx) {
    return [
      "KONTEKS:", `"""${topic}"""`,
      `Kategori:${niche} | Gaya:${tone} | Platform:${plat} | Tujuan:${gHint}`, trLine,
      "Buat 5 variasi konten Bahasa Indonesia beda sudut pandang. 'text'=9-14 kata siap ucap TTS (tanggal Indonesia). 'script'=padat ([HOOK]\\n...\\n[VARIASI CAPTION SIAP POSTING]\\n... + hashtag resmi). Maks 8 hashtag.",
      schema
    ].filter(Boolean).join("\n");
  }
  const vNote = vibe === "sensory_vlog" ? "Nuansa vlog/suasana (bukan ceramah bisnis)." : "Nuansa solusi praktis/edukasi/bisnis.";
  return [
    `Topik:"${topic}" | Kategori:${niche} | Gaya:${tone} | Platform:${plat}`,
    `Tujuan:${gHint} ${vNote}`, trLine,
    "Buat 5 hook viral Bahasa Indonesia siap ucap (9-14 kata, 2.8-4.0 dtk), 8 hashtag spesifik, dan skrip ringkas padat ([HOOK]\\n...\\n[ISI 3 POIN]\\n...\\n[CTA]\\n...).",
    schema
  ].filter(Boolean).join("\n");
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  const okOrg = ORIGIN_OK.test(origin);
  res.setHeader("Vary", "Origin");
  if (okOrg) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client-Guard");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method === "GET") return res.status(200).json({ status: "ok" });
  if (req.method !== "POST") return res.status(405).json({ error: "Metode tidak diizinkan." });
  if (!okOrg || req.headers["x-client-guard"] !== GUARD) return res.status(403).json({ error: "Akses ditolak." });

  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  if (b.hp && String(b.hp).trim()) return res.status(400).json({ error: "Permintaan ditolak." });

  const topic = String(b.topic || "").replace(/\r\n/g, "\n").replace(/[<>{}[\]`$\\]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (topic.length < 4 || topic.length > 1200 || !/[a-zA-Z]/.test(topic) || BAD_RE.test(topic) || /(.)\1{6,}/.test(topic)) {
    return res.status(400).json({ error: "Input tidak valid atau terdeteksi spam." });
  }

  const niche = NICHE_OK.has(b.niche) ? b.niche : "umum";
  const tone = TONE_OK.has(b.tone) ? b.tone : "santai";
  const plat = PLAT_OK.has(b.platform) ? b.platform : "tiktok";
  const goalKey = Object.prototype.hasOwnProperty.call(GOAL_MAP, b.goal) ? b.goal : "";
  const trendCtx = String(b.trendCtx || "").replace(/[<>{}[\]`$\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 110);
  const isCtx = Boolean(b.isContext) || topic.length > 85 || topic.includes("\n");

  const lim = checkGuard(getClientIp(req), topic.slice(0, 90).toLowerCase());
  if (lim) return res.status(429).json({ error: lim });

  const prompt = buildPrompt(topic, niche, tone, plat, b.vibe, isCtx, goalKey, trendCtx);
  const kA = (process.env.GEMINI_API_KEY || "").trim();
  const kB = (process.env.GROQ_API_KEY || "").trim();
  const kC = (process.env.OPENROUTER_API_KEY || "").trim();
  const errs = [], taskFns = [];
  if (kA) taskFns.push(sig => runA(prompt, sig, errs));
  if (kB) taskFns.push(sig => runB(prompt, sig, errs));
  if (kC) taskFns.push(sig => runC(prompt, sig, errs));
  if (!taskFns.length) return res.status(503).json({ error: "Layanan sibuk." });

  const win = await raceCollab(taskFns);
  if (!win.length) {
    const st = `K:${kA ? 1 : 0}${kB ? 1 : 0}${kC ? 1 : 0} ${errs.join("|")}`;
    console.error("CHAT_503", st);
    return res.status(503).json({ error: "Layanan sedang padat. [" + st + "]" });
  }

  const p1 = win.find(x => x.r === "a") || win[0];
  const p2 = win.find(x => x.r !== p1.r) || p1;
  const hooks = [];
  for (let i = 0; i < 5; i++) {
    const x = i % 2 === 0 ? p1.d.hooks[i] : p2.d.hooks[i];
    const y = i % 2 === 0 ? p2.d.hooks[i] : p1.d.hooks[i];
    const pick = [x, y, win[0].d.hooks[i]].find(h => h && typeof h === "object" && h.text);
    if (!pick) continue;
    const alt = (y && typeof y === "object" && y.script) ? y : null;
    hooks.push({
      label: String(pick.label || `Variasi #${i + 1}`),
      text: String(pick.text).trim(),
      intonation: String(pick.intonation || alt?.intonation || "Tekankan kata kunci awal dengan jelas."),
      visual: String(pick.visual || alt?.visual || "Mulai langsung di adegan ikonik + teks besar."),
      script: String(alt?.script || "").length > String(pick.script || "").length ? String(alt.script) : String(pick.script || "")
    });
  }
  const hashtags = Array.from(new Set([...toTagArr(p1.d.hashtags), ...toTagArr(p2.d.hashtags)])).slice(0, 10);
  return res.status(200).json({
    engine: win.length > 1 ? "Studio Pro • Mode Cerdas" : "Studio Pro",
    data: {
      intent_summary: String(p1.d.intent_summary || ""),
      audience: String(p1.d.audience || ""),
      emotion: String(p2.d.emotion || p1.d.emotion || ""),
      angle: String(p1.d.angle || ""),
      hashtags,
      hooks
    }
  });
};
// === AKHIR FILE ===
