// Ticker lookup (CUSIP -> symbol) and Alpha Vantage weekly prices,
// cached globally in KV because the Alpha Vantage free tier allows
// only ~25 calls per day for the whole site.

const AV = "https://www.alphavantage.co/query";
const DAY = 24 * 3600 * 1000;
const PRICE_FRESH_MS = DAY;          // refetch prices at most daily
const TICKER_TTL_S = 90 * 24 * 3600; // CUSIP -> ticker rarely changes
const MISS_TTL_S = 7 * 24 * 3600;    // remember "no ticker" for a week

export const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/;
const CUSIP_RE = /^[0-9A-Z]{8,9}$/;

function json(status, body, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}

class AvLimitError extends Error {}

async function alphaVantage(env, params) {
  if (!env.ALPHAVANTAGE_KEY) throw new Error("price service not configured");
  const qs = new URLSearchParams({ ...params, apikey: env.ALPHAVANTAGE_KEY });
  const r = await fetch(`${AV}?${qs}`);
  if (!r.ok) throw new Error(`Alpha Vantage HTTP ${r.status}`);
  const d = await r.json();
  // Free-tier limit / premium notices come back as 200 with Note/Information.
  if (d.Note || d.Information) throw new AvLimitError(d.Note || d.Information);
  return d;
}

// ---------- ticker lookup ----------
const toAvSymbol = (t) => t.replace(/\//g, "-").toUpperCase(); // LEN/B -> LEN-B

async function viaOpenFigi(cusip) {
  const r = await fetch("https://api.openfigi.com/v3/mapping", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([{ idType: "ID_CUSIP", idValue: cusip, exchCode: "US" }]),
  });
  if (!r.ok) return null;
  const [res] = await r.json();
  const hit = (res?.data || []).find((d) => d.ticker);
  return hit ? { symbol: toAvSymbol(hit.ticker), name: hit.name, source: "OpenFIGI" } : null;
}

async function viaSymbolSearch(env, name) {
  // Trim 13F abbreviations that hurt matching ("CORP", "INC", "COM").
  const q = name.replace(/\b(INC|CORP|CO|LTD|PLC|SA|SPA|NV|AG|HOLDINGS?|GROUP|THE)\b\.?/gi, " ")
    .replace(/\s+/g, " ").trim();
  if (!q) return null;
  const d = await alphaVantage(env, { function: "SYMBOL_SEARCH", keywords: q });
  const matches = d.bestMatches || [];
  const pick = matches.find((m) => m["4. region"] === "United States")
    || matches.find((m) => +m["9. matchScore"] >= 0.6);
  return pick ? { symbol: pick["1. symbol"], name: pick["2. name"],
    source: "Alpha Vantage search" } : null;
}

export async function tickerLookup(url, env) {
  const cusip = (url.searchParams.get("cusip") || "").toUpperCase();
  const name = (url.searchParams.get("name") || "").slice(0, 80);
  if (!CUSIP_RE.test(cusip)) return json(400, { error: "bad cusip" });

  const key = `t:${cusip}`;
  const cached = await env.CACHE.get(key, "json");
  if (cached) return json(200, cached, 3600);

  let found = await viaOpenFigi(cusip).catch(() => null);
  if (!found && name) {
    try {
      found = await viaSymbolSearch(env, name);
    } catch (e) {
      if (e instanceof AvLimitError) {
        return json(429, { error: "Daily price-data limit reached; enter a ticker manually or try tomorrow." });
      }
    }
  }
  const body = found || { symbol: null };
  await env.CACHE.put(key, JSON.stringify(body),
    { expirationTtl: found ? TICKER_TTL_S : MISS_TTL_S });
  return json(200, body, 3600);
}

// ---------- prices ----------
function compact(d) {
  const series = d["Weekly Adjusted Time Series"] || {};
  return Object.keys(series).sort().map((date) => {
    const p = series[date];
    return [date, +p["5. adjusted close"], +p["4. close"]];
  });
}

export async function priceHistory(url, env) {
  const symbol = (url.searchParams.get("symbol") || "").toUpperCase();
  if (!SYMBOL_RE.test(symbol)) return json(400, { error: "bad symbol" });

  const key = `p:${symbol}`;
  const cached = await env.CACHE.get(key, "json");
  if (cached && Date.now() - cached.fetchedAt < PRICE_FRESH_MS) {
    return json(200, cached, 3600);
  }
  try {
    const d = await alphaVantage(env, { function: "TIME_SERIES_WEEKLY_ADJUSTED", symbol });
    if (d["Error Message"]) return json(404, { error: `No price data for ${symbol}` });
    const points = compact(d);
    if (!points.length) return json(404, { error: `No price data for ${symbol}` });
    const body = { symbol, fetchedAt: Date.now(), points };
    await env.CACHE.put(key, JSON.stringify(body));
    return json(200, body, 3600);
  } catch (e) {
    if (cached) return json(200, { ...cached, stale: true }, 300); // serve old data
    if (e instanceof AvLimitError) {
      return json(429, { error: "Daily price-data limit reached (Alpha Vantage free tier). Try again tomorrow.",
        detail: String(e.message).slice(0, 300) });
    }
    return json(502, { error: "Price service unavailable" });
  }
}
