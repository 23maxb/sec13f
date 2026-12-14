// Per-period snapshots and quarter-over-quarter position changes.
import { amendmentType, fetchHoldings } from "./edgar.js";

const DOLLARS_SINCE = "2023-01-03"; // before this, `value` was in $1000s
export const STATUS_ORDER = { NEW: 0, ADDED: 1, REDUCED: 2, EXITED: 3, UNCHANGED: 4 };

const num = (s) => { const n = parseFloat(s); return Number.isFinite(n) ? n : 0; };

function scaled(rows, filed) {
  const mult = filed >= DOLLARS_SINCE ? 1 : 1000;
  return rows.map((r) => ({ ...r, value: num(r.value) * mult }));
}

/** Holdings for one period, applying amendments in filing order. */
export async function snapshot(periodFilings) {
  const sorted = [...periodFilings].sort((a, b) =>
    (a.filed + a.accession).localeCompare(b.filed + b.accession));
  let rows = null;
  for (const f of sorted) {
    const fetched = await fetchHoldings(f);
    if (!fetched) continue;
    const s = scaled(fetched, f.filed);
    if (f.form === "13F-HR" || rows === null) rows = s;
    else if ((await amendmentType(f)) === "NEW HOLDINGS") rows = rows.concat(s);
    else rows = s; // RESTATEMENT replaces
  }
  return rows;
}

export function groupByPeriod(filings) {
  const by = {};
  for (const f of filings) {
    if (f.form.startsWith("13F-HR") && f.period) (by[f.period] ||= []).push(f);
  }
  return by;
}

/** One position per (cusip, put/call). */
export function aggregate(rows) {
  const pos = new Map();
  for (const r of rows) {
    const key = `${(r.cusip || "").toUpperCase()}|${(r.putCall || "").toUpperCase()}`;
    if (!pos.has(key)) {
      pos.set(key, { name: r.nameOfIssuer || "", cls: r.titleOfClass || "",
        cusip: (r.cusip || "").toUpperCase(), putCall: (r.putCall || "").toUpperCase(),
        shares: 0, value: 0 });
    }
    const p = pos.get(key);
    p.shares += num(r.sshPrnamt);
    p.value += r.value;
  }
  return pos;
}

export function compare(prev, cur, period, prevPeriod) {
  let total = 0;
  for (const p of cur.values()) total += p.value;
  total ||= 1;
  const out = [];
  for (const key of new Set([...prev.keys(), ...cur.keys()])) {
    const a = prev.get(key), b = cur.get(key);
    const s0 = a ? a.shares : 0, s1 = b ? b.shares : 0;
    const status = !a ? "NEW" : !b ? "EXITED" : s1 > s0 ? "ADDED" : s1 < s0 ? "REDUCED" : "UNCHANGED";
    const ref = b || a;
    out.push({
      period, prev_period: prevPeriod, status, name: ref.name, class: ref.cls,
      cusip: ref.cusip, put_call: ref.putCall,
      shares_prev: Math.round(s0), shares: Math.round(s1),
      shares_change: Math.round(s1 - s0),
      pct_change: s0 ? +(((s1 - s0) / s0) * 100).toFixed(2) : "",
      value_prev: a ? Math.round(a.value) : 0, value: b ? Math.round(b.value) : 0,
      pct_of_portfolio: b ? +((b.value / total) * 100).toFixed(2) : 0,
    });
  }
  out.sort((x, y) => STATUS_ORDER[x.status] - STATUS_ORDER[y.status]
    || Math.abs(y.value - y.value_prev) - Math.abs(x.value - x.value_prev));
  return out;
}

/** Changes for the newest `quarters` periods, newest first. */
export async function quarterlyChanges(filings, quarters, onProgress = () => {}) {
  const by = groupByPeriod(filings);
  const periods = Object.keys(by).sort().reverse().slice(0, quarters + 1);
  const snaps = {};
  let done = 0;
  // Small concurrency to stay polite to SEC.
  const queue = [...periods];
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      const rows = await snapshot(by[p]);
      if (rows) snaps[p] = aggregate(rows);
      onProgress(++done, periods.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const keys = periods.filter((p) => snaps[p]);
  const results = [];
  for (let i = 0; i < keys.length - 1; i++) {
    results.push(compare(snaps[keys[i + 1]], snaps[keys[i]], keys[i], keys[i + 1]));
  }
  return results;
}
