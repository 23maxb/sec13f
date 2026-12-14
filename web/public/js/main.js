// Page controller: search -> filer (holdings / changes / filings), saved lists
// with a multi-filer view, and exports of the current view (one filer or all
// filers in the open list).
import { searchFilers } from "./edgar.js";
import { getChanges, getFiler, getHoldings, peekFiler } from "./filers.js";
import { downloadBlob, viewToCsv } from "./format.js";
import { changesHtml, filingsHtml, holdingsHtml, matchesHtml } from "./render.js";
import { changesView, filingsView, holdingsView, STATUS_LABELS } from "./views.js";
import { xlsxBlob } from "./xlsx.js";
import { initStockDialog } from "./stock.js";
import { getList } from "./lists.js";
import { initListsUI, setActiveList, setBulkBusy, setCurrentFiler } from "./lists-ui.js";
import { collect, downloadCsvAll, downloadXlsxAll, printAll } from "./exportall.js";

const $ = (id) => document.getElementById(id);
const ui = { cik: null, tab: "holdings", listId: null, warm: 0 };

function status(msg, isError = false) {
  $("status").textContent = msg;
  $("status").className = isError ? "error" : "";
}

async function guarded(fn) {
  try { await fn(); } catch (e) { console.error(e); status(`Error: ${e.message}`, true); }
  updateExportButtons();
}

const opts = () => ({ tab: ui.tab, quarters: +$("quarters").value, filter: $("status-filter").value });

// ---------- current view (single source for single-filer exports) ----------
function currentView() {
  const fd = ui.cik && peekFiler(ui.cik);
  if (!fd) return null;
  if (ui.tab === "changes") {
    const q = +$("quarters").value;
    const res = fd.changes.get(q);
    return res?.length ? changesView(res, $("status-filter").value, q) : null;
  }
  if (ui.tab === "holdings") {
    const h = fd.holdings.get(fd.selectedPeriod);
    return h?.positions ? holdingsView(h.positions, h.period, h.prevPositions, h.prevPeriod) : null;
  }
  return fd.filings.length ? filingsView(fd.filings) : null;
}

function updateExportButtons() {
  const v = currentView();
  for (const id of ["dl-csv", "dl-xlsx", "print"]) $(id).disabled = !(v && v.rows.length);
}

const fileBase = (v) => `sec13f_${ui.cik}_${v.slug}`.replace(/[^\w.-]+/g, "_");

function exportCsv() {
  const v = currentView();
  downloadBlob(new Blob([viewToCsv(v)], { type: "text/csv" }), `${fileBase(v)}.csv`);
}
function exportXlsx() {
  const v = currentView();
  downloadBlob(xlsxBlob(v, v.title), `${fileBase(v)}.xlsx`);
}
function fillPrintHead() {
  const v = currentView(), fd = ui.cik && peekFiler(ui.cik);
  $("ph-company").textContent = fd?.company || "";
  $("ph-cik").textContent = ui.cik ? `CIK ${ui.cik}` : "";
  $("ph-view").textContent = v ? `${v.title} · ${v.subtitle} · ${v.rows.length} rows` : "";
  $("ph-meta").textContent = `Source: SEC EDGAR 13F filings · generated ${new Date().toLocaleString()}`
    + (ui.cik ? ` · ${location.origin}/#cik=${ui.cik}` : "");
}
function printView() {
  const prev = document.title;
  document.title = fileBase(currentView());
  window.print(); // fillPrintHead runs via the beforeprint listener
  document.title = prev;
}

// ---------- search ----------
async function doSearch(q) {
  $("matches").hidden = true;
  if (/^\d{1,10}$/.test(q)) return showFiler(q);
  status(`Searching EDGAR for 13F filers starting with "${q}"…`);
  const filers = await searchFilers(q);
  if (!filers.length) {
    status(`No 13F filer on EDGAR whose name starts with "${q}". Try the manager (adviser) name rather than a fund name.`);
    return;
  }
  if (filers.length === 1) return showFiler(filers[0].cik);
  status("");
  $("matches").innerHTML = matchesHtml(filers);
  $("matches").hidden = false;
  $("matches").querySelectorAll("button[data-i]").forEach((b) =>
    b.addEventListener("click", () => guarded(() => showFiler(filers[+b.dataset.i].cik))));
}

// ---------- filer ----------
function setHash() {
  const parts = [];
  if (ui.listId) parts.push(`list=${encodeURIComponent(ui.listId)}`);
  if (ui.cik) parts.push(`cik=${ui.cik}`);
  history.replaceState(null, "", parts.length ? `#${parts.join("&")}` : location.pathname);
}

async function showFiler(cik) {
  ui.cik = String(parseInt(cik, 10));
  setHash();
  $("matches").hidden = true;
  $("filer").hidden = false;
  const known = peekFiler(ui.cik);
  const listName = ui.listId && getList(ui.listId)?.filers.find((f) => f.cik === ui.cik)?.name;
  setCurrentFiler({ cik: ui.cik, name: known?.company || listName || `CIK ${ui.cik}` });
  if (!known) {
    $("filer-name").textContent = listName || "Loading…";
    $("filer-meta").textContent = `CIK ${ui.cik}`;
    for (const id of ["holdings-out", "changes-out", "filings-out"]) $(id).innerHTML = "";
    status("Loading filings…");
  }
  updateExportButtons();
  const fd = await getFiler(ui.cik);
  if (ui.cik !== fd.cik) return; // user moved on
  status("");
  setCurrentFiler({ cik: fd.cik, name: fd.company });
  $("filer-name").textContent = fd.company;
  $("filer-meta").textContent = `CIK ${fd.cik} · ${fd.filings.length} 13F filings · ${fd.reports} with holdings`;
  $("filings-out").innerHTML = filingsHtml(fd.filings);
  $("period").innerHTML = fd.periods.map((p) => `<option>${p}</option>`).join("");
  $("period").value = fd.selectedPeriod;
  if (!fd.filings.length) status(`CIK ${fd.cik} has no 13F filings.`);
  await renderTab();
}

async function renderTab() {
  const fd = ui.cik && peekFiler(ui.cik);
  updateExportButtons();
  if (!fd) return;
  const still = (tab) => ui.cik === fd.cik && ui.tab === tab;

  if (ui.tab === "filings") return;
  if (!fd.reports) {
    const msg = "<p>Only 13F-NT notices: this manager's holdings are reported by another manager.</p>";
    $(`${ui.tab}-out`).innerHTML = msg;
    return;
  }
  if (ui.tab === "holdings") {
    const period = fd.selectedPeriod;
    if (!fd.holdings.has(period)) {
      $("holdings-out").classList.add("loading");
      status(`Loading holdings for ${period}…`);
    }
    const h = await getHoldings(fd, period);
    if (!still("holdings") || fd.selectedPeriod !== period) return;
    $("holdings-out").classList.remove("loading");
    $("holdings-out").innerHTML = h.positions
      ? holdingsHtml(holdingsView(h.positions, period, h.prevPositions, h.prevPeriod))
      : "<p>This filing predates XML info tables (pre-2013). Open it from All filings.</p>";
    status("");
  } else {
    const q = +$("quarters").value;
    if (!fd.changes.has(q)) {
      $("changes-out").classList.add("loading");
      status(`Fetching ${q + 1} quarters…`);
    }
    const res = await getChanges(fd, q, (done, total) =>
      still("changes") && status(`Fetched ${done}/${total} quarters…`));
    if (!still("changes") || +$("quarters").value !== q) return;
    $("changes-out").classList.remove("loading");
    $("changes-out").innerHTML = changesHtml(res, $("status-filter").value);
    status("");
  }
  updateExportButtons();
}

function showTab(name) {
  ui.tab = name;
  document.querySelectorAll(".tabs button").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["changes", "holdings", "filings"]) $(`tab-${t}`).hidden = t !== name;
  guarded(renderTab);
  warmList();
}

// ---------- lists / multiview ----------
/** Preload the current tab's data for every filer in the open list. */
async function warmList() {
  const token = ++ui.warm;
  const list = ui.listId && getList(ui.listId);
  if (!list) return;
  for (const f of list.filers) {
    if (token !== ui.warm) return;
    try {
      const fd = await getFiler(f.cik);
      if (!fd.reports || ui.tab === "filings") continue;
      if (ui.tab === "holdings") await getHoldings(fd, fd.selectedPeriod);
      else await getChanges(fd, +$("quarters").value);
    } catch { /* shown when the filer is opened */ }
  }
}

function openList(id) {
  const list = getList(id);
  if (!list) return;
  ui.listId = id;
  setActiveList(id);
  $("filer").hidden = false;
  $("matches").hidden = true;
  const target = list.filers.find((f) => f.cik === ui.cik) || list.filers[0];
  if (target) guarded(() => showFiler(target.cik));
  else { setHash(); status(""); }
  warmList();
}

function closeList() {
  ui.listId = null;
  ui.warm++;
  setActiveList(null);
  setHash();
  if (!ui.cik) $("filer").hidden = true;
}

async function exportAll(kind) {
  const list = ui.listId && getList(ui.listId);
  if (!list?.filers.length) return;
  const o = opts();
  setBulkBusy(true);
  try {
    const items = await collect(list, o, (i, n, name) =>
      status(i < n ? `Preparing ${i + 1}/${n}: ${name}…` : ""));
    const describe = o.tab === "changes"
      ? `Quarterly position changes · ${o.quarters}Q · Show: ${STATUS_LABELS[o.filter]}`
      : o.tab === "holdings" ? "Holdings" : "13F filings";
    const ok = kind === "csv" ? downloadCsvAll(list, o, items)
      : kind === "xlsx" ? downloadXlsxAll(list, o, items)
        : (printAll(list, o, items, describe), true);
    await guarded(renderTab); // current filer's data may have just loaded
    const skipped = items.filter((it) => !it.view);
    if (!ok) status("Nothing to export for this view.", true);
    else status(skipped.length
      ? `Exported ${items.length - skipped.length} of ${items.length} filers (no data: ${skipped.map((s) => s.fd.company).join(", ")}).`
      : `Exported ${items.length} filers.`);
  } finally {
    setBulkBusy(false);
  }
}

// ---------- wiring ----------
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  guarded(() => doSearch($("q").value.trim()));
});
document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => showTab(b.dataset.tab)));
$("quarters").addEventListener("change", () => { guarded(renderTab); warmList(); });
$("status-filter").addEventListener("change", () => guarded(renderTab));
$("period").addEventListener("change", () => {
  const fd = peekFiler(ui.cik);
  if (fd) fd.selectedPeriod = $("period").value;
  guarded(renderTab);
});
$("dl-csv").addEventListener("click", exportCsv);
$("dl-xlsx").addEventListener("click", exportXlsx);
$("print").addEventListener("click", printView);
window.addEventListener("beforeprint", fillPrintHead); // also covers Ctrl/Cmd+P

initStockDialog();
initListsUI({
  openList, closeList, exportAll,
  selectFiler: (cik) => guarded(() => showFiler(cik)),
  listsChanged: () => { if (ui.listId) warmList(); },
});

const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get("list") && getList(hash.get("list"))) {
  ui.cik = hash.get("cik") || null;
  openList(hash.get("list"));
} else if (hash.get("cik")) {
  $("q").value = hash.get("cik");
  guarded(() => showFiler(hash.get("cik")));
}
