// api/tags.js — v1 Riset Hashtag & Engagement Ala TubeBuddy (Suggest Live + YouTube API v3)
const ORIGIN_OK = /^https?:\/\/(www\.)?giing\.mobie\.in$/i;
const GUARD = "gng-hk-26";
const cacheMap = new Map();
const ipMap = new Map();

function getIp(req) {
  const r = req.headers["x-real-ip"] || req.headers["x-vercel-forwarded-for"];
  if (r) return String(r).split(",")[0].trim();
  const x = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
  return x.length ? x[x.length - 1] : "anon";
}

function checkLim(ip) {
  const now = Date.now();
  const r = ipMap.get(ip) || { c: 0, t: now + 6e4 };
  if (now > r.t) { r.c = 0; r.t = now + 6e4; }
  if (r.c >= 15) return "Terlalu cepat. Tunggu 1 menit.";
  r.c++; ipMap.set(ip, r);
  if (ipMap.size > 300) ipMap.delete(ipMap.keys().next().value);
  return null;
}

async function fetchT(url, ms = 3000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; CreatorStudio/1.0)" },
      signal: c.signal
    });
    if (!r.ok) return null;
    return await r.json().catch(() => null);
  } catch { return null; }
  finally { clearTimeout(t); }
}

async function getSuggest(q) {
  const base = "https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=id&gl=ID&q=";
  const qs = [q, q + " "];
  if (q.split(/\s+/).length <= 3) qs.push("cara " + q);
  const res = await Promise.all(qs.map(x => fetchT(base + encodeURIComponent(x), 2400)));
  const out = [];
  res.forEach((d, idx) => {
    if (Array.isArray(d) && Array.isArray(d[1])) {
      d[1].forEach((s, rank) => {
        const clean = String(s || "").trim().toLowerCase();
        if (clean && !out.some(o => o.text === clean)) out.push({ text: clean, rank, grp: idx });
      });
    }
  });
  return out.slice(0, 22);
}

async function getYouTubeMetrics(q, key) {
  const sUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=relevance&regionCode=ID&relevanceLanguage=id&maxResults=10&q=${encodeURIComponent(q)}&key=${key}`;
  const sData = await fetchT(sUrl, 3400);
  const ids = (sData?.items || []).map(x => x?.id?.videoId).filter(Boolean);
  if (!ids.length) return null;

  const vUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${ids.join(",")}&key=${key}`;
  const vData = await fetchT(vUrl, 3400);
  const items = Array.isArray(vData?.items) ? vData.items : [];
  if (!items.length) return null;

  let totViews = 0, totEr = 0, validEr = 0;
  const tagStats = new Map();

  items.forEach(v => {
    const st = v.statistics || {};
    const views = parseInt(st.viewCount || "0", 10) || 0;
    const likes = parseInt(st.likeCount || "0", 10) || 0;
    const comms = parseInt(st.commentCount || "0", 10) || 0;
    const er = views > 100 ? ((likes + comms) / views) * 100 : 0;
    totViews += views;
    if (er > 0) { totEr += er; validEr++; }

    const rawTags = [];
    if (Array.isArray(v.snippet?.tags)) rawTags.push(...v.snippet.tags.slice(0, 12));
    const desc = String(v.snippet?.description || "") + " " + String(v.snippet?.title || "");
    const m = desc.match(/#[a-zA-Z0-9_]{3,28}/g) || [];
    rawTags.push(...m.map(x => x.slice(1)));

    const seen = new Set();
    rawTags.forEach(rt => {
      const k = String(rt || "").toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
      if (!k || k.length < 3 || k.length > 36 || seen.has(k)) return;
      seen.add(k);
      const cur = tagStats.get(k) || { count: 0, erSum: 0, viewsSum: 0 };
      cur.count++; cur.erSum += er; cur.viewsSum += views;
      tagStats.set(k, cur);
    });
  });

  const avgViews = Math.round(totViews / items.length);
  const avgEr = validEr ? +(totEr / validEr).toFixed(2) : 0;
  const mined = Array.from(tagStats.entries())
    .map(([phrase, d]) => ({
      phrase, count: d.count,
      avgEr: +(d.erSum / d.count).toFixed(2),
      avgViews: Math.round(d.viewsSum / d.count)
    }))
    .sort((a, b) => (b.count * 12 + b.avgEr * 8) - (a.count * 12 + a.avgEr * 8))
    .slice(0, 20);

  return { sample: items.length, avgViews, avgEr, mined };
}

function toHash(phrase) {
  const clean = String(phrase || "").toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const joined = words.join("");
  if (joined.length < 3 || joined.length > 28) return "";
  return "#" + joined;
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || "";
  const okOrg = ORIGIN_OK.test(origin);
  res.setHeader("Vary", "Origin");
  if (okOrg) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client-Guard");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method === "GET") return res.status(200).json({ status: "ok", mode: process.env.YOUTUBE_API_KEY ? "yt_v3" : "suggest" });
  if (req.method !== "POST") return res.status(405).json({ error: "Metode tidak diizinkan." });
  if (!okOrg || req.headers["x-client-guard"] !== GUARD) return res.status(403).json({ error: "Akses ditolak." });

  const lim = checkLim(getIp(req));
  if (lim) return res.status(429).json({ error: lim });

  let b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  const q = String(b.q || "").replace(/[^a-zA-Z0-9\s#-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 64);
  if (q.length < 2) return res.status(400).json({ error: "Tulis kata kunci minimal 2 huruf." });

  const cKey = q.toLowerCase();
  const hit = cacheMap.get(cKey);
  if (hit && Date.now() < hit.exp) return res.status(200).json(hit.data);

  const ytKey = (process.env.YOUTUBE_API_KEY || "").trim();
  const [suggs, yt] = await Promise.all([
    getSuggest(q),
    ytKey ? getYouTubeMetrics(q, ytKey) : Promise.resolve(null)
  ]);

  const map = new Map();
  const addTag = (phrase, baseScore, src, er = 0) => {
    const tag = toHash(phrase);
    if (!tag || /^#(fyp|viral|trending|shorts|video)$/i.test(tag)) return;
    const wc = phrase.trim().split(/\s+/).length;
    const tier = wc >= 3 || tag.length >= 15 ? "longtail" : (wc === 2 ? "niche" : "broad");
    const bonus = tier === "longtail" ? 8 : (tier === "niche" ? 5 : -2);
    const sc = Math.max(40, Math.min(99, Math.round(baseScore + bonus)));
    const prev = map.get(tag);
    if (!prev) {
      map.set(tag, { tag, phrase, score: sc, tier, er, src });
    } else {
      prev.score = Math.min(99, Math.max(prev.score, sc) + 6);
      prev.er = Math.max(prev.er, er);
      if (!prev.src.includes(src)) prev.src += "+" + src;
    }
  };

  addTag(q, 80, "inti", yt?.avgEr || 0);
  suggs.forEach((s, i) => addTag(s.text, 84 - Math.min(20, i * 1.4), "suggest", 0));
  if (yt?.mined) {
    yt.mined.forEach(m => {
      const sc = 70 + Math.min(18, m.count * 4) + Math.min(12, m.avgEr * 2.2);
      addTag(m.phrase, sc, "video", m.avgEr);
    });
  }

  const all = Array.from(map.values()).sort((a, b) => b.score - a.score);
  const pick = [
    ...all.filter(x => x.tier === "longtail").slice(0, 6),
    ...all.filter(x => x.tier === "niche").slice(0, 5),
    ...all.filter(x => x.tier === "broad").slice(0, 3)
  ];
  const tags = pick.length >= 5 ? pick : all.slice(0, 14);

  const demandScore = Math.min(50, suggs.length * 3.2);
  const erBonus = yt ? Math.min(30, yt.avgEr * 5.2) : 22;
  const compPenalty = yt && yt.avgViews > 500000 ? 14 : (yt && yt.avgViews > 150000 ? 7 : 0);
  const overall = Math.max(38, Math.min(98, Math.round(24 + demandScore + erBonus - compPenalty)));
  const verdict = overall >= 80 ? "Sangat Bagus (Peluang Tinggi)"
    : overall >= 65 ? "Bagus (Kompetisi Seimbang)"
    : "Ketat (Pakai Hashtag Long-Tail)";

  const data = {
    mode: yt ? "YouTube Data Live (Mode TubeBuddy)" : "YouTube Suggest Live (Gratis)",
    keyword: q,
    overall_score: overall,
    verdict,
    stats: yt ? { sample: yt.sample, avg_views: yt.avgViews, avg_er: yt.avgEr } : null,
    suggestions: suggs.slice(0, 8).map(x => x.text),
    tags
  };

  cacheMap.set(cKey, { exp: Date.now() + 9e5, data });
  if (cacheMap.size > 120) cacheMap.delete(cacheMap.keys().next().value);
  return res.status(200).json(data);
};
// === AKHIR FILE ===
