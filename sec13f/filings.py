"""List a CIK's 13F filings via the data.sec.gov submissions API."""
from dataclasses import dataclass

from . import http

FORMS_13F = {"13F-HR", "13F-HR/A", "13F-NT", "13F-NT/A"}


@dataclass
class Filing:
    cik: str
    company: str
    form: str
    accession: str
    filed: str
    period: str

    @property
    def folder(self) -> str:
        return (f"https://www.sec.gov/Archives/edgar/data/{self.cik}/"
                f"{self.accession.replace('-', '')}")


def _rows(block: dict):
    keys = ("form", "accessionNumber", "filingDate", "reportDate")
    cols = [block.get(k, []) for k in keys]
    return zip(*cols)


def list_13f_filings(cik: str, include_old: bool = True) -> list[Filing]:
    """All 13F filings for a CIK, newest first."""
    cik = str(int(cik))
    data = http.get_json(f"https://data.sec.gov/submissions/CIK{cik.zfill(10)}.json")
    company = data.get("name", "")
    blocks = [data["filings"]["recent"]]
    if include_old:
        for extra in data["filings"].get("files", []):
            blocks.append(http.get_json(
                f"https://data.sec.gov/submissions/{extra['name']}"))

    out = []
    for block in blocks:
        for form, acc, filed, period in _rows(block):
            if form in FORMS_13F:
                out.append(Filing(cik, company, form, acc, filed, period))
    out.sort(key=lambda f: f.filed, reverse=True)
    return out
