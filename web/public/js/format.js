// Formatting, HTML escaping and CSV export helpers.

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const fmtInt = (n) => (n === "" || n == null ? "" : Math.round(n).toLocaleString("en-US"));

export function fmtUsd(n) {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

export function fmtPctParen(n) {
  if (n === "" || n == null || !Number.isFinite(+n)) return n ?? "";
  const s = `${Math.abs(+n).toFixed(2)}%`;
  return +n < 0 ? `(${s})` : s;
}

export const fmtSigned = (n) => (n > 0 ? "+" : "") + fmtInt(n);

export function viewToCsv(view) {
  const cell = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = view.columns.map((c) => cell(c.label)).join(",");
  const body = view.rows.map((r) => view.columns.map((c) => cell(r[c.key])).join(","));
  return [head, ...body].join("\n");
}

export function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
