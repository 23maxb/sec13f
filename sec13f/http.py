"""Polite HTTP client for SEC EDGAR (User-Agent + rate limiting)."""
import json
import os
import time
import urllib.error
import urllib.request

# SEC asks automated clients to identify themselves ("Name contact@domain").
# Set SEC_USER_AGENT to your own value; the default is a generic placeholder.
USER_AGENT = os.environ.get("SEC_USER_AGENT", "sec13f-tool admin@example.com")

_MIN_INTERVAL = 0.15  # SEC limit is 10 req/s; stay well under it
_last_call = 0.0


def get(url: str, retries: int = 3) -> bytes:
    global _last_call
    for attempt in range(retries):
        wait = _MIN_INTERVAL - (time.monotonic() - _last_call)
        if wait > 0:
            time.sleep(wait)
        _last_call = time.monotonic()
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT,
                                                   "Accept-Encoding": "identity"})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            if attempt == retries - 1:
                raise
            time.sleep(2 ** attempt)
        except urllib.error.URLError:
            if attempt == retries - 1:
                raise
            time.sleep(2 ** attempt)
    raise RuntimeError("unreachable")


def get_json(url: str):
    return json.loads(get(url))
