"""sec13f: check whether a manager files 13Fs and download the holdings.

Examples:
  python -m sec13f "vorpal"                 # search by name, fetch latest
  python -m sec13f "vor capital"            # reports "no 13F filer"
  python -m sec13f --cik 1802614 --all      # every 13F-HR for a CIK
  python -m sec13f "berkshire hathaway" --list
  python -m sec13f --cik 1067983 --changes 4  # last 4 quarters of changes
"""
import argparse
import os
import sys

from . import filings as fl
from . import changes as ch
from . import infotable, search


def _pick_filer(name: str, choose: int | None):
    filers = search.find_13f_filers(name)
    if not filers:
        print(f'No 13F filer on EDGAR whose name starts with "{name}".')
        print("Tip: search the manager (adviser) name, not the fund name.")
        return None
    if len(filers) == 1:
        return filers[0]
    if choose is not None and 1 <= choose <= len(filers):
        return filers[choose - 1]
    print(f'{len(filers)} 13F filers match "{name}":')
    for i, f in enumerate(filers, 1):
        print(f"  {i:3}. {f.name}  (CIK {f.cik}, {f.state or '-'})")
    print("Re-run with --pick N, or --cik CIK.")
    return None


def _download(filing: fl.Filing, outdir: str) -> None:
    rows = infotable.fetch_holdings(filing)
    if rows is None:
        print(f"  {filing.filed} {filing.form}: no XML info table "
              f"(pre-2013 text filing) -> {filing.folder}")
        return
    os.makedirs(outdir, exist_ok=True)
    fname = f"{filing.cik}_{filing.period or filing.filed}_{filing.form.replace('/', '-')}_{filing.accession}.csv"
    path = os.path.join(outdir, fname)
    infotable.write_csv(rows, path)
    print(f"  {filing.filed} {filing.form} period {filing.period}: "
          f"{len(rows)} holdings -> {path}")


def _changes(all_filings, quarters: int, outdir: str) -> int:
    results = ch.quarterly_changes(all_filings, quarters)
    if not results:
        print("Need at least two quarters with XML holdings to compare.")
        return 1
    os.makedirs(outdir, exist_ok=True)
    cik = all_filings[0].cik
    combined = []
    for rows in results:
        print(ch.summarize(rows))
        combined.extend(rows)
    path = os.path.join(outdir, f"{cik}_changes_{results[-1][0]['prev_period']}"
                                f"_to_{results[0][0]['period']}.csv")
    ch.write_csv(combined, path)
    print(f"All changes ({len(combined)} rows) -> {path}")
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="sec13f", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("name", nargs="?", help="manager name (prefix match)")
    p.add_argument("--cik", help="skip search, use this CIK")
    p.add_argument("--pick", type=int, help="choose Nth match when several")
    p.add_argument("--list", action="store_true", help="list filings only")
    p.add_argument("--all", action="store_true", help="download every 13F-HR")
    p.add_argument("--changes", type=int, metavar="N",
                   help="quarter-over-quarter position changes for last N quarters")
    p.add_argument("--out", default="out", help="output directory (default: out)")
    a = p.parse_args(argv)

    if not a.name and not a.cik:
        p.error("give a name or --cik")

    if a.cik:
        cik = str(int(a.cik))
    else:
        filer = _pick_filer(a.name, a.pick)
        if filer is None:
            return 1
        cik = filer.cik

    all_filings = fl.list_13f_filings(cik)
    if not all_filings:
        print(f"CIK {cik} has no 13F filings.")
        return 1

    company = all_filings[0].company
    reports = [f for f in all_filings if f.form.startswith("13F-HR")]
    print(f"{company} (CIK {cik}): {len(all_filings)} 13F filings, "
          f"{len(reports)} with holdings (13F-HR).")

    if a.list:
        for f in all_filings:
            print(f"  {f.filed}  {f.form:9} period {f.period}  {f.folder}")
        return 0

    if not reports:
        print("Only 13F-NT notices (holdings reported by another manager).")
        return 0

    if a.changes:
        return _changes(all_filings, a.changes, a.out)

    for f in (reports if a.all else reports[:1]):
        _download(f, a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
