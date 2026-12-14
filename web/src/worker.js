// sec13f Worker: a narrow, cached proxy to SEC EDGAR.
// The browser does all parsing; this only adds the SEC-required
// User-Agent, restricts which SEC URLs can be fetched, and caches.

import { priceHistory, tickerLookup } from "./prices.js";

const SEC = "https://www.sec.gov";
const DATA = "https://data.sec.gov";

const HOUR = 3600;
const MONTH = 30 * 24 * HOUR;

// Each route maps an /api path to an SEC URL + cache TTL, or null if invalid.
const ROUTES = [
  {
    // /api/search?q=vorpal  -> companies with 13F-HR filings (Atom XML)
    re: /^\/api\/search$/,
    build: (_m, url) => {
      const q = (url.searchParams.get("q") || "").trim();
      if (!q || q.length > 100) return null;
      const p = new URLSearchParams({
        action: "getcompany", company: q, type: "13F-HR",
        owner: "include", count: "100", output: "atom",
      });
      return { target: `${SEC}/cgi-bin/browse-edgar?${p}`, ttl: HOUR };
    },
  },
  {
    // /api/submissions/CIK0001067983.json (+ -submissions-001.json pages)
    re: /^\/api\/submissions\/(CIK\d{10}(?:-submissions-\d{3})?\.json)$/,
    build: (m) => ({ target: `${DATA}/submissions/${m[1]}`, ttl: HOUR }),
  },
  {
    // /api/archives/1067983/000119312526463399/index.json | *.xml
    re: /^\/api\/archives\/(\d{1,10})\/(\d{18})\/(index\.json|[\w.-]{1,100}\.xml)$/i,
    build: (m) => ({
      target: `${SEC}/Archives/edgar/data/${m[1]}/${m[2]}/${m[3]}`,
      ttl: MONTH, // filed documents never change
    }),
  },
];

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function proxy(target, ttl, env, ctx) {
  const cache = caches.default;
  const key = new Request(target);
  const hit = await cache.match(key);
  if (hit) return hit;

  const upstream = await fetch(target, {
    headers: {
      "User-Agent": env.SEC_USER_AGENT || "sec13f-web admin@example.com",
      "Accept-Encoding": "gzip, deflate",
    },
  });
  if (!upstream.ok) {
    return json(upstream.status, { error: `SEC returned ${upstream.status}` });
  }
  const resp = new Response(upstream.body, {
    headers: {
      "content-type": upstream.headers.get("content-type") || "text/plain",
      "cache-control": `public, max-age=${ttl}`,
    },
  });
  ctx.waitUntil(cache.put(key, resp.clone()));
  return resp;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    if (request.method !== "GET") return json(405, { error: "GET only" });
    try {
      if (url.pathname === "/api/ticker") return await tickerLookup(url, env);
      if (url.pathname === "/api/prices") return await priceHistory(url, env);
    } catch (e) {
      return json(502, { error: "lookup failed" });
    }

    for (const r of ROUTES) {
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const built = r.build(m, url);
      if (!built) return json(400, { error: "bad request" });
      try {
        return await proxy(built.target, built.ttl, env, ctx);
      } catch (e) {
        return json(502, { error: "SEC fetch failed" });
      }
    }
    return json(404, { error: "unknown endpoint" });
  },
};
