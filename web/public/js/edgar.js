// EDGAR access through the Worker's /api proxy, parsed in the browser.

const FORMS_13F = new Set(["13F-HR", "13F-HR/A", "13F-NT", "13F-NT/A"]);
export const FIELDS = ["nameOfIssuer", "titleOfClass", "cusip", "figi", "value",
  "sshPrnamt", "sshPrnamtType", "putCall", "investmentDiscretion",
  "otherManager", "votingSole", "votingShared", "votingNone"];

async function getText(path) {
  const r = await fetch(path);
  if (!r.ok) {
    let msg = `${r.status}`;
    try { msg = (await r.json()).error || msg; } catch { /* not json */ }
    throw new Error(`${path}: ${msg}`);
  }
  return r.text();
}

const getJson = async (path) => JSON.parse(await getText(path));
const xml = (text) => new DOMParser().parseFromString(text, "application/xml");
const byTag = (el, tag) => Array.from(el.getElementsByTagNameNS("*", tag));
const tagText = (el, tag) => (byTag(el, tag)[0]?.textContent || "").trim();
const stripZeros = (cik) => String(parseInt(cik, 10));

export function folderPath(f) {
  return `/api/archives/${f.cik}/${f.accession.replace(/-/g, "")}`;
}

export function secFolderUrl(f) {
  return `https://www.sec.gov/Archives/edgar/data/${f.cik}/${f.accession.replace(/-/g, "")}/`;
}

/** Companies whose name starts with `name` and that have filed a 13F-HR. */
export async function searchFilers(name) {
  const doc = xml(await getText(`/api/search?q=${encodeURIComponent(name)}`));
  const feed = doc.documentElement;
  // Single match: EDGAR returns that company's filing feed directly.
  const info = Array.from(feed.children).find((c) => c.localName === "company-info");
  if (info) {
    return [{ cik: stripZeros(tagText(info, "cik")),
      name: tagText(info, "conformed-name"), state: tagText(info, "state-location") }];
  }
  return byTag(feed, "entry").map((e) => {
    const ci = byTag(e, "company-info")[0];
    return ci && { cik: stripZeros(tagText(ci, "cik")),
      name: tagText(ci, "name"), state: tagText(ci, "state") };
  }).filter(Boolean);
}

/** All 13F filings for a CIK, newest first. */
export async function list13fFilings(cik) {
  cik = stripZeros(cik);
  const data = await getJson(`/api/submissions/CIK${cik.padStart(10, "0")}.json`);
  const blocks = [data.filings.recent];
  for (const extra of data.filings.files || []) {
    blocks.push(await getJson(`/api/submissions/${extra.name}`));
  }
  const out = [];
  for (const b of blocks) {
    for (let i = 0; i < (b.form || []).length; i++) {
      if (!FORMS_13F.has(b.form[i])) continue;
      out.push({ cik, company: data.name, form: b.form[i],
        accession: b.accessionNumber[i], filed: b.filingDate[i],
        period: b.reportDate[i] });
    }
  }
  out.sort((a, b) => b.filed.localeCompare(a.filed));
  return { company: data.name, filings: out };
}

/** Info-table XML filename inside a filing, or null (pre-2013 text filings). */
async function findInfotable(f) {
  const idx = await getJson(`${folderPath(f)}/index.json`);
  const xmls = idx.directory.item.map((i) => i.name)
    .filter((n) => n.toLowerCase().endsWith(".xml") && n.toLowerCase() !== "primary_doc.xml");
  if (!xmls.length) return null;
  return xmls.find((n) => /info|table|13f/i.test(n)) || xmls[0];
}

export function parseInfotable(text) {
  return byTag(xml(text).documentElement, "infoTable").map((it) => {
    const row = {};
    for (const el of it.getElementsByTagName("*")) {
      const n = el.localName;
      const t = el.children.length ? "" : el.textContent.trim();
      if (!t) continue;
      if (n === "Sole" || n === "Shared" || n === "None") row["voting" + n] = t;
      else if (FIELDS.includes(n)) row[n] = t;
    }
    return row;
  });
}

/** Holdings rows for one filing, or null if it has no XML table. */
export async function fetchHoldings(f) {
  const name = await findInfotable(f);
  if (!name) return null;
  return parseInfotable(await getText(`${folderPath(f)}/${name}`));
}

/** 'RESTATEMENT' | 'NEW HOLDINGS' | '' for an amendment. */
export async function amendmentType(f) {
  try {
    const doc = xml(await getText(`${folderPath(f)}/primary_doc.xml`));
    return tagText(doc.documentElement, "amendmentType").toUpperCase();
  } catch {
    return "RESTATEMENT";
  }
}
