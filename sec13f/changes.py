"""Quarter-over-quarter position changes between 13F snapshots."""
import csv

from . import periods
from .filings import Filing

FIELDS = ["period", "prev_period", "status", "name", "class", "cusip",
          "put_call", "shares_prev", "shares", "shares_change", "pct_change",
          "value_prev", "value", "pct_of_portfolio"]

_ORDER = {"NEW": 0, "ADDED": 1, "REDUCED": 2, "EXITED": 3, "UNCHANGED": 4}


def compare(prev: dict, cur: dict, period: str, prev_period: str) -> list[dict]:
    total = sum(p["value"] for p in cur.values()) or 1.0
    out = []
    for key in set(prev) | set(cur):
        a, b = prev.get(key), cur.get(key)
        s0 = a["shares"] if a else 0.0
        s1 = b["shares"] if b else 0.0
        if a is None:
            status = "NEW"
        elif b is None:
            status = "EXITED"
        elif s1 > s0:
            status = "ADDED"
        elif s1 < s0:
            status = "REDUCED"
        else:
            status = "UNCHANGED"
        ref = b or a
        out.append({
            "period": period, "prev_period": prev_period, "status": status,
            "name": ref["name"], "class": ref["class"],
            "cusip": key[0], "put_call": key[1],
            "shares_prev": int(s0), "shares": int(s1),
            "shares_change": int(s1 - s0),
            "pct_change": round((s1 - s0) / s0 * 100, 2) if s0 else "",
            "value_prev": round(a["value"]) if a else 0,
            "value": round(b["value"]) if b else 0,
            "pct_of_portfolio": round(b["value"] / total * 100, 2) if b else 0,
        })
    out.sort(key=lambda r: (_ORDER[r["status"]], -abs(r["value"] - r["value_prev"])))
    return out


def quarterly_changes(filings: list[Filing], quarters: int) -> list[list[dict]]:
    """Changes for the most recent `quarters` periods (newest first)."""
    by_period = periods.group_by_period(filings)
    ordered = sorted(by_period, reverse=True)[: quarters + 1]
    snaps = {}
    for p in ordered:
        rows = periods.snapshot(by_period[p])
        if rows is not None:
            snaps[p] = periods.aggregate(rows)
    keys = [p for p in ordered if p in snaps]
    return [compare(snaps[keys[i + 1]], snaps[keys[i]], keys[i], keys[i + 1])
            for i in range(len(keys) - 1)]


def write_csv(rows: list[dict], path: str) -> None:
    with open(path, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)


def summarize(rows: list[dict], top: int = 5) -> str:
    if not rows:
        return ""
    counts = {s: sum(r["status"] == s for r in rows) for s in _ORDER}
    lines = [f"{rows[0]['prev_period']} -> {rows[0]['period']}: "
             + ", ".join(f"{v} {k.lower()}" for k, v in counts.items() if v)]
    for status in ("NEW", "ADDED", "REDUCED", "EXITED"):
        picks = [r for r in rows if r["status"] == status][:top]
        for r in picks:
            pc = f" [{r['class'][:10]}]" + (f" {r['put_call']}" if r["put_call"] else "")
            pct = f" ({r['pct_change']:+}%)" if r["pct_change"] != "" else ""
            lines.append(f"    {status:8} {(r['name'][:28] + pc):42} "
                         f"{r['shares_change']:+,} sh{pct}")
    return "\n".join(lines)
