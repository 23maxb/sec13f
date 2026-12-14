// Stock price dialog: CUSIP -> ticker -> Alpha Vantage weekly prices -> chart.
import { fmtPrice, renderPriceChart } from "./chart.js";

const $ = (id) => document.getElementById(id);
const RANGES = { "1Y": 1, "5Y": 5, "10Y": 10, Max: 0 };
const cur = { stock: null, symbol: "", points: [], range: "5Y", req: 0 };

async function getJson(path) {
  const r = await fetch(path);
  let body = {};
  try { body = await r.json(); } catch { /* ignore */ }
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}

function msg(text, isError = false) {
  $("stock-msg").textContent = text;
  $("stock-msg").className = isError ? "error" : "muted";
}

function visiblePoints() {
  const years = RANGES[cur.range];
  if (!years || !cur.points.length) return cur.points;
  const last = Date.parse(`${cur.points[cur.points.length - 1][0]}T00:00:00Z`);
  const from = last - years * 365.25 * 864e5;
  return cur.points.filter((p) => Date.parse(`${p[0]}T00:00:00Z`) >= from);
}

function renderTable(pts) {
  const body = $("stock-table").querySelector("tbody");
  body.replaceChildren();
  for (const [d, adj, close] of [...pts].reverse()) {
    const tr = document.createElement("tr");
    for (const [v, num] of [[d, false], [fmtPrice(adj), true], [fmtPrice(close), true]]) {
      const td = document.createElement("td");
      td.textContent = v;
      if (num) td.className = "num";
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
}

function draw() {
  const pts = visiblePoints();
  document.querySelectorAll("#stock-ranges button").forEach((b) =>
    b.classList.toggle("active", b.dataset.range === cur.range));
  if (!pts.length) { $("stock-chart").replaceChildren(); return; }
  const first = pts[0][1], last = pts[pts.length - 1][1];
  const chg = ((last - first) / first) * 100;
  const s = cur.stock;
  $("stock-summary").textContent = `${fmtPrice(last)} · ${chg >= 0 ? "+" : "−"}${Math.abs(chg).toLocaleString("en-US", { maximumFractionDigits: 1 })}% over ${cur.range === "Max" ? `${pts[0][0].slice(0, 4)}–now` : cur.range}`;
  renderPriceChart($("stock-chart"), pts, {
    refDate: s.period, refLabel: s.period ? `13F period ${s.period}` : "",
    ariaLabel: `${cur.symbol} weekly adjusted close, ${pts[0][0]} to ${pts[pts.length - 1][0]}. Use arrow keys to read values.`,
  });
  renderTable(pts);
}

async function loadSymbol(symbol) {
  const id = ++cur.req;
  cur.symbol = symbol;
  cur.points = [];
  $("stock-symbol").textContent = symbol;
  $("stock-ticker-input").value = symbol;
  $("stock-chart").replaceChildren();
  $("stock-summary").textContent = "";
  msg(`Loading ${symbol} prices…`);
  try {
    const d = await getJson(`/api/prices?symbol=${encodeURIComponent(symbol)}`);
    if (id !== cur.req) return;
    cur.points = d.points;
    msg(d.stale ? "Showing cached prices (daily limit reached; refresh tomorrow)." : "");
    draw();
  } catch (e) {
    if (id === cur.req) msg(e.message, true);
  }
}

export async function openStock(stock) {
  cur.stock = stock;
  const id = ++cur.req;
  $("stock-name").textContent = stock.name;
  $("stock-sub").textContent = [stock.cls, stock.cusip && `CUSIP ${stock.cusip}`,
    stock.putCall && `${stock.putCall.toLowerCase()} options (chart shows the underlying)`]
    .filter(Boolean).join(" · ");
  $("stock-symbol").textContent = "…";
  $("stock-summary").textContent = "";
  $("stock-chart").replaceChildren();
  $("stock-table").querySelector("tbody").replaceChildren();
  $("stock-ticker-input").value = "";
  $("stock-dialog").showModal();
  msg("Finding ticker…");
  try {
    const t = await getJson(`/api/ticker?cusip=${encodeURIComponent(stock.cusip)}&name=${encodeURIComponent(stock.name)}`);
    if (id !== cur.req) return;
    if (!t.symbol) {
      $("stock-symbol").textContent = "?";
      msg("No US ticker found for this CUSIP. Enter one below.", true);
      $("stock-ticker-input").focus();
      return;
    }
    await loadSymbol(t.symbol);
  } catch (e) {
    if (id === cur.req) msg(e.message, true);
  }
}

export function initStockDialog() {
  document.querySelectorAll("#stock-ranges button").forEach((b) =>
    b.addEventListener("click", () => { cur.range = b.dataset.range; draw(); }));
  $("stock-ticker-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("stock-ticker-input").value.trim().toUpperCase().replace(/\//g, "-");
    if (/^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(v)) loadSymbol(v);
    else msg("Enter a ticker like AAPL or BRK-B.", true);
  });
  $("stock-close").addEventListener("click", () => $("stock-dialog").close());
  $("stock-dialog").addEventListener("click", (e) => {
    if (e.target === $("stock-dialog")) $("stock-dialog").close(); // backdrop click
  });
  let resizeT;
  window.addEventListener("resize", () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => $("stock-dialog").open && cur.points.length && draw(), 150);
  });
  // Any element with class "stock" + data attributes opens the dialog.
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button.stock");
    if (!b) return;
    openStock({ name: b.dataset.name, cls: b.dataset.cls, cusip: b.dataset.cusip,
      putCall: b.dataset.pc, period: b.dataset.period });
  });
}
