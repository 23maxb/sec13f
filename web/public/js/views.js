// "What is on screen" as columns + rows, shared by CSV, Excel and print.
// Each column: { key, label, type: "text" | "int" | "usd" | "pct" }.

export const STATUS_LABELS = {
  moves: "Changes only", all: "Everything", NEW: "New", ADDED: "Added",
  REDUCED: "Reduced", EXITED: "Exited",
};

export function keepRow(r, filter) {
  if (filter === "all") return true;
  if (filter === "moves") return r.status !== "UNCHANGED";
  return r.status === filter;
}

const CHANGE_COLS = [
  { key: "period", label: "Period", type: "text" },
  { key: "prev_period", label: "Prev period", type: "text" },
  { key: "status", label: "Status", type: "text" },
  { key: "name", label: "Issuer", type: "text" },
  { key: "class", label: "Class", type: "text" },
  { key: "cusip", label: "CUSIP", type: "text" },
  { key: "put_call", label: "Put/Call", type: "text" },
  { key: "shares_prev", label: "Shares before", type: "int" },
  { key: "shares", label: "Shares after", type: "int" },
  { key: "shares_change", label: "Change", type: "int" },
  { key: "pct_change", label: "% chg", type: "pct" },
  { key: "value_prev", label: "Value before", type: "usd" },
  { key: "value", label: "Value now", type: "usd" },
  { key: "pct_of_portfolio", label: "% port.", type: "pct" },
];

const HOLDING_COLS = [
  { key: "name", label: "Issuer", type: "text" },
  { key: "cls", label: "Class", type: "text" },
  { key: "cusip", label: "CUSIP", type: "text" },
  { key: "putCall", label: "Put/Call", type: "text" },
  { key: "shares", label: "Shares", type: "int" },
  { key: "value", label: "Value", type: "usd" },
  { key: "pct", label: "% port.", type: "pct" },
  { key: "chg", label: "% chg vs prev Q", type: "pctp" },
];

const FILING_COLS = [
  { key: "filed", label: "Filed", type: "text" },
  { key: "form", label: "Form", type: "text" },
  { key: "period", label: "Period", type: "text" },
  { key: "accession", label: "Accession", type: "text" },
];

export function changesView(results, filter, quarters) {
  const rows = results.flatMap((rs) => rs.filter((r) => keepRow(r, filter)));
  const range = results.length
    ? `${results[results.length - 1][0].prev_period} → ${results[0][0].period}` : "";
  return {
    slug: `changes_${quarters}q_${filter}`,
    title: "Quarterly position changes",
    subtitle: `${quarters} quarter${quarters > 1 ? "s" : ""} (${range}) · Show: ${STATUS_LABELS[filter]}`,
    columns: CHANGE_COLS, rows,
  };
}

/** % change in shares vs the prior period: number, "New", or "" if unknown. */
function shareChange(key, p, prevPositions) {
  if (!prevPositions) return "";
  const prev = prevPositions.get(key);
  if (!prev || !prev.shares) return "New";
  return +(((p.shares - prev.shares) / prev.shares) * 100).toFixed(2);
}

export function holdingsView(positions, period, prevPositions, prevPeriod) {
  const list = [...positions.entries()].sort((a, b) => b[1].value - a[1].value);
  const total = list.reduce((s, [, p]) => s + p.value, 0) || 1;
  const vs = prevPositions ? ` · % chg vs ${prevPeriod}` : " · no prior quarter to compare";
  return {
    slug: `holdings_${period}`,
    title: "Holdings",
    subtitle: `Period ${period} · ${list.length} positions · total $${Math.round(total).toLocaleString("en-US")}${vs}`,
    columns: HOLDING_COLS,
    period,
    total,
    rows: list.map(([key, p]) => ({ ...p, pct: +((p.value / total) * 100).toFixed(2),
      chg: shareChange(key, p, prevPositions) })),
  };
}

export function filingsView(filings) {
  return {
    slug: "filings", title: "13F filings",
    subtitle: `${filings.length} filings`, columns: FILING_COLS, rows: filings,
  };
}
