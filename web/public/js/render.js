// HTML rendering for matches, filings, holdings and changes.
import { secFolderUrl } from "./edgar.js";
import { STATUS_ORDER } from "./changes.js";
import { esc, fmtInt, fmtPctParen, fmtSigned, fmtUsd } from "./format.js";
import { keepRow } from "./views.js";

/** Issuer name as a button that opens the price chart (see stock.js). */
const stockBtn = (name, cls, cusip, pc, period) =>
  `<button type="button" class="stock" data-name="${esc(name)}" data-cls="${esc(cls)}"
    data-cusip="${esc(cusip)}" data-pc="${esc(pc)}" data-period="${esc(period)}"
    title="Show price history">${esc(name)}</button>`;

const table = (head, body) =>
  `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;

export function matchesHtml(filers) {
  const items = filers.map((f, i) => `<li><button data-i="${i}">
      <span>${esc(f.name)}</span><span class="muted">CIK ${esc(f.cik)} · ${esc(f.state || "-")}</span>
    </button></li>`).join("");
  return `<p>${filers.length} 13F filers match. Pick one:</p><ul>${items}</ul>`;
}

export function filingsHtml(filings) {
  const rows = filings.map((f) => `<tr><td>${esc(f.filed)}</td><td>${esc(f.form)}</td>
    <td>${esc(f.period)}</td><td><a href="${secFolderUrl(f)}" target="_blank" rel="noopener">${esc(f.accession)}</a></td></tr>`).join("");
  return table("<th>Filed</th><th>Form</th><th>Period</th><th>Accession</th>", rows);
}

export function holdingsHtml(view) {
  const rows = view.rows.map((p) => {
    const cls = p.chg === "New" || p.chg > 0 ? "pos" : p.chg < 0 ? "neg" : "";
    return `<tr><td>${stockBtn(p.name, p.cls, p.cusip, p.putCall, view.period)}</td><td>${esc(p.cls)}</td>
    <td>${esc(p.cusip)}</td><td>${esc(p.putCall)}</td>
    <td class="num">${fmtInt(p.shares)}</td><td class="num">${fmtUsd(p.value)}</td>
    <td class="num">${p.pct.toFixed(2)}%</td>
    <td class="num ${cls}">${esc(fmtPctParen(p.chg))}</td></tr>`;
  }).join("");
  return `<p class="muted">${view.rows.length} positions · total ${fmtUsd(view.total)}</p>` + table(
    `<th>Issuer</th><th>Class</th><th>CUSIP</th><th>Put/Call</th>
     <th class="num">Shares</th><th class="num">Value</th><th class="num">% port.</th>
     <th class="num" title="Change in shares held vs the previous quarter">% chg vs prev Q</th>`, rows);
}

export function changesHtml(results, filter) {
  if (!results.length) return "<p>Need at least two quarters with XML holdings to compare.</p>";
  return results.map((rows) => {
    const counts = Object.keys(STATUS_ORDER)
      .map((s) => [s, rows.filter((r) => r.status === s).length]).filter(([, n]) => n);
    const chips = counts.map(([s, n]) => `<span class="chip s-${s}">${n} ${s.toLowerCase()}</span>`).join("");
    const shown = rows.filter((r) => keepRow(r, filter));
    const body = shown.map((r) => {
      const cls = r.shares_change > 0 ? "pos" : r.shares_change < 0 ? "neg" : "";
      return `<tr><td class="s-${r.status}">${r.status}</td>
        <td>${stockBtn(r.name, r.class, r.cusip, r.put_call, r.period)}</td><td>${esc(r.class)}${r.put_call ? " · " + esc(r.put_call) : ""}</td>
        <td class="num">${fmtInt(r.shares_prev)}</td><td class="num">${fmtInt(r.shares)}</td>
        <td class="num ${cls}">${fmtSigned(r.shares_change)}</td>
        <td class="num ${cls}">${r.pct_change === "" ? "" : (r.pct_change > 0 ? "+" : "") + r.pct_change + "%"}</td>
        <td class="num">${fmtUsd(r.value)}</td><td class="num">${r.pct_of_portfolio}%</td></tr>`;
    }).join("");
    const tbl = shown.length ? table(`<th>Status</th><th>Issuer</th><th>Class</th>
      <th class="num">Shares before</th><th class="num">Shares after</th><th class="num">Change</th>
      <th class="num">% chg</th><th class="num">Value now</th><th class="num">% port.</th>`, body)
      : `<p class="muted">Nothing to show for this filter.</p>`;
    return `<div class="quarter"><h3>${esc(rows[0].prev_period)} → ${esc(rows[0].period)}</h3>
      <div class="chips">${chips}</div>${tbl}</div>`;
  }).join("");
}
