"""Download and parse a 13F-HR information table (holdings)."""
import csv
import re
import xml.etree.ElementTree as ET

from . import http
from .filings import Filing

FIELDS = ["nameOfIssuer", "titleOfClass", "cusip", "figi", "value",
          "sshPrnamt", "sshPrnamtType", "putCall", "investmentDiscretion",
          "otherManager", "votingSole", "votingShared", "votingNone"]


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def find_infotable_url(filing: Filing) -> str | None:
    """Locate the info-table XML inside a filing folder.

    Post-2013 filings have an XML that is not primary_doc.xml. Older
    filings are plain text and have no structured table (returns None).
    """
    index = http.get_json(f"{filing.folder}/index.json")
    xmls = [i["name"] for i in index["directory"]["item"]
            if i["name"].lower().endswith(".xml")
            and i["name"].lower() != "primary_doc.xml"]
    if not xmls:
        return None
    # Prefer names hinting at the info table, else the largest XML.
    hinted = [n for n in xmls if re.search(r"info|table|13f", n, re.I)]
    return f"{filing.folder}/{(hinted or xmls)[0]}"


def parse_infotable(xml_bytes: bytes) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    rows = []
    for it in root.iter():
        if _local(it.tag) != "infoTable":
            continue
        row = {}
        for el in it.iter():
            name = _local(el.tag)
            text = (el.text or "").strip()
            if name == "sshPrnamt":
                row["sshPrnamt"] = text
            elif name in ("Sole", "Shared", "None"):
                row["voting" + name] = text
            elif name in FIELDS and text:
                row[name] = text
        rows.append(row)
    return rows


def write_csv(rows: list[dict], path: str) -> None:
    with open(path, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def fetch_holdings(filing: Filing) -> list[dict] | None:
    url = find_infotable_url(filing)
    if url is None:
        return None
    return parse_infotable(http.get(url))
