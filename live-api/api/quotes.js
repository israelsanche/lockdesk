// LockDesk live quotes: fetches the 10-year yield and two MBS funds from Yahoo Finance and returns them
// with permissive-for-your-site CORS so the web app's "Refresh now" button can read them.
// Fixed symbols only: nothing from the request is ever used to build the upstream URL.

const ALLOWED_ORIGINS = ["https://israelsanche.github.io"];
const SYMBOLS = [
  { key: "tnx", sym: "%5ETNX", label: "10-Year Treasury yield (%)", required: true },
  { key: "mbb", sym: "MBB", label: "MBS ETF (MBB)", required: true },
  { key: "vmbs", sym: "VMBS", label: "MBS ETF (VMBS)", required: false },
];
const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;

async function fetchSymbol(s) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${s.sym}?range=5d&interval=15m`;
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; lockdesk-live/1.0)" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`${s.key}: upstream HTTP ${r.status}`);
  const j = await r.json();
  const d = j && j.chart && j.chart.result && j.chart.result[0];
  if (!d) throw new Error(`${s.key}: no data`);
  const m = d.meta || {};
  let price = m.regularMarketPrice, prev = m.previousClose;
  if (typeof price !== "number" || typeof prev !== "number") throw new Error(`${s.key}: missing price`);
  let scale = 1;
  if (s.key === "tnx" && price > 20) scale = 0.1; // some feeds quote the yield times ten
  price *= scale; prev *= scale;
  const ts = d.timestamp || [], cl = (d.indicators && d.indicators.quote && d.indicators.quote[0].close) || [];
  const bars = [];
  for (let i = 0; i < ts.length; i++) if (typeof cl[i] === "number") bars.push([ts[i], round(cl[i] * scale, 4)]);
  return {
    key: s.key,
    quote: { label: s.label, price: round(price, 4), prevClose: round(prev, 4), change: round(price - prev, 4), changePct: round((price / prev - 1) * 100, 3) },
    time: m.regularMarketTime || (bars.length ? bars[bars.length - 1][0] : null),
    bars,
  };
}

module.exports = async (req, res) => {
  const origin = req.headers && req.headers.origin;
  res.setHeader("Vary", "Origin");
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  }
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method !== "GET") { res.statusCode = 405; return res.end(); }

  const results = await Promise.allSettled(SYMBOLS.map(fetchSymbol));
  const out = { quotes: {}, intraday: {}, errors: [] };
  let quoteTime = 0;
  results.forEach((r, i) => {
    const s = SYMBOLS[i];
    if (r.status === "fulfilled") {
      out.quotes[s.key] = r.value.quote;
      if (s.key !== "vmbs") out.intraday[s.key] = r.value.bars;
      if (r.value.time && r.value.time > quoteTime) quoteTime = r.value.time;
    } else {
      out.errors.push(String(r.reason && r.reason.message || r.reason));
    }
  });
  const ok = out.quotes.tnx && out.quotes.mbb;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", ok ? "public, s-maxage=20, stale-while-revalidate=40" : "no-store");
  if (!ok) { res.statusCode = 502; return res.end(JSON.stringify({ error: "quotes unavailable", details: out.errors })); }
  out.generatedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  out.quoteTime = new Date(quoteTime * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  res.statusCode = 200;
  res.end(JSON.stringify(out));
};
