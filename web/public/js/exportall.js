// "Download for all in list": the current tab's view for every filer in a
// list, as one CSV (with Filer/CIK columns), one Excel workbook (a sheet per
// filer) or one print/PDF document (a section per filer, page breaks between).
import { getChanges, getFiler, getHoldings } from "./filers.js";
import { downloadBlob, esc, viewToCsv } from "./format.js";
import { changesHtml, filingsHtml, holdingsHtml } from "./render.js";
import { changesView, filingsView, holdingsView, keepRow } from "./views.js";
import { xlsxWorkbook } from "./xlsx.js";

/**
 * Load and build the view for one filer.
 * opts: { tab, quarters, filter }. Holdings use the filer's selected period.
 * Returns { fd, view|null, html, note }.
 */
async function filerView(cik, opts) {
  const fd = await getFiler(cik);
  if (opts.tab === "filings") {
    return { fd, view: filingsView(fd.filings), html: filingsHtml(fd.filings) };
  }
  if (!fd.reports) return { fd, view: null, note: "Only 13F-NT notices (no holdings reported)." };
  if (opts.tab === "changes") {
    const results = await getChanges(fd, opts.quarters);
    if (!results.length) return { fd, view: null, note: "Not enough quarters to compare." };
    return { fd, view: changesView(results, opts.filter, opts.quarters),
      html: changesHtml(results, opts.filter),
      empty: !results.some((rs) => rs.some((r) => keepRow(r, opts.filter))) };
  }
  const period = fd.selectedPeriod || fd.periods[0];
  const h = await getHoldings(fd, period);
  if (!h.positions) return { fd, view: null, note: `No XML holdings table for ${period} (pre-2013).` };
  const view = holdingsView(h.positions, period, h.prevPositions, h.prevPeriod);
  return { fd, view, html: holdingsHtml(view) };
}

/** Views for all filers, sequentially (gentle on SEC), with progress. */
export async function collect(list, opts, onProgress = () => {}) {
  const out = [];
  for (let i = 0; i < list.filers.length; i++) {
    const f = list.filers[i];
    onProgress(i, list.filers.length, f.name);
    try {
      out.push(await filerView(f.cik, opts));
    } catch (e) {
      out.push({ fd: { cik: f.cik, company: f.name }, view: null, note: `Failed to load: ${e.message}` });
    }
  }
  onProgress(list.filers.length, list.filers.length, "");
  return out;
}

const slugify = (s) => s.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
export const listFileBase = (list, opts) =>
  `sec13f_list_${slugify(list.name) || "list"}_${opts.tab}${opts.tab === "changes" ? `_${opts.quarters}q_${opts.filter}` : ""}`;

export function downloadCsvAll(list, opts, items) {
  const withData = items.filter((it) => it.view);
  if (!withData.length) return false;
  const columns = [{ key: "_filer", label: "Filer" }, { key: "_cik", label: "CIK" },
    ...withData[0].view.columns];
  const rows = withData.flatMap((it) =>
    it.view.rows.map((r) => ({ ...r, _filer: it.fd.company, _cik: it.fd.cik })));
  downloadBlob(new Blob([viewToCsv({ columns, rows })], { type: "text/csv" }),
    `${listFileBase(list, opts)}.csv`);
  return true;
}

export function downloadXlsxAll(list, opts, items) {
  const sheets = items.filter((it) => it.view).map((it) => ({ name: it.fd.company, view: it.view }));
  if (!sheets.length) return false;
  downloadBlob(xlsxWorkbook(sheets), `${listFileBase(list, opts)}.xlsx`);
  return true;
}

/** Fill #print-all with one section per filer and open the print dialog. */
export function printAll(list, opts, items, describe) {
  const box = document.getElementById("print-all");
  const when = new Date().toLocaleString();
  box.innerHTML = items.map((it) => `<section class="pa-section">
      <div class="pa-head">
        <div class="print-title"><b>sec13f</b> · ${esc(it.fd.company)} <span class="muted">CIK ${esc(it.fd.cik)}</span></div>
        <div class="pa-view">${esc(it.view ? `${it.view.title} · ${it.view.subtitle} · ${it.view.rows.length} rows` : describe)}</div>
        <div class="muted pa-meta">List “${esc(list.name)}” · Source: SEC EDGAR 13F filings · generated ${esc(when)}</div>
      </div>
      ${it.view ? (it.view.rows.length ? it.html : "<p>Nothing to show for this filter.</p>") : `<p>${esc(it.note || "No data.")}</p>`}
    </section>`).join("");
  const prevTitle = document.title;
  document.title = listFileBase(list, opts);
  document.body.classList.add("printing-all");
  const done = () => {
    document.body.classList.remove("printing-all");
    box.innerHTML = "";
    document.title = prevTitle;
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}
