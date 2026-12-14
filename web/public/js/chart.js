// Single-series price line chart (SVG): 2px line, 10% area wash,
// end dot with surface ring + end label, hairline grid, dashed reference
// line, crosshair + tooltip (pointer and arrow keys).

const NS = "http://www.w3.org/2000/svg";
const M = { top: 22, right: 64, bottom: 28, left: 56 };

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

function niceTicks(min, max, count = 5) {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

export const fmtPrice = (v) => v >= 1000
  ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
  : `$${v.toFixed(2)}`;

const fmtAxis = (v) => (v >= 10000 ? `$${Math.round(v / 1000)}K` : `$${v.toLocaleString("en-US")}`);
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US",
  { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });

/**
 * points: [[isoDate, adjClose, close?], ...] ascending.
 * opts: { refDate, refLabel, ariaLabel }
 */
export function renderPriceChart(container, points, opts = {}) {
  container.replaceChildren();
  if (points.length < 2) {
    container.textContent = "Not enough price history to chart.";
    return;
  }
  const W = Math.max(320, container.clientWidth || 720), H = 320;
  const iw = W - M.left - M.right, ih = H - M.top - M.bottom;
  const t = points.map((p) => Date.parse(`${p[0]}T00:00:00Z`));
  const ys = points.map((p) => p[1]);
  const t0 = t[0], t1 = t[t.length - 1];
  const yt = niceTicks(Math.min(...ys), Math.max(...ys));
  const y0 = yt[0], y1 = yt[yt.length - 1];
  const X = (v) => M.left + ((v - t0) / (t1 - t0 || 1)) * iw;
  const Y = (v) => M.top + ih - ((v - y0) / (y1 - y0 || 1)) * ih;

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "pchart",
    role: "img", tabindex: "0", "aria-label": opts.ariaLabel || "Price chart" }, container);

  // grid + y labels
  const g = el("g", { class: "grid" }, svg);
  for (const v of yt) {
    el("line", { x1: M.left, x2: M.left + iw, y1: Y(v), y2: Y(v) }, g);
    const tx = el("text", { x: M.left - 8, y: Y(v) + 4, "text-anchor": "end", class: "axis" }, svg);
    tx.textContent = fmtAxis(v);
  }
  // x labels: years (or months for short ranges)
  const years = (t1 - t0) / (365.25 * 864e5);
  const every = years > 15 ? 5 : years > 6 ? 2 : 1;
  const startY = new Date(t0).getUTCFullYear() + 1;
  if (years >= 1.5) {
    for (let yr = startY; Date.UTC(yr, 0, 1) <= t1; yr++) {
      if (yr % every) continue;
      const x = X(Date.UTC(yr, 0, 1));
      const tx = el("text", { x, y: H - 8, "text-anchor": "middle", class: "axis" }, svg);
      tx.textContent = String(yr);
    }
  } else {
    const d = new Date(t0);
    for (let m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); +m <= t1;
      m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 2, 1))) {
      const tx = el("text", { x: X(+m), y: H - 8, "text-anchor": "middle", class: "axis" }, svg);
      tx.textContent = m.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
    }
  }

  // area wash + line
  const path = points.map((p, i) => `${i ? "L" : "M"}${X(t[i]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
  el("path", { d: `${path}L${X(t1)},${Y(y0)}L${X(t0)},${Y(y0)}Z`, class: "area" }, svg);

  // reference line (13F period) under the data line
  if (opts.refDate) {
    const rt = Date.parse(`${opts.refDate}T00:00:00Z`);
    if (rt >= t0 && rt <= t1) {
      el("line", { x1: X(rt), x2: X(rt), y1: M.top, y2: M.top + ih, class: "ref" }, svg);
      const lbl = el("text", { x: X(rt), y: M.top - 8, "text-anchor": X(rt) > W - 120 ? "end" : "middle",
        class: "axis ref-label" }, svg);
      lbl.textContent = opts.refLabel || opts.refDate;
    }
  }
  el("path", { d: path, class: "line" }, svg);

  // end dot + end label
  const last = points[points.length - 1];
  el("circle", { cx: X(t1), cy: Y(last[1]), r: 4, class: "dot" }, svg);
  const endLbl = el("text", { x: X(t1) + 9, y: Y(last[1]) + 4, class: "end-label" }, svg);
  endLbl.textContent = fmtPrice(last[1]);

  // crosshair + tooltip
  const hair = el("line", { y1: M.top, y2: M.top + ih, class: "hair", visibility: "hidden" }, svg);
  const hot = el("circle", { r: 4, class: "dot", visibility: "hidden" }, svg);
  const tip = document.createElement("div");
  tip.className = "ptip";
  tip.hidden = true;
  container.appendChild(tip);
  let idx = points.length - 1;

  function show(i) {
    idx = Math.max(0, Math.min(points.length - 1, i));
    const [d, adj, close] = points[idx];
    const x = X(t[idx]), y = Y(adj);
    for (const n of [hair]) { n.setAttribute("x1", x); n.setAttribute("x2", x); n.setAttribute("visibility", "visible"); }
    hot.setAttribute("cx", x); hot.setAttribute("cy", y); hot.setAttribute("visibility", "visible");
    tip.replaceChildren();
    const v = document.createElement("strong"); v.textContent = fmtPrice(adj);
    const dl = document.createElement("div"); dl.className = "muted"; dl.textContent = `Week of ${fmtDate(d)}`;
    tip.append(v, dl);
    if (close != null && Math.abs(close - adj) > 0.005) {
      const c = document.createElement("div"); c.className = "muted";
      c.textContent = `Unadjusted close ${fmtPrice(close)}`;
      tip.append(c);
    }
    tip.hidden = false;
    const scale = svg.getBoundingClientRect().width / W || 1;
    const left = x * scale, tw = tip.offsetWidth;
    tip.style.left = `${left + 12 + tw > container.clientWidth ? left - tw - 12 : left + 12}px`;
    tip.style.top = `${Math.max(0, y * scale - 20)}px`;
  }
  function hide() {
    hair.setAttribute("visibility", "hidden");
    hot.setAttribute("visibility", "hidden");
    tip.hidden = true;
  }
  function nearest(clientX) {
    const r = svg.getBoundingClientRect();
    const tx = t0 + (((clientX - r.left) * (W / r.width)) - M.left) / iw * (t1 - t0);
    let lo = 0, hi = t.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; (t[mid] < tx ? (lo = mid) : (hi = mid)); }
    return tx - t[lo] < t[hi] - tx ? lo : hi;
  }
  svg.addEventListener("pointermove", (e) => show(nearest(e.clientX)));
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("focus", () => show(idx));
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -13, PageUp: 13 }[e.key];
    if (step) { e.preventDefault(); show(idx + step); }
    if (e.key === "Home") { e.preventDefault(); show(0); }
    if (e.key === "End") { e.preventDefault(); show(points.length - 1); }
  });
}
