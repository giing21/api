// api/trends.js — v13d (Anti-500 + CORS * + JSONP + Prioritas Tren ID)
const SAFE_SKIP = /(tewas|bunuh|pembunuhan|perkosa|mayat|jenazah|kecelakaan\s+maut|korupsi|judi\s+online|slot\s+gacor|porn)/i;
const ID_WORDS = /\b(yang|dan|di|dari|cara|cek|harga|baru|untuk|pada|dengan|bisa|ini|jadi|masuk|indonesia|jakarta|warga|resmi|viral|simak|punya|warna|rumah|pakar|jadwal)\b/i;

const FALLBACK = [
  { title: "Tips konten FYP 3 detik terbaru", angle: "Tips konten FYP 3 detik terbaru", heat: 82, cat: "edukasi", traffic: "50K+", status: "HOT" },
  { title: "Ide jualan modal kecil cepat laku", angle: "Ide jualan modal kecil cepat laku", heat: 79, cat: "jualan", traffic: "20K+", status: "HOT" },
  { title: "Setting HP Android biar tidak panas", angle: "Setting HP Android biar tidak panas", heat: 76, cat: "edukasi", traffic: "20K+", status: "NAIK" },
  { title: "Kuliner viral yang lagi ramai dicari", angle: "Kuliner viral yang lagi ramai dicari", heat: 74, cat: "cerita", traffic: "10K+", status: "NAIK" }
];

function cleanXml(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}

function detectCat(txt) {
  if (/\b(game|hok|mlbb|esport|bola|timnas|liga|match|final|turnamen|persib|persija|futsal|league|nba)\b/i.test(txt)) return "gaming";
  if (/\b(promo|harga|diskon|emas|saham|bisnis|usaha|jualan|iphone|samsung|hp|gadget|mobil|motor|yamaha|honda|subsidi)\b/i.test(txt)) return "jualan";
  if (/\b(film|lagu|konser|artis|wisata|kuliner|makan|resep|drama|viral|tiktok)\b/i.test(txt)) return "cerita";
  return "edukasi";
}

function parseNum(s) {
  const raw = String(s || "500").toUpperCase();
  const n = parseFloat(raw.replace(/[^0-9.]/g, "")) || 500;
  return raw.includes("M") ? n * 1e6 : raw.includes("K") ? n * 1e3 : n;
}

function calcHeat(tr, pub, isId) {
  const num = parseNum(tr);
  let base = num >= 50000 ? 94 : num >= 10000 ? 88 : num >= 2000 ? 83 : num >= 500 ? 78 : 73;
  if (isId) base += 6;
  const ts = Date.parse(pub || "");
  if (!Number.isNaN(ts)) base -= Math.min(20, Math.round(Math.max(0, (Date.now() - ts) / 36e5) * 0.9));
  return Math.max(48, Math.min(98, base));
}

async function fetchText(url, ms = 4500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

function parseTrends(xml) {
  const out = [], blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const title = cleanXml((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const traffic = cleanXml((b.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/i) || [])[1]) || "500+";
    const pub = cleanXml((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    const news = cleanXml((b.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/i) || [])[1]);
    if (!title || title.length < 3 || SAFE_SKIP.test(title + " " + news)) continue;
    const isId = ID_WORDS.test(title + " " + news);
    const heat = calcHeat(traffic, pub, isId);
    out.push({ title: title.slice(0, 48), angle: news ? news.slice(0, 92) : title, traffic, heat, status: heat >= 78 ? "HOT" : "NAIK", cat: detectCat(title + " " + news), _id: isId ? 1 : 0 });
  }
  return out.sort((a, b) => (b._id - a._id) || (b.heat - a.heat)).slice(0, 10).map(({ _id, ...r }) => r);
}

function parseNews(xml) {
  const out = [], blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const t = cleanXml((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]).replace(/\s+-\s+[^-]+$/, "").trim();
    const pub = cleanXml((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    if (!t || t.length < 10 || SAFE_SKIP.test(t)) continue;
    const heat = calcHeat("5000", pub, true);
    out.push({ title: t.slice(0, 46), angle: t.slice(0, 92), traffic: "Ramai", heat, status: heat >= 78 ? "HOT" : "NAIK", cat: detectCat(t) });
    if (out.length >= 10) break;
  }
  return out;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=1800");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

  if (req.method === "OPTIONS") return res.status(200).end();
  let list = [];
  try {
    try { list = parseTrends(await fetchText("https://trends.google.com/trending/rss?geo=ID", 4500)); } catch {}
    if (list.length < 4) {
      try {
        const extra = parseNews(await fetchText("https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id", 4200));
        const seen = new Set(list.map(x => x.title.toLowerCase()));
        for (const it of extra) {
          if (!seen.has(it.title.toLowerCase())) { seen.add(it.title.toLowerCase()); list.push(it); }
          if (list.length >= 10) break;
        }
      } catch {}
    }
  } catch {}

  const payload = { ok: true, v: "13d", updated: new Date().toISOString().slice(0, 10), items: list.length ? list.slice(0, 10) : FALLBACK };
  const cbRaw = req.query?.cb || (String(req.url || "").match(/[?&]cb=([^&]+)/) || [])[1] || "";
  const cb = String(cbRaw).replace(/[^a-zA-Z0-9_$.]/g, "");
  if (cb && cb.length <= 40) {
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    return res.status(200).send(`${cb}(${JSON.stringify(payload).replace(/</g, "\\u003c")});`);
  }
  return res.status(200).json(payload);
};
// === AKHIR FILE ===
