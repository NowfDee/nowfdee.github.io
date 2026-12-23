"""Fill missing company figures from Screener.in when NSE/BSE do not provide them.

Uses only Python's standard library (urllib + html.parser) so there are no extra packages.
Results are cached in ../data/screener.json and only used to fill gaps left by NSE/BSE.

    python screener.py                  scrape NSE/BSE companies with missing figures
    python screener.py SYMBOL [SYM2...] scrape specific NSE symbols or BSE codes
"""
import html.parser
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE_FILE = DATA / "screener.json"
IST = timezone(timedelta(hours=5, minutes=30))

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/124.0.0.0 Safari/537.36"
)


# ── HTTP helpers ────────────────────────────────────────────────────────────

def _get(url, timeout=15):
    req = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.screener.in/",
    })
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def _number(text):
    if text is None:
        return None
    s = str(text).strip().replace(",", "").replace("₹", "").replace("\xa0", "")
    s = re.sub(r"\s+", "", s).rstrip("%").rstrip(".")
    if not s or s in ("-", "—", "NA", "N/A"):
        return None
    try:
        v = float(s)
        return v if abs(v) < 1e12 else None
    except ValueError:
        return None


def _fy_from_header(text):
    """Turn 'Mar 2026', 'Mar 2025', 'Dec 2024' into '2026', '2025', '2024'."""
    m = re.search(r"(20\d{2})\b", str(text))
    return m.group(1) if m else None


# ── Minimal HTML table & ratio parser (stdlib only) ─────────────────────────

class _SectionParser(html.parser.HTMLParser):
    """Extract tables inside <section id="..."> and list items inside #top-ratios."""

    def __init__(self):
        super().__init__()
        self.sections = {}       # section_id -> list of tables (each table = list of rows)
        self.ratios = {}         # label -> value text
        self._sec = None
        self._sec_depth = 0
        self._in_table = False
        self._table = None
        self._row = None
        self._cell = None
        self._in_ratios = False
        self._ratio_depth = 0
        self._ratio_li = False
        self._ratio_span = None
        self._buf = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "section" and a.get("id") in ("profit-loss", "balance-sheet", "shareholding"):
            self._sec = a["id"]
            self._sec_depth = 1
            self.sections.setdefault(self._sec, [])
        elif self._sec:
            if tag == "section":
                self._sec_depth += 1
            elif tag == "table":
                self._in_table = True
                self._table = []
            elif self._in_table and tag == "tr":
                self._row = []
            elif self._in_table and tag in ("th", "td"):
                self._cell = []

        if tag == "ul" and a.get("id") == "top-ratios":
            self._in_ratios = True
            self._ratio_depth = 1
        elif self._in_ratios:
            if tag == "ul":
                self._ratio_depth += 1
            elif tag == "li":
                self._ratio_li = True
                self._buf = []
            elif self._ratio_li and tag == "span":
                cls = a.get("class", "")
                if "name" in cls:
                    self._ratio_span = "name"
                elif "number" in cls:
                    self._ratio_span = "value"
                self._buf = []

    def handle_endtag(self, tag):
        if self._sec:
            if tag == "section":
                self._sec_depth -= 1
                if self._sec_depth == 0:
                    self._sec = None
            elif self._in_table and tag in ("th", "td") and self._cell is not None:
                text = " ".join("".join(self._cell).split())
                if self._row is not None:
                    self._row.append(text)
                self._cell = None
            elif self._in_table and tag == "tr" and self._row is not None:
                if any(self._row):
                    self._table.append(self._row)
                self._row = None
            elif self._in_table and tag == "table":
                if self._table:
                    self.sections[self._sec].append(self._table)
                self._table = None
                self._in_table = False

        if self._in_ratios:
            if tag == "ul":
                self._ratio_depth -= 1
                if self._ratio_depth == 0:
                    self._in_ratios = False
            elif tag == "span" and self._ratio_span:
                text = " ".join("".join(self._buf).split())
                if self._ratio_span == "name":
                    self._last_name = text
                elif self._ratio_span == "value" and getattr(self, "_last_name", None):
                    self.ratios[self._last_name] = text
                    self._last_name = None
                self._ratio_span = None
                self._buf = []
            elif tag == "li":
                self._ratio_li = False
                self._last_name = None

    def handle_data(self, data):
        if self._cell is not None:
            self._cell.append(data)
        if self._ratio_span:
            self._buf.append(data)


def _table_to_dict(table):
    """Convert a Screener table to (headers, {lowercase_row_label: [values]})."""
    if not table or len(table) < 2:
        return [], {}
    headers = table[0][1:]
    rows = {}
    for r in table[1:]:
        if not r:
            continue
        label = re.sub(r"\s*\+$", "", r[0]).strip().lower()
        rows[label] = r[1:]
    return headers, rows


def _pick_row(rows, *candidates):
    for cand in candidates:
        if cand in rows:
            return rows[cand]
    for cand in candidates:
        for label, vals in rows.items():
            if cand in label:
                return vals
    return None


def _series_by_fy(headers, vals):
    out = {}
    if not vals:
        return out
    for h, v in zip(headers, vals):
        if "ttm" in str(h).lower():
            continue
        fy = _fy_from_header(h)
        num = _number(v)
        if fy and num is not None:
            out[fy] = round(num, 2)
    return out


# ── Slug resolution & scraping ──────────────────────────────────────────────

def search_slug(query):
    """Find the best Screener company slug for a symbol, BSE code, or company name."""
    if not query:
        return None
    words = str(query).strip().split()
    for n in range(len(words), 0, -1):
        part = " ".join(words[:n])
        url = "https://www.screener.in/api/company/search/?q=" + urllib.parse.quote(part)
        try:
            items = json.loads(_get(url, timeout=10))
        except Exception:
            continue
        if not isinstance(items, list) or not items:
            continue
        if n < len(words):
            exact = [x for x in items if f"/company/{part.upper()}/" in x.get("url", "")]
            items = exact or items
        m = re.search(r"/company/([^/]+)/", items[0].get("url", ""))
        if m:
            return m.group(1)
    return None


def parse_screener_html(html_text, slug, url):
    """Parse Screener HTML into the same dictionary keys compute.py uses."""
    p = _SectionParser()
    p.feed(html_text)

    out = {
        "slug": slug,
        "source_url": url,
        "scraped_at": datetime.now(IST).isoformat(timespec="minutes"),
        "revenue_history": {},
        "ebitda_history": {},
        "pat_history": {},
        "net_worth_history": {},
        "paid_up_capital_history": {},
    }

    # Top ratios
    for name, val in p.ratios.items():
        low = name.lower()
        num = _number(val)
        if num is None:
            continue
        if "market cap" in low:
            out["market_cap_cr"] = round(num, 2)
        elif "face value" in low:
            out["face_value"] = round(num, 2)

    # Profit & Loss
    pl_tables = p.sections.get("profit-loss", [])
    if pl_tables:
        headers, rows = _table_to_dict(pl_tables[0])
        out["revenue_history"] = _series_by_fy(headers, _pick_row(rows, "sales", "revenue"))
        out["ebitda_history"] = _series_by_fy(headers, _pick_row(rows, "operating profit"))
        out["pat_history"] = _series_by_fy(headers, _pick_row(rows, "net profit"))

    # Balance Sheet
    bs_tables = p.sections.get("balance-sheet", [])
    if bs_tables:
        headers, rows = _table_to_dict(bs_tables[0])
        eq = _series_by_fy(headers, _pick_row(rows, "equity capital", "share capital"))
        res = _series_by_fy(headers, _pick_row(rows, "reserves"))
        out["paid_up_capital_history"] = eq
        for fy in sorted(set(eq) & set(res)):
            out["net_worth_history"][fy] = round(eq[fy] + res[fy], 2)
        if eq:
            latest_fy = max(eq)
            out["paid_up_capital_cr"] = eq[latest_fy]

    # Shareholding pattern (latest non-empty value)
    sh_tables = p.sections.get("shareholding", [])
    if sh_tables:
        headers, rows = _table_to_dict(sh_tables[0])
        prom_row = _pick_row(rows, "promoters")
        if prom_row:
            for v in reversed(prom_row):
                num = _number(v)
                if num is not None:
                    out["promoter_holding_pct"] = round(num, 2)
                    break
        holders_row = _pick_row(rows, "no. of shareholders")
        if holders_row:
            for v in reversed(holders_row):
                num = _number(v)
                if num is not None:
                    out["public_shareholders"] = int(num)
                    break

    return out


def fetch_company(symbol, name="", bse_code=""):
    """Fetch and parse a single company from Screener.in."""
    slug = None
    for q in (symbol, bse_code, name):
        if q:
            slug = search_slug(q)
            if slug:
                break
    if not slug:
        return None

    for url in (
        f"https://www.screener.in/company/{slug}/consolidated/",
        f"https://www.screener.in/company/{slug}/",
    ):
        try:
            html_text = _get(url, timeout=15)
            data = parse_screener_html(html_text, slug, url)
            if data.get("revenue_history") or data.get("net_worth_history") or data.get("market_cap_cr"):
                return data
        except urllib.error.HTTPError as e:
            if e.code == 404:
                continue
            return None
        except Exception:
            continue
    return None


def load_cache():
    if CACHE_FILE.exists():
        try:
            return json.loads(CACHE_FILE.read_text("utf-8"))
        except Exception:
            return {}
    return {}


def save_cache(cache):
    CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
    body = "{\n" + ",\n".join(
        json.dumps(k) + ": " + json.dumps(cache[k], ensure_ascii=False, sort_keys=True)
        for k in sorted(cache)
    ) + "\n}\n"
    tmp = CACHE_FILE.with_suffix(".tmp")
    tmp.write_text(body, "utf-8", newline="\n")
    tmp.replace(CACHE_FILE)


LIMITS = {"revenue_history": (100,), "ebitda_history": (0, 1, 10, 15), "pat_history": (0,), "net_worth_history": (1, 75),
          "paid_up_capital_cr": (10,), "promoter_holding_pct": (20,)}


def _clear(name, value):
    """Screener rounds to whole crores, so a figure right at a limit cannot decide a rule."""
    exact = name == "promoter_holding_pct" or value != round(value)
    return value is not None and all(abs(value - x) > (0 if exact else 0.5) for x in LIMITS.get(name, ()))


def _same_company(d, sc):
    """The search may find another company: accept it by symbol, or when a year of sales agrees with the filing."""
    if sc.get("slug") == d["symbol"]:
        return True
    pairs = [(v, sc["revenue_history"][y]) for y, v in d.get("revenue_history", {}).items() if v and v > 5 and sc.get("revenue_history", {}).get(y)]
    return any(abs(a - b) <= 0.03 * a + 0.5 for a, b in pairs)


def fill_missing(d, sc):
    """NSE company: fill only what the filings do not give, for the last 3 financial years."""
    if not sc or not _same_company(d, sc):
        return False
    used, fy = [], d["fy"]
    doubt = any("do not agree" in w or "rights issue" in w for w in d.get("warnings", []))
    for k, name in (("revenue_history", "sales"), ("ebitda_history", "operating profit"), ("pat_history", "profit"), ("net_worth_history", "net worth")):
        for y in map(str, range(fy - 2, fy + 1)):
            v = (sc.get(k) or {}).get(y)
            # The last year's net worth is left out on purpose when the filing itself is unclear.
            if v is None or y in d[k] or not _clear(k, v) or k == "net_worth_history" and y == str(fy) and y in d.get("filings", {}):
                continue
            d[k][y] = v
            used.append(f"{name} FY {y}")
        d[k] = dict(sorted(d[k].items()))
    if not doubt:
        for k, name in (("promoter_holding_pct", "promoter holding"), ("paid_up_capital_cr", "paid-up capital")):
            if d.get(k) is None and sc.get(k) is not None and _clear(k, sc[k]):
                d[k] = sc[k]
                used.append(name)
    if used:
        d["screener_url"] = sc.get("source_url")
        d.setdefault("warnings", []).append(f"from Screener.in, because NSE has no usable figure: {', '.join(used)}")
    return bool(used)


def bse_figures(code, sc, avg_close):
    """BSE company: the figures the page asks for (site/bse-check.js). BSE itself gives none of them to programs."""
    if not sc or sc.get("slug") != code:
        return None
    f = {k: {y: v for y, v in (sc.get(h) or {}).items() if _clear(h, v)} for k, h in
         (("revenue", "revenue_history"), ("ebitda", "ebitda_history"), ("pat", "pat_history"), ("networth", "net_worth_history"))}
    capital, face, holders = sc.get("paid_up_capital_cr"), sc.get("face_value"), sc.get("public_shareholders")
    if face:
        f["face"] = face
    if capital and face and _clear("paid_up_capital_cr", capital):
        shares, off = round(capital * 1e7 / face), 0.5 / capital if capital == round(capital) else 0.005 / capital
        # Not used when the rounding could move the market cap across a limit.
        if not avg_close or all(abs(shares * avg_close / 1e7 - x) > off * shares * avg_close / 1e7 for x in (25, 100)):
            f["shares"] = shares
    if sc.get("promoter_holding_pct") is not None:
        f["promoter"] = sc["promoter_holding_pct"]
    # Screener counts all shareholders, promoters too, so a number just above a limit is not certain.
    if holders and not any(x <= holders < x + 50 for x in (500, 1000)):
        f["holders"] = holders
    return {**f, "source": "Screener.in", "date": sc["scraped_at"][:10]} if any(f.values()) else None


def main():
    args = sys.argv[1:]
    cache = load_cache()
    if args:
        targets = [(a.upper(), a, "") for a in args]
    else:
        facts_file = ROOT / "build" / "facts.json"
        if not facts_file.exists():
            print("build/facts.json not found. Run collect/compute.py first.")
            return
        facts = json.loads(facts_file.read_text("utf-8"))
        targets = []
        for sym, d in facts.get("nse", {}).items():
            needs = any(len(d.get(k) or {}) < 3 for k in ("revenue_history", "ebitda_history", "net_worth_history"))
            needs = needs or d.get("promoter_holding_pct") is None or d.get("paid_up_capital_cr") is None
            if needs and sym not in cache:
                targets.append((sym, d.get("name", ""), ""))
        for code, d in facts.get("bse", {}).items():  # the others cannot move before their 3 years are complete
            if d.get("listed_years", 0) >= 3 and code not in cache:
                targets.append((code, "", code))
        print(f"Found {len(targets)} SME companies with missing figures not yet cached.")

    saved = 0
    for i, (key, name, bse_code) in enumerate(targets, 1):
        print(f"[{i}/{len(targets)}] Screener lookup: {key} ({name})", flush=True)
        sc = fetch_company(key, name=name, bse_code=bse_code)
        if sc:
            cache[key] = sc
            saved += 1
            save_cache(cache)
            print(f"   -> {sc['slug']} | rev={len(sc['revenue_history'])}y ebitda={len(sc['ebitda_history'])}y "
                  f"nw={len(sc['net_worth_history'])}y prom={sc.get('promoter_holding_pct')}%", flush=True)
        else:
            print("   -> not found", flush=True)
        time.sleep(1.0)  # polite rate limiting
    print(f"Done. Cached {saved} new companies in {CACHE_FILE}")


if __name__ == "__main__":
    main()
