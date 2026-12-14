// Lists UI: "My lists" panel, the Save popover on the filer header, and the
// list bar (one tab per filer + "download for all in list" buttons).
import {
  createList, deleteList, getList, getLists, hasFiler, onListsChange,
  removeFiler, renameList, toggleFiler,
} from "./lists.js";

const $ = (id) => document.getElementById(id);
let h = {};             // handlers from main.js
let current = null;     // { cik, name } of the filer on screen
let activeListId = null;

function li(cls) { const e = document.createElement("li"); if (cls) e.className = cls; return e; }
function btn(text, cls, title) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  if (cls) b.className = cls;
  if (title) { b.title = title; b.setAttribute("aria-label", title); }
  return b;
}

// ---------- My lists panel ----------
function renderPanel() {
  const ul = $("lists-ul");
  ul.replaceChildren();
  const lists = getLists();
  $("lists-empty").hidden = lists.length > 0;
  for (const l of lists) {
    const row = li(l.id === activeListId ? "active" : "");
    const open = btn("", "list-open", `Open list ${l.name}`);
    const nm = document.createElement("span"); nm.textContent = l.name;
    const ct = document.createElement("span"); ct.className = "muted"; ct.textContent = ` ${l.filers.length}`;
    open.append(nm, ct);
    open.addEventListener("click", () => h.openList(l.id));
    const ren = btn("✎", "icon-btn", `Rename ${l.name}`);
    ren.addEventListener("click", () => {
      const n = prompt("Rename list", l.name);
      if (n != null) renameList(l.id, n);
    });
    const del = btn("✕", "icon-btn", `Delete ${l.name}`);
    del.addEventListener("click", () => {
      if (confirm(`Delete list “${l.name}”? This only removes the list, not any data.`)) {
        deleteList(l.id);
        if (activeListId === l.id) h.closeList();
      }
    });
    row.append(open, ren, del);
    ul.appendChild(row);
  }
}

// ---------- Save button + popover ----------
function renderSave() {
  if (!current) return;
  const n = getLists().filter((l) => hasFiler(l, current.cik)).length;
  $("save-btn").textContent = n ? `★ Saved${n > 1 ? ` (${n})` : ""}` : "☆ Save";
  $("save-btn").classList.toggle("saved", n > 0);
  if (!$("save-pop").hidden) renderPop();
}

function renderPop() {
  const pop = $("save-pop");
  const ul = pop.querySelector("ul");
  ul.replaceChildren();
  for (const l of getLists()) {
    const row = li();
    const label = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = hasFiler(l, current.cik);
    cb.addEventListener("change", () => toggleFiler(l.id, current));
    const t = document.createElement("span"); t.textContent = l.name;
    label.append(cb, t);
    row.appendChild(label);
    ul.appendChild(row);
  }
  pop.querySelector(".pop-empty").hidden = getLists().length > 0;
}

function togglePop(show = $("save-pop").hidden) {
  $("save-pop").hidden = !show;
  $("save-btn").setAttribute("aria-expanded", String(show));
  if (show) { renderPop(); $("new-list-name").focus(); }
}

// ---------- list bar (multiview) ----------
function renderBar() {
  const list = activeListId && getList(activeListId);
  $("listbar").hidden = !list;
  if (!list) return;
  $("lb-name").textContent = list.name;
  const nav = $("lb-tabs");
  nav.replaceChildren();
  for (const f of list.filers) {
    const wrap = document.createElement("span");
    wrap.className = "ftab" + (current && f.cik === current.cik ? " active" : "");
    const open = btn(f.name, "ftab-open", `Show ${f.name}`);
    open.addEventListener("click", () => h.selectFiler(f.cik));
    const rm = btn("×", "ftab-rm", `Remove ${f.name} from ${list.name}`);
    rm.addEventListener("click", () => removeFiler(list.id, f.cik));
    wrap.append(open, rm);
    nav.appendChild(wrap);
  }
  $("lb-empty").hidden = list.filers.length > 0;
  for (const id of ["all-csv", "all-xlsx", "all-print"]) $(id).disabled = !list.filers.length;
}

// ---------- public API ----------
export function setCurrentFiler(filer) {
  current = filer;
  $("save-pop").hidden = true;
  renderSave();
  renderBar();
}

export function setActiveList(id) {
  activeListId = id;
  renderPanel();
  renderBar();
}

export function setBulkBusy(busy) {
  for (const id of ["all-csv", "all-xlsx", "all-print"]) $(id).disabled = busy;
}

/** handlers: openList(id), closeList(), selectFiler(cik), exportAll(kind), listsChanged() */
export function initListsUI(handlers) {
  h = handlers;
  $("save-btn").addEventListener("click", (e) => { e.stopPropagation(); togglePop(); });
  $("save-pop").addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => { if (!$("save-pop").hidden) togglePop(false); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("save-pop").hidden) { togglePop(false); $("save-btn").focus(); }
  });
  $("new-list-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("new-list-name").value.trim();
    if (!name || !current) return;
    createList(name, { cik: current.cik, name: current.name });
    $("new-list-name").value = "";
  });
  $("new-list").addEventListener("click", () => {
    const n = prompt("New list name");
    if (n && n.trim()) createList(n);
  });
  $("lb-close").addEventListener("click", () => h.closeList());
  $("all-csv").addEventListener("click", () => h.exportAll("csv"));
  $("all-xlsx").addEventListener("click", () => h.exportAll("xlsx"));
  $("all-print").addEventListener("click", () => h.exportAll("print"));
  onListsChange(() => {
    if (activeListId && !getList(activeListId)) activeListId = null;
    renderPanel(); renderSave(); renderBar();
    h.listsChanged?.();
  });
  renderPanel();
}
