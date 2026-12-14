// Ticker lookup (CUSIP -> symbol) and Twelve Data weekly prices, cached
// globally in KV (free tier: 800 credits/day, 8/minute for the whole site).

const TD = "https://api.twelvedata.com";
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

/** Share classes use a dot in Twelve Data: LEN/B, LEN-B -> LEN.B */
export const normalizeSymbol = (s) =>
  s.trim().toUpperCase().replace(/[/\-]([A-Z])$/, ".$1");

// ---------- ticker lookup ----------
async function viaOpenFigi(cusip) {
  const r = await fetch("https://api.openfigi.com/v3/mapping", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([{ idType: "ID_CUSIP", idValue: cusip, exchCode: "US" }]),
  });
  if (!r.ok) return null;
  const [res] = await r.json();
  const hit = (res?.data || []).find((d) => d.ticker);
  return hit ? { symbol: normalizeSymbol(hit.ticker), name: hit.name, source: "OpenFIGI" } : null;
}

const GOOD_TYPES = new Set(["Common Stock", "ETF", "American Depositary Receipt", "REIT"]);

async function viaSymbolSearch(name) {
  // Trim 13F abbreviations that hurt matching ("CORP", "INC", "COM").
  const q = name.replace(/\b(INC|CORP|CO|LTD|PLC|SA|SPA|NV|AG|HOLDINGS?|GROUP|THE)\b\.?/gi, " ")
    .replace(/\s+/g, " ").trim();
  if (!q) return null;
  const r = await fetch(`${TD}/symbol_search?${new URLSearchParams({ symbol: q, outputsize: "10" })}`);
  if (!r.ok) return null;
  const list = (await r.json()).data || [];
  const us = list.filter((m) => m.country === "United States");
  const pick = us.find((m) => GOOD_TYPES.has(m.instrument_type)) || us[0];
  return pick ? { symbol: normalizeSymbol(pick.symbol), name: pick.instrument_name,
    source: "Twelve Data search" } : null;
}

export async function tickerLookup(url, env) {
  const cusip = (url.searchParams.get("cusip") || "").toUpperCase();
  const name = (url.searchParams.get("name") || "").slice(0, 80);
  if (!CUSIP_RE.test(cusip)) return json(400, { error: "bad cusip" });

  const key = `t2:${cusip}`;
  const cached = await env.CACHE.get(key, "json");
  if (cached) return json(200, cached, 3600);

  let found = await viaOpenFigi(cusip).catch(() => null);
  if (!found && name) found = await viaSymbolSearch(name).catch(() => null);
  const body = found || { symbol: null };
  await env.CACHE.put(key, JSON.stringify(body),
    { expirationTtl: found ? TICKER_TTL_S : MISS_TTL_S });
  return json(200, body, 3600);
}

// ---------- prices ----------
class LimitError extends Error {}

async function twelveDataWeekly(env, symbol) {
  if (!env.TWELVEDATA_KEY) throw new Error("price service not configured");
  const qs = new URLSearchParams({ symbol, interval: "1week", outputsize: "5000",
    adjust: "all", order: "asc", apikey: env.TWELVEDATA_KEY });
  const r = await fetch(`${TD}/time_series?${qs}`);
  const d = await r.json().catch(() => ({}));
  if (d.status === "ok") {
    return (d.values || []).map((v) => [v.datetime, +v.close]).filter((p) => p[1] > 0);
  }
  if (d.code === 429) throw new LimitError(d.message || "rate limited");
  if (d.code === 400 || d.code === 404) return null; // unknown symbol
  throw new Error(d.message || `Twelve Data HTTP ${r.status}`);
}

export async function priceHistory(url, env) {
  const symbol = normalizeSymbol(url.searchParams.get("symbol") || "");
  if (!SYMBOL_RE.test(symbol)) return json(400, { error: "bad symbol" });

  const key = `td:${symbol}`;
  const cached = await env.CACHE.get(key, "json");
  if (cached && Date.now() - cached.fetchedAt < PRICE_FRESH_MS) {
    return json(200, cached, 3600);
  }
  try {
    const points = await twelveDataWeekly(env, symbol);
    if (!points?.length) return json(404, { error: `No price data for ${symbol}` });
    const body = { symbol, fetchedAt: Date.now(), points };
    await env.CACHE.put(key, JSON.stringify(body));
    return json(200, body, 3600);
  } catch (e) {
    if (cached) return json(200, { ...cached, stale: true }, 300); // serve old data
    if (e instanceof LimitError) {
      return json(429, { error: "Price data is busy (free-tier rate limit). Try again in a minute.",
        detail: String(e.message).slice(0, 300) });
    }
    return json(502, { error: "Price service unavailable" });
  }
}
