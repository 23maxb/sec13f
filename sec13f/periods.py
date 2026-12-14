"""Build one clean holdings snapshot per reporting period.

Handles 13F-HR/A amendments (RESTATEMENT replaces, NEW HOLDINGS appends)
and normalizes `value` to dollars (filings before 2023-01-03 reported
thousands of dollars).
"""
import xml.etree.ElementTree as ET
from collections import defaultdict

from . import http, infotable
from .filings import Filing

DOLLARS_SINCE = "2023-01-03"


def amendment_type(filing: Filing) -> str:
    """'RESTATEMENT', 'NEW HOLDINGS', or '' (from primary_doc.xml)."""
    try:
        root = ET.fromstring(http.get(f"{filing.folder}/primary_doc.xml"))
    except Exception:
        return "RESTATEMENT"  # safest guess for odd/old filings
    for el in root.iter():
        if el.tag.rsplit("}", 1)[-1] == "amendmentType":
            return (el.text or "").strip().upper()
    return ""


def _scaled(rows: list[dict], filed: str) -> list[dict]:
    mult = 1 if filed >= DOLLARS_SINCE else 1000
    out = []
    for r in rows:
        r = dict(r)
        try:
            r["value"] = float(r.get("value", 0) or 0) * mult
        except ValueError:
            r["value"] = 0.0
        out.append(r)
    return out


def snapshot(period_filings: list[Filing]) -> list[dict] | None:
    """Holdings for one period, applying amendments in filing order."""
    rows: list[dict] | None = None
    for f in sorted(period_filings, key=lambda x: (x.filed, x.accession)):
        fetched = infotable.fetch_holdings(f)
        if fetched is None:
            continue
        fetched = _scaled(fetched, f.filed)
        if f.form == "13F-HR" or rows is None:
            rows = fetched
        elif amendment_type(f) == "NEW HOLDINGS":
            rows = rows + fetched
        else:  # RESTATEMENT (or unspecified) replaces the report
            rows = fetched
    return rows


def group_by_period(filings: list[Filing]) -> dict[str, list[Filing]]:
    by = defaultdict(list)
    for f in filings:
        if f.form.startswith("13F-HR") and f.period:
            by[f.period].append(f)
    return dict(by)


def aggregate(rows: list[dict]) -> dict[tuple, dict]:
    """Sum rows into one position per (cusip, put/call)."""
    pos: dict[tuple, dict] = {}
    for r in rows:
        key = (r.get("cusip", "").upper(), r.get("putCall", "").upper())
        p = pos.setdefault(key, {"name": r.get("nameOfIssuer", ""),
                                 "class": r.get("titleOfClass", ""),
                                 "type": r.get("sshPrnamtType", ""),
                                 "shares": 0.0, "value": 0.0})
        try:
            p["shares"] += float(r.get("sshPrnamt", 0) or 0)
        except ValueError:
            pass
        p["value"] += r["value"]
    return pos
