"""Find 13F filers on EDGAR by name."""
import urllib.parse
import xml.etree.ElementTree as ET
from dataclasses import dataclass

from . import http

_NS = {"a": "http://www.w3.org/2005/Atom"}
_BROWSE = "https://www.sec.gov/cgi-bin/browse-edgar"


@dataclass
class Filer:
    cik: str
    name: str
    state: str = ""


def _text(el, path):
    found = el.find(path, _NS)
    return (found.text or "").strip() if found is not None else ""


def find_13f_filers(name: str, limit: int = 100) -> list[Filer]:
    """Companies whose name starts with `name` AND that have filed a 13F-HR.

    EDGAR's company browse with type=13F-HR only returns companies that
    have that form type. If exactly one matches, EDGAR returns that
    company's filing feed instead of a list; both shapes are handled.
    """
    params = {"action": "getcompany", "company": name, "type": "13F-HR",
              "owner": "include", "count": str(limit), "output": "atom"}
    raw = http.get(f"{_BROWSE}?{urllib.parse.urlencode(params)}")
    root = ET.fromstring(raw)

    # Single-company shape: <feed><company-info>...</company-info><entry>filings
    info = root.find("a:company-info", _NS)
    if info is not None:
        return [Filer(cik=_text(info, "a:cik").lstrip("0"),
                      name=_text(info, "a:conformed-name"),
                      state=_text(info, "a:state-location"))]

    filers = []
    for entry in root.findall("a:entry", _NS):
        ci = entry.find("a:content/a:company-info", _NS)
        if ci is None:
            continue
        filers.append(Filer(cik=_text(ci, "a:cik").lstrip("0"),
                            name=_text(ci, "a:name"),
                            state=_text(ci, "a:state")))
    return filers
