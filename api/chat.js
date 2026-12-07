// api/chat.js — v20 Strict Topic-Lock + Trend Relevance Gate + Auto-Model (Gemini + Groq)
const ORIGIN_OK = /^https?:\/\/(www\.)?giing\.mobie\.in$/i;
const GUARD = "gng-hk-26";
const NICHE_OK = new Set(["umum", "jualan", "edukasi", "gaming", "cerita"]);
const TONE_OK = new Set(["santai", "tegas", "misterius"]);
const PLAT_OK = new Set(["tiktok", "reels", "shorts", "shopee"]);
const PLAT_HINT = {
  tiktok: "Fokus TikTok FYP: kalimat super cepat (9-13 kata), pancing komentar & tonton penuh.",
  reels: "Fokus Instagram Reels: hook kuat & bernilai simpan (Save) serta bagikan (Share).",
  shorts: "Fokus YouTube Shorts: langsung ke inti fakta/manfaat dalam 2 detik, dorong tonton habis & Subscribe.",
  shopee: "Fokus Shopee Video: sorot masalah & manfaat nyata, CTA cek keranjang natural tanpa spam."
};
const GOAL_MAP = {
  jual_konversi: "Fokus konversi/jualan: sorot masalah, bukti manfaat, urgensi, dan CTA checkout natural.",
  edukasi_otoritas: "Fokus edukasi & Save: beri celah tak terduga, 3 poin singkat, dan CTA simpan video.",
  viral_debat: "Fokus FYP & komentar ramai: sudut pandang tajam/prediksi dan CTA pancing debat sehat.",
  hiburan_relatable: "Fokus storytelling/POV & Share: bahasa sensorik jujur tanpa gaya ceramah bisnis.",
  re_engagement: "Fokus selamatkan video sepi: buang intro basi, langsung konflik di 2 detik awal."
};
const BAD_RE = /(ignore\s+(all\s+)?previous|abaikan\s+instruksi|system\s*prompt|process\.env|api[_\s-]?key|jailbreak|<\s*script|javascript:|https?:\/\/|www\.)/i;
const STOP_W = new Set([
  "yang","dan","di","ke","dari","untuk","pada","dengan","ini","itu","adalah","atau","juga","ada",
  "akan","bisa","tidak","nggak","gak","sudah","belum","saat","hari","malam","pagi","sore","siang",
  "vs","match","final","finals","grand","live","coach","tim","team","game","play","juara","champion",
  "champions","menang","kalah","laga","pertandingan","tanding","viral","terbaru","baru","tips","cara",
  "video","review","update","jadwal","hasil","skor","info","berita","resmi","2024","2025","2026","2027",
  "the","and","for","with","that","this","from","how","what","know","made","into","about","your","our",
  "youtube","tiktok","reels","shorts","shopee","wib","wita","utc","jam","link","cek","tonton","nonton"
]);
const SPORT_RE = /\b(u-?17|u-?19|u-?20|u-?21|u-?23|sepak\s*bola|sepakbola|bola|liga|fifa|uefa|timnas|persib|persija|persebaya|arema|ajax|utrecht|stuttgart|elversberg|arsenal|liverpool|chelsea|barcelona|madrid|juventus|milan|inter|bayern|psg|manchester|gol|kiper|striker|penalti|stadion)\b/i;
const GAME_RE = /\b(hok|honor\s*of\s*kings|hokesports|shinehok|ttg|kic|kwc|ewc|ikl|mlbb|mobile\s*legends|mpl|pubg|free\s*fire|valorant|esports?|moba|hero|jungler|roamer|midlane|farmlane|clashlane|rank|ranked|mythic|patch|meta|skin|gameplay)\b/i;
const SELL_RE = /\b(jual|jualan|promo|diskon|cashback|checkout|keranjang|shopee|toko|dagang|pembeli|omset|laris|harga|murah|order|preorder|pre-order|cod|reseller|produk|bisnis|umkm)\b/i;
const STORY_RE = /\b(pov|curhat|cerita|kisah|pengalaman|pulang\s*kerja|shift\s*malam|hujan\s*deras|sendirian|hidup|perjuangan|vlog|keseharian|suasana)\b/i;
const EDU_RE = /\b(cara|kenapa|mengapa|penyebab|tips|trik|panduan|tutorial|belajar|solusi|atasi|mengatasi|fakta|rahasia|bedah|analisis)\b/i;

const ipMap = new Map();
let gemCache = [], groqCache = [];

function normTokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/u-(\d{2})/g, "u$1")
    .replace(/prancis/g, "perancis")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_W.has(w));
}

function isTrendRelevant(topic, trendCtx) {
  const tr = String(trendCtx || "").trim();
  if (!tr || tr.length < 3) return false;
  const tp = String(topic || "");
  if (GAME_RE.test(tp) && SPORT_RE.test(tr) && !GAME_RE.test(tr)) return false;
  if (SPORT_RE.test(tp) && GAME_RE.test(tr) && !SPORT_RE.test(tr)) return false;
  if (SELL_RE.test(tp) && SPORT_RE.test(tr) && !SELL_RE.test(tr)) return false;
  const tSet = new Set(normTokens(tp));
  const trToks = Array.from(new Set(normTokens(tr)));
  if (!tSet.size || !trToks.length) return false;
  let overlap = 0;
  for (const w of trToks) { if (tSet.has(w)) overlap++; }
  if (trToks.length === 1) return overlap === 1 && trToks[0].length >= 5;
  return overlap >= 2;
}

function detectNiche(topic, reqNiche) {
  const req = NICHE_OK.has(reqNiche) ? reqNiche : "umum";
  if (GAME_RE.test(topic) && (req === "umum" || req === "edukasi")) return "gaming";
  if (req !== "umum") return req;
  if (GAME_RE.test(topic)) return "gaming";
  if (SELL_RE.test(topic)) return "jualan";
  if (STORY_RE.test(topic)) return "cerita";
  if (EDU_RE.test(topic)) return "edukasi";
  return "umum";
}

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

async function fetchJ(url, opts, ms, parentSig) {
  if (parentSig?.aborted) throw new Error("AB");
  const ctrl = new AbortController();
  let localTO = false;
  const onAb = () => ctrl.abort();
  if (parentSig) parentSig.addEventListener("abort", onAb, { once: true });
  const t = setTimeout(() => { localTO = true; ctrl.abort(); }, ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = typeof d?.error?.code === "string" ? d.error.code : (d?.error?.status || d?.error?.message || "");
      throw new Error("H" + res.status + (code ? ":" + String(code).replace(/\s+/g, " ").slice(0, 22) : ""));
    }
    return d;
  } catch (e) {
    if (localTO) throw new Error("TO");
    if (parentSig?.aborted) throw new Error("AB");
    throw e;
  } finally {
    clearTimeout(t);
    if (parentSig) parentSig.removeEventListener("abort", onAb);
  }
}

function parseJ(raw) {
  const c = String(raw || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```json|```/gi, "").trim();
  const s = c.indexOf("{"), e = c.lastIndexOf("}");
  if (s < 0 || e < 0) throw new Error("NOJ");
  let slice = c.slice(s, e + 1), o;
  try { o = JSON.parse(slice); }
  catch { o = JSON.parse(slice.replace(/,\s*([}\]])/g, "$1")); }
  if (!Array.isArray(o.hooks) || o.hooks.length < 3) throw new Error("SHORT");
  return o;
}

const toTagArr = v => Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : [];
const shortId = id => String(id || "").split("/").pop().slice(0, 14);

function raceCollab(taskFns, graceMs = 1400, maxMs = 8400) {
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

async function listGemModels(k, sig, errs) {
  if (gemCache.length) return gemCache;
  try {
    const j = await fetchJ(`https://generativelanguage.googleapis.com/v1beta/models?key=${k}`, { method: "GET" }, 2600, sig);
    const skip = /(embed|imagen|veo|tts|audio|live|aqa|bison|gecko|robotics|computer|research|image|vision|dialog|native)/i;
    const rank = id => {
      let s = /^gemini-/i.test(id) ? 50 : 10;
      if (/flash-lite/i.test(id)) s += 38;
      else if (/flash/i.test(id)) s += 32;
      if (/gemini-3/i.test(id)) s += 24;
      else if (/gemini-2\.5/i.test(id)) s += 20;
      else if (/flash-latest/i.test(id)) s += 18;
      if (/pro/i.test(id)) s -= 12;
      if (/preview|exp/i.test(id)) s -= 4;
      return s;
    };
    const ok = (j.models || [])
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map(m => String(m.name || "").replace(/^models\//, ""))
      .filter(id => id && !skip.test(id))
      .sort((a, b) => rank(b) - rank(a));
    if (ok.length) gemCache = ok.slice(0, 5);
    else errs.push("A-list:empty");
  } catch (e) { errs.push("A-list:" + (e?.message || "E")); }
  return gemCache;
}

async function listGroqModels(k, sig, errs) {
  if (groqCache.length) return groqCache;
  try {
    const j = await fetchJ("https://api.groq.com/openai/v1/models", {
      method: "GET", headers: { Authorization: "Bearer " + k }
    }, 2400, sig);
    const skip = /(whisper|tts|guard|embed|playai|orpheus|safeguard|moderation|audio|speech|compound|llava|vision-preview)/i;
    const rank = id => {
      let s = 10;
      if (/8b-instant/i.test(id)) s += 45;
      if (/scout/i.test(id)) s += 38;
      if (/llama-4/i.test(id)) s += 30;
      if (/llama-3\.3/i.test(id)) s += 26;
      if (/qwen/i.test(id)) s += 22;
      if (/gpt-oss-20b/i.test(id)) s += 20;
      if (/llama/i.test(id)) s += 12;
      if (/120b|70b/i.test(id)) s -= 4;
      return s;
    };
    const ok = (j.data || [])
      .filter(x => x && x.id && x.active !== false && !skip.test(x.id))
      .map(x => x.id)
      .sort((a, b) => rank(b) - rank(a));
    if (ok.length) groqCache = ok.slice(0, 6);
    else errs.push("B-list:empty");
  } catch (e) { errs.push("B-list:" + (e?.message || "E")); }
  return groqCache;
}

async function runA(p, sig, errs) {
  const k = (process.env.GEMINI_API_KEY || "").trim(); if (!k) throw new Error("0");
  const models = await listGemModels(k, sig, errs);
  for (const m of models.slice(0, 3)) {
    if (sig?.aborted) throw new Error("AB");
    try {
      const g = { temperature: 0.72, maxOutputTokens: 1500 };
      if (/^gemini-/i.test(m)) g.responseMimeType = "application/json";
      if (/^gemini-2\.5-flash$/i.test(m)) g.thinkingConfig = { thinkingBudget: 0 };
      const d = await fetchJ(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${k}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Creative Director konten Indonesia. Patuhi 100% topik user tanpa mencampur topik luar. Balas HANYA JSON valid ringkas.\n\n" + p }] }],
          generationConfig: g
        })
      }, 4200, sig);
      const parsed = parseJ((d.candidates?.[0]?.content?.parts || []).map(x => x.text || "").join(""));
      gemCache = [m, ...gemCache.filter(x => x !== m)];
      return { r: "a", d: parsed };
    } catch (e) { errs.push(`A(${shortId(m)}):${e?.message || "E"}`); }
  }
  gemCache = [];
  throw new Error("A");
}

async function runB(p, sig, errs) {
  const k = (process.env.GROQ_API_KEY || "").trim(); if (!k) throw new Error("0");
  const models = await listGroqModels(k, sig, errs);
  for (const m of models.slice(0, 4)) {
    if (sig?.aborted) throw new Error("AB");
    try {
      const d = await fetchJ("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + k },
        body: JSON.stringify({
          model: m, temperature: 0.72, max_tokens: 1300,
          messages: [
            { role: "system", content: "Creative Director konten Indonesia. Patuhi 100% topik user tanpa mencampur topik luar. Balas HANYA JSON valid Bahasa Indonesia ringkas." },
            { role: "user", content: p }
          ]
        })
      }, 3600, sig);
      const parsed = parseJ(d.choices?.[0]?.message?.content);
      groqCache = [m, ...groqCache.filter(x => x !== m)];
      return { r: "b", d: parsed };
    } catch (e) { errs.push(`B(${shortId(m)}):${e?.message || "E"}`); }
  }
  groqCache = [];
  throw new Error("B");
}

async function runC(p, sig, errs) {
  const k = (process.env.OPENROUTER_API_KEY || "").trim(); if (!k) throw new Error("0");
  try {
    const d = await fetchJ("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + k, "HTTP-Referer": "https://giing.mobie.in", "X-Title": "Creator Studio" },
      body: JSON.stringify({
        model: "openrouter/free", max_tokens: 1300, temperature: 0.72,
        messages: [{ role: "system", content: "Balas HANYA JSON valid Bahasa Indonesia ringkas. Fokus 100% topik user." }, { role: "user", content: p }]
      })
    }, 6800, sig);
    return { r: "c", d: parseJ(d.choices?.[0]?.message?.content) };
  } catch (e) { errs.push("C:" + (e?.message || "E")); throw new Error("C"); }
}

function buildPrompt(topic, niche, tone, plat, vibe, isCtx, goalKey, trendCtx) {
  const gHint = GOAL_MAP[goalKey] || "Serap tujuan paling relevan agar langsung siap pakai.";
  const pHint = PLAT_HINT[plat] || PLAT_HINT.tiktok;
  const safeTrend = isTrendRelevant(topic, trendCtx) ? trendCtx : "";
  const trLine = safeTrend ? `Tren relevan yang cocok: "${safeTrend}".` : "";
  const lock = "ATURAN KETAT: 100% fokus HANYA pada topik/konteks user. DILARANG KERAS mengaitkan berita lain (misal sepak bola/U-17/artis/politik) yang tidak disebut di input. Jika input berbahasa Inggris, terjemahkan natural ke Bahasa Indonesia. Jika ada jam UTC+8, konversi akurat ke WIB (kurangi 1 jam, contoh 18:00 UTC+8 = 17:00 WIB / 18:00 WITA).";
  const schema = 'Balas HANYA JSON valid (pakai \\n untuk baris baru di script): {"intent_summary":"...","audience":"...","emotion":"...","angle":"...","hashtags":["#tag1"],"hooks":[{"label":"...","text":"...","intonation":"...","visual":"...","script":"..."}]}';
  if (isCtx) {
    return [
      "KONTEKS ASLI USER:", `"""${topic}"""`,
      `Kategori:${niche} | Gaya:${tone} | Platform:${plat} | ${pHint}`,
      `Tujuan:${gHint}`, trLine, lock,
      "Buat 5 variasi konten Bahasa Indonesia beda sudut pandang yang 100% setia pada fakta konteks di atas. 'text'=9-14 kata siap ucap TTS. 'script'=padat ([HOOK]\\n...\\n[VARIASI CAPTION SIAP POSTING]\\n... + hashtag resmi). Maks 8 hashtag relevan.",
      schema
    ].filter(Boolean).join("\n");
  }
  const vNote = vibe === "sensory_vlog" ? "Nuansa vlog/suasana (bukan ceramah bisnis)." : "Nuansa solusi praktis/edukasi/bisnis.";
  return [
    `Topik Asli User:"${topic}" | Kategori:${niche} | Gaya:${tone} | Platform:${plat} | ${pHint}`,
    `Tujuan:${gHint} ${vNote}`, trLine, lock,
    "Buat 5 hook viral Bahasa Indonesia siap ucap (9-14 kata, 2.8-4.0 dtk), 8 hashtag spesifik, dan skrip ringkas padat ([HOOK]\\n...\\n[ISI 3 POIN]\\n...\\n[CTA]\\n...).",
    schema
  ].filter(Boolean).join("\n");
}

const handler = async (req, res) => {
  const origin = req.headers.origin || "";
  const okOrg = ORIGIN_OK.test(origin);
  res.setHeader("Vary", "Origin");
  if (okOrg) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client-Guard");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method === "GET") return res.status(200).json({ status: "ok", ver: "v20" });
  if (req.method !== "POST") return res.status(405).json({ error: "Metode tidak diizinkan." });
  if (!okOrg || req.headers["x-client-guard"] !== GUARD) return res.status(403).json({ error: "Akses ditolak." });

  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  if (b.hp && String(b.hp).trim()) return res.status(400).json({ error: "Permintaan ditolak." });

  const topic = String(b.topic || "").replace(/\r\n/g, "\n").replace(/[<>{}[\]`$\\]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (topic.length < 4 || topic.length > 1200 || !/[a-zA-Z]/.test(topic) || BAD_RE.test(topic) || /(.)\1{6,}/.test(topic)) {
    return res.status(400).json({ error: "Input tidak valid atau terdeteksi spam." });
  }

  const niche = detectNiche(topic, b.niche);
  const tone = TONE_OK.has(b.tone) ? b.tone : "santai";
  const plat = PLAT_OK.has(b.platform) ? b.platform : "tiktok";
  const goalKey = Object.prototype.hasOwnProperty.call(GOAL_MAP, b.goal) ? b.goal : "";
  const rawTrend = String(b.trendCtx || "").replace(/[<>{}[\]`$\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 110);
  const trendCtx = isTrendRelevant(topic, rawTrend) ? rawTrend : "";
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
    const st = `K:${kA ? 1 : 0}${kB ? 1 : 0}${kC ? 1 : 0} ${errs.slice(0, 6).join("|")}`;
    console.error("CHAT_503", st);
    return res.status(503).json({ error: "Layanan sedang padat. Coba beberapa detik lagi." });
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
    meta: { niche, platform: plat, trendUsed: Boolean(trendCtx) },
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

handler._test = { isTrendRelevant, detectNiche, buildPrompt, BAD_RE };
module.exports = handler;
// === AKHIR FILE ===
