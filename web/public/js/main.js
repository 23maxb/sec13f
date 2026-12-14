// Page controller: search -> pick filer -> changes / holdings / filings.
import { FIELDS, list13fFilings, searchFilers } from "./edgar.js";
import { aggregate, groupByPeriod, quarterlyChanges, snapshot } from "./changes.js";
import { downloadCsv } from "./format.js";
import { changesHtml, filingsHtml, holdingsHtml, matchesHtml } from "./render.js";

const $ = (id) => document.getElementById(id);
const CHANGE_FIELDS = ["period", "prev_period", "status", "name", "class", "cusip",
  "put_call", "shares_prev", "shares", "shares_change", "pct_change",
  "value_prev", "value", "pct_of_portfolio"];

const state = { cik: null, company: "", filings: [], changes: [], holdingsRows: null };

function status(msg, isError = false) {
  $("status").textContent = msg;
  $("status").className = isError ? "error" : "";
}

async function guarded(fn) {
  try { await fn(); } catch (e) { console.error(e); status(`Error: ${e.message}`, true); }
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
  Object.assign(state, { cik: String(parseInt(cik, 10)), company, filings, changes: [], holdingsRows: null });
  history.replaceState(null, "", `#cik=${state.cik}`);

  const reports = filings.filter((f) => f.form.startsWith("13F-HR"));
  $("matches").hidden = true;
  $("filer").hidden = false;
  $("filer-name").textContent = company;
  $("filer-meta").textContent = `CIK ${state.cik} · ${filings.length} 13F filings · ${reports.length} with holdings`;
  $("filings-out").innerHTML = filingsHtml(filings);
  $("changes-out").innerHTML = "";
  $("dl-changes").disabled = true;

  const periods = Object.keys(groupByPeriod(filings)).sort().reverse();
  $("period").innerHTML = periods.map((p) => `<option>${p}</option>`).join("");
  $("holdings-out").innerHTML = "";
  status("");
  if (!reports.length) {
    status("Only 13F-NT notices: this manager's holdings are reported by another manager.");
    return;
  }
  showTab("changes");
  await runChanges();
}

async function runChanges() {
  const n = +$("quarters").value;
  $("dl-changes").disabled = true;
  status(`Fetching ${n + 1} quarters…`);
  state.changes = await quarterlyChanges(state.filings, n,
    (done, total) => status(`Fetched ${done}/${total} quarters…`));
  $("changes-out").innerHTML = changesHtml(state.changes, $("status-filter").value);
  $("dl-changes").disabled = !state.changes.length;
  status("");
}

async function loadHoldings() {
  const period = $("period").value;
  if (!period) return;
  status(`Loading holdings for ${period}…`);
  const rows = await snapshot(groupByPeriod(state.filings)[period]);
  state.holdingsRows = rows;
  $("holdings-out").innerHTML = rows ? holdingsHtml(aggregate(rows))
    : "<p>This filing predates XML info tables (pre-2013). Open it from All filings.</p>";
  $("dl-holdings").disabled = !rows;
  status("");
}

function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["changes", "holdings", "filings"]) $(`tab-${t}`).hidden = t !== name;
  if (name === "holdings" && !state.holdingsRows) guarded(loadHoldings);
}

// ---------- wiring ----------
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  guarded(() => doSearch($("q").value.trim()));
});
document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => showTab(b.dataset.tab)));
$("run-changes").addEventListener("click", () => guarded(runChanges));
$("status-filter").addEventListener("change", () => {
  $("changes-out").innerHTML = changesHtml(state.changes, $("status-filter").value);
});
$("period").addEventListener("change", () => guarded(loadHoldings));
$("dl-changes").addEventListener("click", () =>
  downloadCsv(state.changes.flat(), CHANGE_FIELDS, `${state.cik}_changes.csv`));
$("dl-holdings").addEventListener("click", () =>
  downloadCsv(state.holdingsRows.map((r) => ({ ...r })), FIELDS,
    `${state.cik}_${$("period").value}_holdings.csv`));

const m = location.hash.match(/cik=(\d+)/);
if (m) { $("q").value = m[1]; guarded(() => openFiler(m[1])); }
