// Page controller: search -> pick filer -> changes / holdings / filings,
// with CSV / Excel / Print exports of exactly what the active tab shows.
import { list13fFilings, searchFilers } from "./edgar.js";
import { aggregate, groupByPeriod, quarterlyChanges, snapshot } from "./changes.js";
import { downloadBlob, viewToCsv } from "./format.js";
import { changesHtml, filingsHtml, holdingsHtml, matchesHtml } from "./render.js";
import { changesView, filingsView, holdingsView } from "./views.js";
import { xlsxBlob } from "./xlsx.js";
import { initStockDialog } from "./stock.js";

const $ = (id) => document.getElementById(id);

const state = {
  cik: null, company: "", filings: [], tab: "holdings",
  changes: null, changesQuarters: 0, // results + the quarter count they were built for
  changesLoading: false,
  positions: null, positionsPeriod: "", prevPositions: null, prevPeriod: "",
};
const runs = { changes: 0, holdings: 0 }; // ignore results of superseded loads

function status(msg, isError = false) {
  $("status").textContent = msg;
  $("status").className = isError ? "error" : "";
}

async function guarded(fn) {
  try { await fn(); } catch (e) { console.error(e); status(`Error: ${e.message}`, true); }
  updateExportButtons();
}

// ---------- current view (single source for all exports) ----------
function currentView() {
  if (!state.cik) return null;
  if (state.tab === "changes" && state.changes?.length) {
    return changesView(state.changes, $("status-filter").value, state.changesQuarters);
  }
  if (state.tab === "holdings" && state.positions) {
    return holdingsView(state.positions, state.positionsPeriod,
      state.prevPositions, state.prevPeriod);
  }
  if (state.tab === "filings" && state.filings.length) return filingsView(state.filings);
  return null;
}

function updateExportButtons() {
  const v = currentView();
  const has = !!(v && v.rows.length);
  for (const id of ["dl-csv", "dl-xlsx", "print"]) $(id).disabled = !has;
}

const fileBase = (v) => `sec13f_${state.cik}_${v.slug}`.replace(/[^\w.-]+/g, "_");

function exportCsv() {
  const v = currentView();
  downloadBlob(new Blob([viewToCsv(v)], { type: "text/csv" }), `${fileBase(v)}.csv`);
}

function exportXlsx() {
  const v = currentView();
  downloadBlob(xlsxBlob(v, v.title), `${fileBase(v)}.xlsx`);
}

function fillPrintHead() {
  const v = currentView();
  $("ph-company").textContent = state.company;
  $("ph-cik").textContent = state.cik ? `CIK ${state.cik}` : "";
  $("ph-view").textContent = v ? `${v.title} · ${v.subtitle} · ${v.rows.length} rows` : "";
  $("ph-meta").textContent = `Source: SEC EDGAR 13F filings · generated ${new Date().toLocaleString()}`
    + (state.cik ? ` · ${location.origin}/#cik=${state.cik}` : "");
}

function printView() {
  const v = currentView();
  const prev = document.title;
  document.title = fileBase(v); // default PDF filename in most browsers
  window.print(); // fillPrintHead runs via the beforeprint listener
  document.title = prev;
}

// ---------- search ----------
async function doSearch(q) {
  $("matches").hidden = true;
  $("filer").hidden = true;
  if (/^\d{1,10}$/.test(q)) return openFiler(q);
  status(`Searching EDGAR for 13F filers starting with "${q}"…`);
  const filers = await searchFilers(q);
  if (!filers.length) {
    status(`No 13F filer on EDGAR whose name starts with "${q}". Try the manager (adviser) name rather than a fund name.`);
    return;
  }
  if (filers.length === 1) return openFiler(filers[0].cik);
  status("");
  $("matches").innerHTML = matchesHtml(filers);
  $("matches").hidden = false;
  $("matches").querySelectorAll("button[data-i]").forEach((b) =>
    b.addEventListener("click", () => guarded(() => openFiler(filers[+b.dataset.i].cik))));
}

// ---------- filer ----------
async function openFiler(cik) {
  status("Loading filings…");
  const { company, filings } = await list13fFilings(cik);
  if (!filings.length) { status(`CIK ${cik} has no 13F filings.`); return; }
  Object.assign(state, { cik: String(parseInt(cik, 10)), company, filings,
    changes: null, changesLoading: false,
    positions: null, positionsPeriod: "", prevPositions: null, prevPeriod: "" });
  history.replaceState(null, "", `#cik=${state.cik}`);

  const reports = filings.filter((f) => f.form.startsWith("13F-HR"));
  $("matches").hidden = true;
  $("filer").hidden = false;
  $("filer-name").textContent = company;
  $("filer-meta").textContent = `CIK ${state.cik} · ${filings.length} 13F filings · ${reports.length} with holdings`;
  $("filings-out").innerHTML = filingsHtml(filings);
  $("changes-out").innerHTML = "";
  $("holdings-out").innerHTML = "";
  const periods = Object.keys(groupByPeriod(filings)).sort().reverse();
  $("period").innerHTML = periods.map((p) => `<option>${p}</option>`).join("");
  status("");
  if (!reports.length) {
    status("Only 13F-NT notices: this manager's holdings are reported by another manager.");
    showTab("filings");
    return;
  }
  showTab("holdings"); // loads holdings; changes load when their tab opens
}

async function runChanges() {
  const n = +$("quarters").value;
  const id = ++runs.changes;
  state.changes = null;
  state.changesLoading = true;
  updateExportButtons();
  status(`Fetching ${n + 1} quarters…`);
  try {
    const results = await quarterlyChanges(state.filings, n,
      (done, total) => id === runs.changes && status(`Fetched ${done}/${total} quarters…`));
    if (id !== runs.changes) return; // a newer request replaced this one
    state.changes = results;
    state.changesQuarters = n;
    renderChanges();
    status("");
  } finally {
    if (id === runs.changes) state.changesLoading = false;
  }
}

function renderChanges() {
  $("changes-out").innerHTML = state.changes ? changesHtml(state.changes, $("status-filter").value) : "";
  updateExportButtons();
}

async function loadHoldings() {
  const period = $("period").value;
  if (!period) return;
  const id = ++runs.holdings;
  state.positions = null;
  updateExportButtons();
  status(`Loading holdings for ${period}…`);
  const byPeriod = groupByPeriod(state.filings);
  const periods = Object.keys(byPeriod).sort();
  const prevPeriod = periods[periods.indexOf(period) - 1] || "";
  const [rows, prevRows] = await Promise.all([
    snapshot(byPeriod[period]),
    prevPeriod ? snapshot(byPeriod[prevPeriod]) : null,
  ]);
  if (id !== runs.holdings) return;
  state.positions = rows ? aggregate(rows) : null;
  state.positionsPeriod = period;
  state.prevPositions = prevRows ? aggregate(prevRows) : null;
  state.prevPeriod = prevRows ? prevPeriod : "";
  $("holdings-out").innerHTML = rows ? holdingsHtml(holdingsView(state.positions,
    period, state.prevPositions, state.prevPeriod))
    : "<p>This filing predates XML info tables (pre-2013). Open it from All filings.</p>";
  status("");
  updateExportButtons();
}

function showTab(name) {
  state.tab = name;
  document.querySelectorAll(".tabs button").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["changes", "holdings", "filings"]) $(`tab-${t}`).hidden = t !== name;
  if (name === "holdings" && !state.positions) guarded(loadHoldings);
  if (name === "changes" && !state.changes && !state.changesLoading) guarded(runChanges);
  updateExportButtons();
}

// ---------- wiring ----------
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  guarded(() => doSearch($("q").value.trim()));
});
document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => showTab(b.dataset.tab)));
$("quarters").addEventListener("change", () => guarded(runChanges));
$("status-filter").addEventListener("change", renderChanges);
$("period").addEventListener("change", () => guarded(loadHoldings));
$("dl-csv").addEventListener("click", exportCsv);
$("dl-xlsx").addEventListener("click", exportXlsx);
$("print").addEventListener("click", printView);
window.addEventListener("beforeprint", fillPrintHead); // also covers Ctrl/Cmd+P

initStockDialog();

const m = location.hash.match(/cik=(\d+)/);
if (m) { $("q").value = m[1]; guarded(() => openFiler(m[1])); }
