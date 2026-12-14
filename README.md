# sec13f

Live site: https://sec13f.sec13f-web.workers.dev

Check whether an investment manager files SEC 13Fs, view its holdings, and see
quarter-over-quarter position changes. Two front ends, same logic:

- **Website** (`web/`): a Cloudflare Worker serving a static page plus a narrow,
  cached proxy to SEC EDGAR. All parsing and diffing runs in the browser.
- **CLI** (`sec13f/`): Python, standard library only.

## Website

```
cd web
npm install
echo 'SEC_USER_AGENT="Your Name you@example.com"' > .dev.vars   # SEC requires a contact UA
echo 'TWELVEDATA_KEY="your-key"' >> .dev.vars
npx wrangler dev                       # http://localhost:8787
npx wrangler secret put SEC_USER_AGENT # once, for production
npx wrangler secret put TWELVEDATA_KEY  # price charts (twelvedata.com key)
npx wrangler deploy
```

### Auto-deploy

`.github/workflows/deploy.yml` deploys the Worker on every push to `main` that
touches `web/` (or via "Run workflow"). It needs two repo secrets:
`CLOUDFLARE_API_TOKEN` (dashboard → My Profile → API Tokens → "Edit Cloudflare
Workers" template) and `CLOUDFLARE_ACCOUNT_ID`. The Worker secret
`SEC_USER_AGENT` is set once with `wrangler secret put` and survives deploys.

### Price charts

Click any issuer name (Holdings or Quarterly changes) for a weekly,
split/dividend-adjusted price chart (1Y / 5Y / 10Y / Max) with the 13F period
marked, a hover/keyboard crosshair and a data table. Prices come from Twelve
Data (free tier: 800 credits/day, 8/min for the whole site), cached globally in
KV for a day; tickers are cached for 90 days. If the limit is hit, cached data
is served or a message is shown. Users can override the matched ticker.
(Alpha Vantage was tried first but throttles requests from Cloudflare IPs.)

### Saved lists and multiview

Click **☆ Save** next to a filer's name to add it to one or more named lists
(create, rename ✎ and delete ✕ under "My lists"). Lists live in the browser's
localStorage, so they are per-browser and private to the user. Opening a list
shows a tab per filer; data is cached per filer in memory (and preloaded for
the current tab), so switching is instant. "Download this view for all in list"
exports the current tab for every filer: one CSV with Filer/CIK columns, one
Excel workbook with a sheet per filer, or one print/PDF with a page per filer.
Holdings use each filer's selected period (latest by default); Quarterly
changes use the current Quarters and Show settings. `#list=<id>&cik=<cik>`
restores an open list on reload.

### Exports

Every tab has **CSV**, **Excel** (.xlsx, built in the browser: typed numbers,
frozen bold header, autofilter) and **Print / PDF** (print stylesheet,
landscape; choose "Save as PDF"). Exports contain exactly what the tab shows:
the selected quarters and Show filter on Quarterly changes, the selected
period on Holdings.

Tabs: **Holdings** (default) · Quarterly changes · All filings. Holdings
includes "% chg vs prev Q": the change in shares held vs the prior reported
quarter, negatives in parentheses, "New" for positions not held before
(Excel keeps it numeric with a `0.00"%";(0.00"%")` format). Changes tab
defaults: 1 quarter, changes only.

Link to a manager directly with `#cik=1067983`.

Worker routes (GET only, everything else 400/404):

| Route | SEC source | Cache |
|---|---|---|
| `/api/search?q=NAME` | EDGAR company browse, `type=13F-HR` (Atom) | 1 h |
| `/api/submissions/CIK##########.json` | `data.sec.gov/submissions` | 1 h |
| `/api/archives/{cik}/{acc}/{index.json,*.xml}` | filing documents | 30 d |
| `/api/ticker?cusip=&name=` | OpenFIGI CUSIP→ticker, fallback Twelve Data symbol search | KV 90 d |
| `/api/prices?symbol=` | Twelve Data `time_series` 1week, `adjust=all` | KV 1 d (stale served if limit hit) |

The Worker only streams bytes, so it stays within the free plan's CPU limit
even for managers with very large filings.

## CLI

```
python3 -m venv .venv
export SEC_USER_AGENT="Your Name you@example.com"
.venv/bin/python -m sec13f "vorpal"                    # latest 13F-HR -> out/*.csv
.venv/bin/python -m sec13f "vanguard" --pick 3         # several matches: choose one
.venv/bin/python -m sec13f --cik 1067983 --list        # list all 13F filings
.venv/bin/python -m sec13f --cik 1067983 --all         # download every 13F-HR
.venv/bin/python -m sec13f --cik 1067983 --changes 8   # last 8 quarters of changes
```

## How changes are computed

- Positions are keyed by (CUSIP, put/call), summing rows across managers and
  discretion types. Share classes stay separate.
- Status (NEW, ADDED, REDUCED, EXITED, UNCHANGED) is based on **share count**,
  so price moves don't register as trades.
- Amendments: `RESTATEMENT` replaces the period's report, `NEW HOLDINGS` adds to it.
- `value` is normalized to dollars (filings before 2023-01-03 reported $1000s).
- Pre-2013 filings are plain text and are skipped.

## Caveats

13Fs cover long positions in US-listed "13(f) securities" at quarter end, filed
up to 45 days later. They exclude shorts, swaps/CFDs, non-US listings and
private holdings, so a large fund can legitimately file nothing. Not investment advice.
