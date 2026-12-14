// Per-filer data cache: filings, holdings per period, changes per quarter count.
// Loads are memoized as promises so concurrent requests share one fetch, and
// resolved values are kept for synchronous rendering/export.
import { list13fFilings } from "./edgar.js";
import { aggregate, groupByPeriod, quarterlyChanges, snapshot } from "./changes.js";

const cache = new Map(); // cik -> FilerData

function memo(map, key, fn) {
  if (!map.has(key)) {
    const p = fn().catch((e) => { map.delete(key); throw e; });
    map.set(key, p);
  }
  return map.get(key);
}

/** Filer metadata + filing list (cached). */
export function getFiler(cik) {
  cik = String(parseInt(cik, 10));
  if (!cache.has(cik)) {
    const fd = { cik, company: "", filings: [], periods: [], reports: 0, selectedPeriod: "",
      ready: null, holdingsP: new Map(), holdings: new Map(), changesP: new Map(), changes: new Map() };
    fd.ready = list13fFilings(cik).then(({ company, filings }) => {
      fd.company = company;
      fd.filings = filings;
      fd.periods = Object.keys(groupByPeriod(filings)).sort().reverse(); // newest first
      fd.reports = filings.filter((f) => f.form.startsWith("13F-HR")).length;
      fd.selectedPeriod = fd.periods[0] || "";
      return fd;
    }).catch((e) => { cache.delete(cik); throw e; });
    cache.set(cik, fd);
  }
  return cache.get(cik).ready;
}

/** Holdings for one period plus the prior period (for % change). */
export function getHoldings(fd, period) {
  return memo(fd.holdingsP, period, async () => {
    const by = groupByPeriod(fd.filings);
    const asc = Object.keys(by).sort();
    const prevPeriod = asc[asc.indexOf(period) - 1] || "";
    const [rows, prevRows] = await Promise.all([
      snapshot(by[period]),
      prevPeriod ? snapshot(by[prevPeriod]) : null,
    ]);
    const h = {
      period,
      positions: rows ? aggregate(rows) : null,
      prevPositions: prevRows ? aggregate(prevRows) : null,
      prevPeriod: prevRows ? prevPeriod : "",
    };
    fd.holdings.set(period, h);
    return h;
  });
}

/** Quarter-over-quarter changes for the newest `quarters` periods. */
export function getChanges(fd, quarters, onProgress) {
  return memo(fd.changesP, quarters, async () => {
    const results = await quarterlyChanges(fd.filings, quarters, onProgress);
    fd.changes.set(quarters, results);
    return results;
  });
}

/** Synchronous peek at an already-loaded filer (or undefined). */
export function peekFiler(cik) {
  const fd = cache.get(String(parseInt(cik, 10)));
  return fd && fd.company ? fd : undefined;
}
