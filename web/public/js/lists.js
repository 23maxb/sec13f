// Saved filer lists, persisted in this browser's localStorage.
// Shape: [{ id, name, filers: [{ cik, name }] }]

const KEY = "sec13f.lists.v1";
const listeners = new Set();

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((l) => l && l.id && Array.isArray(l.filers)) : [];
  } catch {
    return [];
  }
}

function write(lists) {
  localStorage.setItem(KEY, JSON.stringify(lists));
  for (const fn of listeners) fn(lists);
}

// Another tab changed the lists: keep this tab in sync.
window.addEventListener("storage", (e) => {
  if (e.key === KEY) for (const fn of listeners) fn(read());
});

export const onListsChange = (fn) => listeners.add(fn);
export const getLists = () => read();
export const getList = (id) => read().find((l) => l.id === id);

const cleanName = (name) => String(name || "").trim().slice(0, 60);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));

export function createList(name, firstFiler) {
  const lists = read();
  const list = { id: newId(), name: cleanName(name) || `List ${lists.length + 1}`,
    filers: firstFiler ? [firstFiler] : [] };
  write([...lists, list]);
  return list;
}

export function renameList(id, name) {
  const n = cleanName(name);
  if (!n) return;
  write(read().map((l) => (l.id === id ? { ...l, name: n } : l)));
}

export function deleteList(id) {
  write(read().filter((l) => l.id !== id));
}

export function hasFiler(list, cik) {
  return list.filers.some((f) => f.cik === String(cik));
}

/** Add or remove a filer from a list; returns true if now in the list. */
export function toggleFiler(id, filer) {
  let inList = false;
  write(read().map((l) => {
    if (l.id !== id) return l;
    if (hasFiler(l, filer.cik)) return { ...l, filers: l.filers.filter((f) => f.cik !== filer.cik) };
    inList = true;
    return { ...l, filers: [...l.filers, { cik: String(filer.cik), name: filer.name }] };
  }));
  return inList;
}

export function removeFiler(id, cik) {
  write(read().map((l) => (l.id === id
    ? { ...l, filers: l.filers.filter((f) => f.cik !== String(cik)) } : l)));
}

export const listsWithFiler = (cik) => read().filter((l) => hasFiler(l, cik));
