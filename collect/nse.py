"""Small web client for the NSE and BSE files. Standard library only, so nothing needs updating."""
import gzip
import http.cookiejar
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

HOME = "https://www.nseindia.com/companies-listing/corporate-filings-financial-results"
API = "https://www.nseindia.com/api/"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip",
}
MIN_GAP = 0.25  # seconds between two requests, across all threads

_opener = urllib.request.build_opener(
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
_lock = threading.Lock()
_state = {"last": 0.0, "cookies": False}


class NotFound(Exception):
    """The file does not exist (for a daily file: the exchange was closed)."""


def _wait():
    with _lock:
        pause = _state["last"] + MIN_GAP - time.monotonic()
        if pause > 0:
            time.sleep(pause)
        _state["last"] = time.monotonic()


def get(url, timeout=30, tries=3, referer=HOME):
    """Return the body as bytes. Tries again after a short wait; raises after the last try."""
    for attempt in range(tries):
        _wait()
        try:
            req = urllib.request.Request(url, headers={**HEADERS, "Referer": referer})
            with _opener.open(req, timeout=timeout) as r:
                body = r.read()
                return gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise NotFound(url) from None
            error = e
        except Exception as e:  # also a download cut short (IncompleteRead) or damaged (zlib.error)
            error = e
        if attempt + 1 < tries:
            time.sleep(4 * (attempt + 1))
    raise error


def api(path, timeout=60, **params):
    """Read one NSE list as Python objects. NSE needs its page opened once first (cookies)."""
    if not _state["cookies"]:
        try:
            get(HOME)
            _state["cookies"] = True
        except Exception:  # the page may move one day; the lists may still answer
            pass
    data = json.loads(get(API + path + "?" + urllib.parse.urlencode(params), timeout=timeout))
    return data["data"] if isinstance(data, dict) else data
