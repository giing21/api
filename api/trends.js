// api/trends.js — v13b (CORS-Safe + Prioritas Tren Bahasa Indonesia)
const SAFE_SKIP = /(tewas|bunuh|pembunuhan|perkosa|mayat|jenazah|kecelakaan\s+maut|korupsi|judi\s+online|slot\s+gacor|porn)/i;
const ID_WORDS = /\b(yang|dan|di|dari|cara|cek|harga|baru|untuk|pada|dengan|bisa|ini|jadi|masuk|indonesia|jakarta|warga|resmi|viral|simak|punya|warna|rumah|pakar|jadwal)\b/i;

const FALLBACK_TRENDS = [
  { title: "Tips konten FYP 3 detik terbaru", heat: 82, cat: "edukasi", traffic: "50K+" },
  { title: "Ide jualan modal kecil cepat laku", heat: 79, cat: "jualan", traffic: "20K+" },
  { title: "Setting HP Android biar tidak cepat panas", heat: 76, cat: "edukasi", traffic: "20K+" },
  { title: "Rekomendasi makanan viral lagi ramai", heat: 74, cat: "cerita", traffic: "10K+" }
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

function parseTraffic(s) {
  const raw = String(s || "500").toUpperCase();
  const n = parseFloat(raw.replace(/[^0-9.]/g, "")) || 500;
  if (raw.includes("M")) return n * 1000000;
  if (raw.includes("K")) return n * 1000;
  return n;
}

function calcHeat(trafficStr, pubDateStr, isIndo) {
  const num = parseTraffic(trafficStr);
  let base = num >= 50000 ? 94 : num >= 10000 ? 88 : num >= 2000 ? 83 : num >= 500 ? 78 : 73;
  if (isIndo) base += 6;
  const pub = Date.parse(pubDateStr || "");
  if (!Number.isNaN(pub)) {
    const hrs = Math.max(0, (Date.now() - pub) / 36e5);
    base -= Math.min(20, Math.round(hrs * 0.9));
  }
  return Math.max(48, Math.min(98, base));
}

async function fetchText(url, ms = 4800) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; StudioTrendBot/1.0)" },
      signal: ctrl.signal
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

function parseTrendsRss(xml) {
  const items = [], blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const title = cleanXml((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const traffic = cleanXml((b.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/i) || [])[1]) || "500+";
    const pub = cleanXml((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    const news = cleanXml((b.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/i) || [])[1]);
    if (!title || title.length < 3 || SAFE_SKIP.test(title + " " + news)) continue;
    const isIndo = ID_WORDS.test(title + " " + news);
    const heat = calcHeat(traffic, pub, isIndo);
    items.push({
      title: title.slice(0, 48),
      angle: news ? news.slice(0, 92) : title,
      traffic,
      heat,
      status: heat >= 78 ? "HOT" : "NAIK",
      cat: detectCat(title + " " + news),
      _id: isIndo ? 1 : 0
    });
  }
  return items.sort((a, b) => (b._id - a._id) || (b.heat - a.heat)).slice(0, 12).map(({ _id, ...rest }) => rest);
}

function parseNewsRss(xml) {
  const items = [], blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const rawT = cleanXml((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]).replace(/\s+-\s+[^-]+$/, "").trim();
    const pub = cleanXml((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    if (!rawT || rawT.length < 10 || SAFE_SKIP.test(rawT)) continue;
    const heat = calcHeat("5000", pub, true);
    items.push({ title: rawT.slice(0, 46), angle: rawT.slice(0, 92), traffic: "Ramai", heat, status: heat >= 78 ? "HOT" : "NAIK", cat: detectCat(rawT) });
    if (items.length >= 10) break;
  }
  return items;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "public, s-maxage=7200, stale-while-revalidate=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Gunakan GET." });

  let list = [];
  try {
    list = parseTrendsRss(await fetchText("https://trends.google.com/trending/rss?geo=ID", 4600));
  } catch {}

  if (list.length < 4) {
    try {
      const extra = parseNewsRss(await fetchText("https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id", 4400));
      const seen = new Set(list.map(x => x.title.toLowerCase()));
      for (const it of extra) {
        if (!seen.has(it.title.toLowerCase())) { seen.add(it.title.toLowerCase()); list.push(it); }
        if (list.length >= 10) break;
      }
    } catch {}
  }

  if (!list.length) list = FALLBACK_TRENDS.map(x => ({ ...x, angle: x.title, status: "HOT" }));

  return res.status(200).json({
    ok: true,
    updated: new Date().toISOString().slice(0, 10),
    items: list.slice(0, 10)
  });
};
// === AKHIR FILE ===
