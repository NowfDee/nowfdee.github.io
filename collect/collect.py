"""Collect everything the website needs from NSE and BSE into ../data.

Safe to run at any time and as often as wanted: it only downloads what is missing, and a
source that cannot be read leaves the earlier data as it was.

    python collect.py            normal daily run
    python collect.py --full     read the complete filing lists again (also done by itself every Sunday)
"""
import csv
import io
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import nse
import xbrl

DATA = Path(__file__).resolve().parent.parent / "data"
IST = timezone(timedelta(hours=5, minutes=30))
KEEP_DAYS = 215        # daily files kept: the rules look back 6 months
YEARS_KEPT = 5
SME_SERIES = {"SM", "ST", "SZ"}
BSE_SERIES = {"M", "MT"}

NSE_DAY = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{:%d%m%Y}.csv"
BSE_DAY = "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{:%Y%m%d}_F_0000.CSV"
SME_LIST = "https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv"

problems = []


def log(*a):
    print(datetime.now(IST).strftime("%H:%M:%S"), *a, flush=True)


def load(name, default):
    p = DATA / name
    return json.loads(p.read_text("utf-8")) if p.exists() else default


def save(name, obj):
    """One company per line, so the saved history stays small and readable."""
    p = DATA / name
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(obj, dict):
        body = "{\n" + ",\n".join(json.dumps(k) + ": " + json.dumps(obj[k], ensure_ascii=False, sort_keys=True)
                                  for k in sorted(obj)) + "\n}\n"
    else:
        body = "[\n" + ",\n".join(json.dumps(x, ensure_ascii=False, sort_keys=True) for x in obj) + "\n]\n"
    tmp = p.with_suffix(".tmp")
    tmp.write_text(body, "utf-8", newline="\n")
    tmp.replace(p)


def parse_day(text):
    for f in ("%d-%b-%Y", "%d-%b-%y", "%d-%b-%Y %H:%M:%S"):
        try:
            return datetime.strptime(text.strip().title(), f)
        except (ValueError, AttributeError):
            pass
    return None


# ── Companies ───────────────────────────────────────────────────────────────

def companies():
    rows = list(csv.reader(io.StringIO(nse.get(SME_LIST).decode("utf-8", "replace"))))
    head = [h.strip().upper() for h in rows[0]]
    at = {name: head.index(name) for name in ("SYMBOL", "NAME_OF_COMPANY", "SERIES", "DATE_OF_LISTING",
                                              "ISIN_NUMBER", "FACE_VALUE")}
    out = {}
    for r in rows[1:]:
        if len(r) < 7 or re.search(r"-RE\d*$", r[at["SYMBOL"]].strip()):  # rights tickets are not companies
            continue
        listed = parse_day(r[at["DATE_OF_LISTING"]])
        out[r[at["SYMBOL"]].strip()] = {
            "name": " ".join(r[at["NAME_OF_COMPANY"]].split()),
            "series": r[at["SERIES"]].strip(),
            "listed": listed.date().isoformat() if listed else None,
            "isin": r[at["ISIN_NUMBER"]].strip(),
            "face": float(r[at["FACE_VALUE"]] or 0) or None,
        }
    old = load("companies.json", {})
    if len(out) < 0.8 * len(old):
        raise ValueError(f"company list has only {len(out)} names, earlier {len(old)}")
    save("companies.json", out)
    log("companies:", len(out))


# ── Daily price files ───────────────────────────────────────────────────────

def _nse_rows(text, day):
    rows = csv.reader(io.StringIO(text))
    head = [h.strip() for h in next(rows)]
    at = [head.index(h) for h in ("SYMBOL", "SERIES", "DATE1", "CLOSE_PRICE", "TTL_TRD_QNTY",
                                  "TURNOVER_LACS", "NO_OF_TRADES")]
    out = []
    for r in rows:
        if len(r) < len(head):
            continue
        sym, series, day_text, close, qty, lakh, trades = (r[i].strip() for i in at)
        if parse_day(day_text).date() != day:
            return None  # on a holiday an earlier day can be served again
        if series in SME_SERIES:
            out.append([sym, series, close, qty, lakh, trades])
    return out


def _bse_rows(text, day):
    out = []
    if text.lstrip().startswith("<"):  # on holidays BSE sends a web page; both exchanges close on the same days
        if (DATA / "daily" / "nse" / f"{day}.csv").exists():
            raise ValueError("BSE sent a web page instead of the file")
        return None
    for r in csv.DictReader(io.StringIO(text)):
        if r["TradDt"].strip() != day.isoformat():
            return None
        if r["SctySrs"].strip() in BSE_SERIES:
            out.append([r["FinInstrmId"].strip(), r["SctySrs"].strip(), r["ClsPric"], r["TtlTradgVol"],
                        f"{float(r['TtlTrfVal'] or 0) / 1e5:.2f}", r["TtlNbOfTxsExctd"], r["FinInstrmNm"].strip()])
    return out


def daily(exchange, url, parse, columns, minimum):
    folder = DATA / "daily" / exchange
    folder.mkdir(parents=True, exist_ok=True)
    today = datetime.now(IST).date()
    have = {p.stem for p in folder.glob("*.csv")}
    holidays = set(load(f"daily/{exchange}_closed.json", []))
    days = [today - timedelta(n) for n in range(KEEP_DAYS)]
    todo = [d for d in days if d.weekday() < 5 and d.isoformat() not in have | holidays]

    def one(d):
        try:
            rows = parse(nse.get(url.format(d)).decode("utf-8", "replace"), d)
            return d, ("closed" if rows is None else rows)
        except nse.NotFound:
            return d, "closed"
        except Exception as e:  # one bad day must not stop the others; it is tried again next run
            return d, e

    new = 0
    with ThreadPoolExecutor(4) as pool:
        for d, rows in pool.map(one, todo):
            if rows == "closed":
                # Only call it a holiday once the file is clearly not just late.
                if (today - d).days > 5:
                    holidays.add(d.isoformat())
            elif isinstance(rows, Exception):
                problems.append(f"{exchange} daily file {d}: {rows!r}")
            elif len(rows) < minimum:
                problems.append(f"{exchange} daily file {d}: only {len(rows)} SME shares")
            else:
                with open(folder / f"{d}.csv", "w", encoding="utf-8", newline="") as f:
                    w = csv.writer(f, lineterminator="\n")
                    w.writerow(columns)
                    w.writerows(sorted(rows))
                new += 1
    oldest = (today - timedelta(KEEP_DAYS)).isoformat()
    for p in folder.glob("*.csv"):
        if p.stem < oldest:
            p.unlink()
    save(f"daily/{exchange}_closed.json", sorted(h for h in holidays if h >= oldest))
    log(f"{exchange} daily files: {new} new, {len(list(folder.glob('*.csv')))} kept")


# ── Company actions that change the share price ─────────────────────────────

def action_factor(subject):
    """How many shares one old share becomes: bonus 1:1 -> 2, split Rs 10 to Rs 2 -> 5. None = no change."""
    s, factor = subject.upper(), 1.0
    m = re.search(r"BONUS\D*?(\d+)\s*:\s*(\d+)", s)
    if m and int(m.group(2)):
        factor *= (int(m.group(1)) + int(m.group(2))) / int(m.group(2))
    if "SPLIT" in s or "SUB-DIVISION" in s or "SUB DIVISION" in s or "CONSOLIDATION" in s:
        n = [float(x) for x in re.findall(r"R[SE]\.?\s*(\d+(?:\.\d+)?)", s)]
        if len(n) >= 2 and n[-1]:
            factor *= n[-2] / n[-1]
    return factor if factor != 1 else None


def actions():
    today = datetime.now(IST).date()
    rows = nse.api("corporates-corporateActions", index="sme",
                   from_date=f"{today - timedelta(KEEP_DAYS + 200):%d-%m-%Y}", to_date=f"{today:%d-%m-%Y}")
    out = {}
    for r in rows:
        ex, f = parse_day(r.get("exDate") or ""), action_factor(r.get("subject") or "")
        rights = re.search(r"RIGHTS\D*?(\d+)\s*:\s*(\d+)", (r.get("subject") or "").upper())
        if ex and (f or rights):
            item = {"ex": ex.date().isoformat(), "factor": round(f or 1, 6), "text": r["subject"].strip()}
            if rights and int(rights.group(2)):  # new shares are bought, so the price is not corrected; the count may grow
                item["rights"] = round((int(rights.group(1)) + int(rights.group(2))) / int(rights.group(2)), 6)
            if item not in out.setdefault(r["symbol"], []):
                out[r["symbol"]].append(item)
    save("actions.json", out)
    log("bonus, split and rights events:", sum(map(len, out.values())))


# ── Filings ─────────────────────────────────────────────────────────────────

def _span(full):
    today = datetime.now(IST).date()
    return today, (date(today.year - 3, 4, 1) if full else today - timedelta(45))


def results(full):
    """Yearly results: newest filing for each company, year and type (consolidated or standalone)."""
    today, since = _span(full)
    to = f"{today:%d-%m-%Y}"
    rows = []
    for x in nse.api("integrated-filing-results", timeout=90, index="sme", size=20000,
                     from_date=f"{max(since, date(2025, 1, 1)):%d-%m-%Y}", to_date=to):
        if "Financial" in (x.get("type") or "") and (x.get("xbrl") or "").endswith(".xml"):
            rows.append((x["symbol"], x["qe_Date"], x["consolidated"], x["creation_Date"] or x["broadcast_Date"],
                         x["xbrl"], x.get("ixbrl")))
    if full:
        for kind in ("Annual", "Half-Yearly"):  # the older system, used until early 2025
            for x in nse.api("corporates-financial-results", timeout=90, index="sme", period=kind,
                             from_date=f"{since:%d-%m-%Y}", to_date=to):
                if (x.get("xbrl") or "").endswith(".xml"):
                    rows.append((x["symbol"], x["toDate"], x["consolidated"], x["broadCastDate"], x["xbrl"], None))

    known, wanted = load("companies.json", {}), {}
    for sym, period, kind, filed, url, page in rows:
        end, when = parse_day(period), parse_day(filed or "")
        if sym in known and end and end.month in (3, 6, 9, 12):
            who = "consolidated" if kind == "Consolidated" else "standalone"
            wanted.setdefault((sym, end.date().isoformat(), who), []).append((when or datetime.min, url, page))

    store = load("results.json", {})
    tried = load("no_year.json", {})  # files read before that hold no full year
    # Companies that close their year in March (nearly all): other quarters need not be opened.
    march = {s for s, e, _ in wanted if e.endswith("-03-31")}
    march |= {s for s, years in store.items() if any(e.endswith("-03-31") for e in years)}
    todo = []
    for (sym, end, who), files in wanted.items():
        files.sort(key=lambda f: f[0], reverse=True)
        year = store.get(sym, {}).get(end, {}).get(who)
        if year and year["file"] == files[0][1] or files[0][1] in tried:
            continue
        if not end.endswith("-03-31") and sym in march:
            continue
        todo.append((sym, end, who, files))
    log("result files to read:", len(todo))

    def one(job):
        sym, end, who, files = job
        best, failed = None, False
        for when, url, page in files[:4]:
            try:
                got = xbrl.annual(nse.get(url).decode("utf-8", "replace"))
            except nse.NotFound:
                failed = failed or (datetime.now() - when).days < 15  # listed before the file is uploaded
                continue
            except Exception as e:  # never store half an answer: the whole filing is tried again next run
                problems.append(f"results {sym} {end}: {e!r}")
                return job, None, True
            if not got:
                continue
            if best is None:
                best = {**got, "file": files[0][1], "read": url, "page": page, "filed": when.date().isoformat()}
            else:  # an older version of the same results fills only what the newest one leaves out
                best = {**got, **best}
            if "share_capital" in best and "reserves" in best:
                break
        return job, best, failed

    done = 0
    with ThreadPoolExecutor(4) as pool:
        for (sym, end, who, files), got, failed in pool.map(one, todo):
            if got:
                store.setdefault(sym, {}).setdefault(got.pop("end"), {})[who] = got
            elif not failed:
                tried[files[0][1]] = end
            done += 1
            if done % 200 == 0:
                log("  read", done)
                save("results.json", store)
    first = f"{today.year - YEARS_KEPT}-01-01"
    store = {s: {e: v for e, v in y.items() if e >= first} for s, y in store.items()}
    save("results.json", store)
    save("no_year.json", {k: v for k, v in tried.items() if v >= first})


def holdings(full):
    """Latest shareholding pattern of every company."""
    today, since = _span(False)
    if full:
        since = today - timedelta(400)
    known, store, newest = load("companies.json", {}), load("holdings.json", {}), {}
    step = since
    while step <= today:  # NSE cuts very long lists, so ask for two months at a time
        end = min(step + timedelta(60), today)
        for x in nse.api("corporate-share-holdings-master", timeout=90, index="sme",
                         from_date=f"{step:%d-%m-%Y}", to_date=f"{end:%d-%m-%Y}"):
            day, sent = parse_day(x.get("date") or ""), parse_day(x.get("broadcastDate") or "")
            if x["symbol"] in known and day and (x.get("xbrl") or "").endswith(".xml"):  # some are PDF only
                key, mine = (day, sent or datetime.min, x["xbrl"]), newest.setdefault(x["symbol"], {})
                mine[day] = max(mine.get(day, key), key)
        step = end + timedelta(1)
    todo, earlier = [], []
    for s, mine in newest.items():
        keys, old = sorted(mine.values(), reverse=True), store.get(s, {})
        if keys[0][2] != old.get("file") and keys[0][0].date().isoformat() >= old.get("date", ""):
            todo.append((s, keys[0]))
        if len(keys) > 1 and "previous" not in old:
            earlier.append((s, keys[1]))
    log("shareholding files to read:", len(todo), "and earlier ones:", len(earlier))

    def one(job):
        sym, (day, _, url) = job
        try:
            got = xbrl.holding(nse.get(url).decode("utf-8", "replace"))
            return sym, {**got, "date": day.date().isoformat(), "file": url} if got.get("shares") else None
        except Exception as e:
            problems.append(f"shareholding {sym}: {e!r}")
            return sym, None

    with ThreadPoolExecutor(4) as pool:
        for sym, got in pool.map(one, todo):
            if got:
                old = store.get(sym, {})
                if old.get("date", got["date"]) < got["date"]:
                    got["previous"] = {"date": old["date"], "shares": old["shares"]}
                elif "previous" in old:
                    got["previous"] = old["previous"]
                store[sym] = got
        # The pattern before the newest one, to notice when two of them do not agree.
        for sym, got in pool.map(one, earlier):
            if got and sym in store and "previous" not in store[sym] and got["date"] < store[sym]["date"]:
                store[sym]["previous"] = {"date": got["date"], "shares": got["shares"]}
    save("holdings.json", {s: v for s, v in store.items() if s in known})


# ── Run ─────────────────────────────────────────────────────────────────────

def main():
    DATA.mkdir(exist_ok=True)
    first = not (DATA / "results.json").exists()
    full = first or "--full" in sys.argv or datetime.now(IST).weekday() == 6
    log("full run" if full else "daily run")
    for name, job in [
        ("company list", companies),
        ("NSE daily files", lambda: daily("nse", NSE_DAY, _nse_rows,
                                          ["symbol", "series", "close", "shares", "turnover_lakh", "trades"], 150)),
        ("BSE daily files", lambda: daily("bse", BSE_DAY, _bse_rows,
                                          ["code", "series", "close", "shares", "turnover_lakh", "trades", "name"],
                                          100)),
        ("company actions", actions),
        ("shareholding", lambda: holdings(full)),
        ("yearly results", lambda: results(full)),
    ]:
        try:
            job()
        except Exception as e:
            problems.append(f"{name}: {e!r}")
            log("PROBLEM", name, repr(e))
    save("last_run.json", {"at": datetime.now(IST).isoformat(timespec="minutes"), "full": full,
                           "problems": problems[:50]})
    log("finished with", len(problems), "problem(s)")
    for p in problems[:20]:
        log("  -", p)


if __name__ == "__main__":
    main()
