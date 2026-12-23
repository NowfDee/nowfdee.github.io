"""Turn the collected files in ../data into the figures each rule needs: build/facts.json.

The names of the figures match the desktop app, so both can be compared (tests/parity.py).
Amounts in Cr (crore) unless the name says otherwise. A figure that is missing or looks
wrong is left out, and the website then says "check yourself" instead of guessing.
"""
import csv
import json
import math
import re
import statistics
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import screener

ROOT = Path(__file__).resolve().parent.parent
DATA, OUT = ROOT / "data", ROOT / "build"
CR = 1e7


def load(name, default=None):
    p = DATA / name
    return json.loads(p.read_text("utf-8")) if p.exists() else default


def months_back(d, n):
    y, m = divmod(d.year * 12 + d.month - 1 - n, 12)
    m += 1
    last = (date(y + m // 12, m % 12 + 1, 1) - timedelta(1)).day
    return date(y, m, min(d.day, last))


def read_days(exchange):
    """{share code: {day: (close, shares, turnover in lakh, trades)}}, trading days, names, series, last day in trade-to-trade."""
    prices, days, names, series, t2t = defaultdict(dict), [], {}, {}, {}
    for p in sorted((DATA / "daily" / exchange).glob("*.csv")):
        d = date.fromisoformat(p.stem)
        days.append(d)
        with open(p, encoding="utf-8", newline="") as f:
            for r in csv.reader(f):
                if r[0] in ("symbol", "code"):
                    continue
                try:
                    day = (float(r[2]), float(r[3] or 0), float(r[4] or 0), int(float(r[5] or 0)))
                except ValueError:
                    continue
                if not 0 < day[0] < 1e9:
                    continue
                prices[r[0]][d] = day
                series[r[0]] = r[1]
                if r[1] in ("ST", "SZ", "MT"):
                    t2t[r[0]] = d
                if len(r) > 6:
                    names[r[0]] = r[6]
    return prices, days, names, series, t2t


def adjust(rows, events, held_on):
    """Bring older prices and volumes to today's share count.

    Returns (rows, factor for the share count known on `held_on`, warnings). An event counts only
    when the price really moved like a bonus or split on that day.
    """
    warnings, later = [], 1.0
    rows = dict(rows)
    same = defaultdict(list)
    for e in events:
        if e["factor"] != 1 and e["factor"] not in [x["factor"] for x in same[e["ex"]]]:  # the same bonus can be listed twice
            same[e["ex"]].append(e)
    for ex, es in sorted(same.items()):  # a bonus and a split on one day count as one event
        ev = {"ex": ex, "factor": math.prod(e["factor"] for e in es), "text": " and ".join(e["text"] for e in es)}
        ex, f = date.fromisoformat(ev["ex"]), ev["factor"]
        before = [d for d in rows if d < ex]
        after = [d for d in rows if d >= ex]
        if before and after:
            drop = rows[max(before)][0] / rows[min(after)][0]
            if not 0.7 < drop / f < 1.45:
                warnings.append(f"{ev['text']} (from {plain_day(ev['ex'])}) does not show in the share price, so prices were not corrected for it")
                continue
            for d in before:
                c, q, t, n = rows[d]
                rows[d] = (c / f, q * f, t, n)
        if held_on and ex > held_on and after:
            later *= f
    days = sorted(rows)
    for a, b in zip(days, days[1:]):
        # SME shares may move at most 20% a day; more means a bonus or split nobody announced to us.
        if not 0.62 < rows[a][0] / rows[b][0] < 1.6:
            warnings.append(f"the price went from ₹{rows[a][0]:g} to ₹{rows[b][0]:g} on {plain_day(str(b))}, more than one day's limit, "
                            "with no bonus or split announced. The averages are left for you to check")
            return rows, later, warnings, False
    return rows, later, warnings, True


def market(rows, calendar, shares):
    """Average market capitalisation and trading figures, as the desktop app works them out."""
    out = {}
    if not rows or not calendar:
        return out
    end = calendar[-1]
    start6, start3 = months_back(end, 6), months_back(end, 3)
    out["data_until"] = end.isoformat()
    days6 = [d for d in sorted(rows) if d > start6]
    days3 = [d for d in days6 if d > start3]
    traded = [d for d in days6 if rows[d][1] > 0]
    total = len([d for d in calendar if start6 < d <= end])
    out.update(liq_from=(start6 + timedelta(1)).isoformat(), liq_total_days=total, liq_traded_days=len(traded),
               liq_pct_days=len(traded) / total * 100)
    if traded:
        out["liq_avg_turnover_lakh"] = sum(rows[d][2] for d in traded) / total
        out["liq_min_turnover_lakh"] = min(rows[d][2] for d in traded)
        out["total_trades"] = sum(rows[d][3] for d in traded)
        out["min_trades"] = min(rows[d][3] for d in traded)
    weeks = defaultdict(list)
    for d in days3:
        weeks[d.isocalendar()[:2]].append(rows[d][0])
    if days3:
        out["avg_close_3m"] = statistics.fmean(rows[d][0] for d in days3)
        out["avg_close_3m_weekly"] = statistics.fmean((max(v) + min(v)) / 2 for v in weeks.values())
    last = max(rows)
    out["last_close"], out["last_traded"] = rows[last][0], last.isoformat()
    if shares:
        out["liq_pct_shares"] = sum(rows[d][1] for d in traded) / shares * 100
        out["market_cap_cr"] = rows[last][0] * shares / CR
        if days6:
            out["avg_mcap_6m_cr"] = statistics.fmean(rows[d][0] for d in days6) * shares / CR
        if days3:
            out["avg_mcap_3m_cr"] = out["avg_close_3m"] * shares / CR
            out["avg_mcap_3m_nse_cr"] = out["avg_close_3m_weekly"] * shares / CR
    return out


def unit_scale(value, expected):
    """Some companies type lakh or thousand figures where rupees belong. Returns the multiplier, or None."""
    if not value or not expected:
        return 1
    ratio = value / expected
    if 0.02 <= ratio <= 20:
        return 1
    for m in (1e3, 1e5, 1e7):
        if 0.05 <= ratio * m <= 20:
            return m
        if 0.05 <= ratio / m <= 20:
            return 1 / m
    return None


def one_year(f, year, capital, later, other):
    """One filing in rupees, with its equity capital and net worth.

    `later` is the next year's filing of the same type. `other` is the nearest filing of any type; it only
    helps to notice typing mistakes.
    """
    notes = []
    cap, paid = f.get("share_capital") or f.get("paid_up") or None, f.get("paid_up") or None
    if later and later["year"] != year + 1:
        later = None
    k, only_capital, like = unit_scale(cap, capital), None, later or other or {}
    if cap and like.get("total"):
        # The same digits as next year's capital but with zeros too many or too few: a typing mistake.
        for n in range(-7, 8):
            if n and abs(cap * 10.0 ** n / like["total"] - 1) < 0.005:
                only_capital = 10.0 ** n
    if (k != 1 or only_capital) and f.get("revenue"):
        # Is the whole filing in another unit, or only the capital mistyped? The next year's sales tell.
        def away(m):
            if like.get("revenue"):
                return abs(math.log10(f["revenue"] * m / like["revenue"]))
            return 0 if 1e6 <= f["revenue"] * m <= 5e11 else 9  # nothing to compare with: 10 lakh to 50,000 crore is believable
        whole = only_capital or k
        if whole and f["revenue"] > 0 and away(whole) < away(1) and away(whole) <= 1:
            k, only_capital = whole, None
        elif f["revenue"] < 0 or away(1) <= 1:
            k = 1
            cap = cap * only_capital if only_capital else None
            paid = paid * only_capital if only_capital and paid else None
    if k is None:
        return {"year": year, "bad": True, "notes": [f"FY {year}: the amounts in the filing do not fit the company's share capital, "
                                                     "so they are not used"]}
    if k != 1:
        notes.append(f"FY {year}: the filing was typed in another unit (lakhs, for example) and has been converted to rupees")
    g = {n: v * k for n, v in f.items() if isinstance(v, float) and n not in ("face", "share_capital", "paid_up")}
    g.update(year=year, notes=notes, total=cap * k if cap else None, paid=paid * k if paid else None, other=0)
    if all(n in g for n in ("revenue", "expenses", "pbt")):
        gap = g["revenue"] + g.get("other_income", 0) - g["expenses"] - g["pbt"]
        if abs(gap) > max(0.02 * abs(g["revenue"]), 0.5 * CR):
            notes.append(f"FY {year}: sales, costs and profit in the filing do not add up, so sales and operating profit are not used")
            g["skip_sales"] = True
    alone = (other or {}).get("revenue", 0) if (other or {}).get("year") == year else 0
    if f.get("repeat") and g.get("revenue", 0) < 0.9 * alone:
        # Year and last half are the same. Usually the year was copied into the half; when the group sells
        # less than the company alone, it was the other way round.
        notes.append(f"FY {year}: the filing shows half-year figures in the full-year column, so sales and operating profit are not used")
        g["skip_sales"] = True

    # Equity shares only. Share capital above today's equity capital holds preference shares.
    total, paid = g["total"], g["paid"]
    if total:
        equity = total
        if capital and total > capital * 1.02 or not capital:
            if paid and 0.2 <= paid / total < 1 and (not capital or paid <= capital * 1.05):
                equity = paid
            elif capital:
                equity = capital
        elif paid and paid < 0.995 * total and later and later["other"] and abs(paid / later["equity"] - 1) < 0.005:
            equity = paid
        g["equity"], g["other"] = equity, total - equity if total - equity > 0.005 * CR else 0
        if "reserves" in g:
            g["worth"] = equity + g["reserves"]
        else:
            worked = work_back(g, later)
            noted = equity + g["reserves_note"] if g.get("reserves_note") else None  # zero means "not filled in"
            # Some companies typed the year before into this note, so it counts only when next year's accounts agree.
            if worked and noted:
                if abs(noted / worked - 1) <= 0.1:
                    g["worth"] = noted
            elif worked and worked > 5 * CR:  # far from BSE's limit of 1 crore
                g["worked_back"] = worked
    return g


def work_back(g, later):
    """Net worth without a balance sheet: next year's closing figure, less that year's profit and new share money."""
    if not later or not later.get("equity") or "worth" not in later or "assets" not in later:
        return None
    profit, money = later.get("tci", later.get("pat_owners")), later.get("issued", 0)
    rise = later["equity"] - g["equity"]
    same = abs(rise) < 0.005 * later["equity"]
    # Tested on FY 2025, where the answer is known: reliable only in these two cases.
    if profit is None or not (same and money < 0.005 * later["worth"] or rise > 0 and not same and money > 1.1 * rise):
        return None
    return later["worth"] - profit - money + abs(later.get("dividend", 0))


def finances(years, capital):
    """Yearly figures. Consolidated results are used where the company files them, else standalone."""
    out = {k: {} for k in ("revenue_history", "ebitda_history", "pat_history", "pat_owners_history", "net_worth_history",
                           "paid_up_capital_history", "tangible_assets_history", "monetary_pct_history")}
    chosen, alone, used, warnings = {}, {}, {}, []
    for kind in ("standalone", "consolidated"):
        later = None
        for end in sorted(years, reverse=True):
            if kind in years[end]:
                year = int(end[:4])
                other = next((alone[y] for y in (year, year + 1, year - 1) if y in alone), None) if kind == "consolidated" else None
                g = one_year(years[end][kind], year, capital, later, other)
                chosen[end] = (kind, g)  # consolidated is read last and wins
                later = None if g.get("bad") else g
                if later and kind == "standalone":
                    alone[year] = g
    for end in sorted(chosen):
        (kind, g), y, f = chosen[end], end[:4], years[end][chosen[end][0]]
        warnings += g["notes"]
        if g.get("bad"):
            continue
        before = next((v[1] for e, v in chosen.items() if e[:4] == str(int(y) - 1)), {})
        if g.get("revenue") and g["revenue"] == before.get("revenue") and g.get("pbt") == before.get("pbt"):
            warnings.append(f"FY {y}: the filing repeats last year's sales and profit, so sales and operating profit are not used")
            g["skip_sales"] = True
        if "revenue" in g and not g.get("skip_sales"):
            out["revenue_history"][y] = g["revenue"] / CR
        if "pbt" in g and not g.get("skip_sales"):
            ebitda = g["pbt"] + g.get("finance", 0) + g.get("depreciation", 0) - g.get("other_income", 0)
            out["ebitda_history"][y] = ebitda / CR
        if "pat" in g:
            out["pat_history"][y] = g["pat"] / CR
            out["pat_owners_history"][y] = g.get("pat_owners", g["pat"]) / CR
        if g.get("equity"):
            out["paid_up_capital_history"][y] = g["equity"] / CR
        if "worth" in g:
            worth, unclear = g["worth"], None
            if end == max(chosen):  # the 75 crore limit looks at the last year only
                if g["other"] and (worth >= 75 * CR) != (worth + g["other"] >= 75 * CR):
                    unclear = (worth + g["other"], "with preference shares")
                elif "reserves" in g and g.get("reserves_note"):
                    note = g["equity"] + g["reserves_note"]
                    if (worth >= 75 * CR) != (note >= 75 * CR):
                        unclear = (note, "with the reserves given in the notes, which leave out revaluation")
            if unclear:
                warnings.append(f"FY {y}: net worth is ₹{worth / CR:,.2f} Cr by the balance sheet and ₹{unclear[0] / CR:,.2f} Cr {unclear[1]}. "
                                "The ₹75 Cr limit lies between, so this is left for you to check")
            else:
                out["net_worth_history"][y] = worth / CR
            if "assets" in g:  # only with a balance sheet: unknown intangibles are never taken as zero
                real = worth - g.get("intangible", 0) - g.get("goodwill", 0) - g.get("intangible_wip", 0)
                out["tangible_assets_history"][y] = real / CR
                if real > 0 and "cash" in g:
                    money = g["cash"] + g.get("bank", 0) + g.get("inv_long", 0) + g.get("inv_short", 0)
                    out["monetary_pct_history"][y] = money / real * 100
        elif "worked_back" in g:
            out["net_worth_history"][y] = g["worked_back"] / CR
        used[y] = {"end": end, "kind": kind, "filed": f.get("filed"), "page": f.get("page") or f.get("read"),
                   "preference": round(g["other"] / CR, 4), "derived": "worked_back" in g,
                   "capital": [round(v / CR, 4) for v in (g["total"], g["paid"]) if v],
                   "parts": {n: round(g[n] / CR, 4) for n in ("pbt", "finance", "depreciation", "other_income") if n in g}}
    out["filings"] = used
    return out, warnings


def last_year(today, filed):
    """The financial year the rules call "last": results are due 60 days after 31 March, or earlier once filed."""
    closed = today.year if today >= date(today.year, 3, 31) else today.year - 1
    due = closed if today >= date(closed, 6, 15) else closed - 1
    return max([due, *(int(y) for y in filed)])


def last_pattern(today):
    """The half-year end whose shareholding pattern must have been filed by now (within 21 days)."""
    ends = [date(y, m, d) for y in (today.year - 1, today.year) for m, d in ((3, 31), (9, 30))]
    return max(e for e in ends if e + timedelta(30) <= today)


def commas(n):
    """1,12,16,600 the Indian way."""
    s = str(round(n))
    head, tail = s[:-3], s[-3:]
    return ",".join([*re.findall(r"\d{1,2}(?=(?:\d\d)*$)", head), tail]) if head else tail


def plain_day(iso):
    d = date.fromisoformat(iso)
    return f"{d.day} {d:%b %Y}"


def years_between(start, today):
    """Full years to the exact day, plus the part of the running year: 2.99 on the last day before 3 years."""
    def on(year):
        try:
            return start.replace(year=year)
        except ValueError:  # 29 February
            return date(year, 2, 28)
    year = today.year - (on(today.year) > today)
    return round(year - start.year + min(int((today - on(year)).days / 3.66) / 100, 0.99), 2)


# ── Rules answered from NSE's own lists and filings ─────────────────────────
# Each answer: status (PASS, FAIL or MANUAL), what the page shows, and where it comes from.

def months_later(d, n):
    y, m = divmod(d.year * 12 + d.month - 1 + n, 12)
    last = (date(y + (m + 1) // 12, (m + 1) % 12 + 1, 1) - timedelta(1)).day
    return date(y, m + 1, min(d.day, last))


def fresh(lists, today):
    """The surveillance lists, unless NSE has not given new ones for more than a week."""
    return lists if lists.get("until") and (today - date.fromisoformat(lists["until"])).days <= 7 else {}


def watched(last_t2t, today, lists, codes):
    """Surveillance lists and trade-to-trade, now and in the last 2 months. The rules of each route decide what it means."""
    lists, back = fresh(lists, today), months_back(today, 2)
    on = [x for s in codes for x in lists.get("now", {}).get(s, [])]
    seen = max((lists.get("last_seen", {}).get(s, "") for s in codes), default="")
    done = lambda day: f"The 2 months are complete on {plain_day(str(months_later(day, 2)))}"
    if on:
        return {"state": "listed", "shown": f"On NSE's surveillance list: {' and '.join(on)}", "from": f"NSE surveillance lists of {plain_day(lists['until'])}"}
    if seen and seen > str(back):
        return {"state": "listed", "shown": f"On an NSE surveillance list until {plain_day(seen)}. {done(date.fromisoformat(seen))}", "from": "NSE surveillance lists"}
    if last_t2t == today:
        return {"state": "t2t", "shown": "In the trade-to-trade series today", "from": "the exchange's daily price file"}
    if last_t2t and last_t2t > back:
        return {"state": "t2t", "shown": f"In trade-to-trade until {plain_day(str(last_t2t))}. {done(last_t2t)}", "from": "the exchange's daily price files"}
    if not lists:
        return None
    if lists["from"] <= str(back):
        return {"state": "clear", "shown": "On no list and not in trade-to-trade in the last 2 months", "from": f"NSE surveillance lists up to {plain_day(lists['until'])}"}
    return {"state": "open", "shown": "On no list today, and not in trade-to-trade in the last 2 months",
            "from": f"NSE surveillance lists of {plain_day(lists['until'])}. Only a list the share left in the last 2 months is still to be checked"}


def insolvency(lists, codes, today):
    lists = fresh(lists, today)
    on = [x for s in codes for x in lists.get("now", {}).get(s, []) if "Insolvency" in x or "IBC" in x]
    return {"status": "FAIL", "shown": f"NSE marks this share for insolvency: {on[0]}", "from": f"NSE surveillance lists of {plain_day(lists['until'])}"} if on else None


def complaints_open(c, today):
    if not c or (today - date.fromisoformat(c["date"])).days > 200:
        return None
    n, day = c["open"], plain_day(c["date"])
    return {"status": "MANUAL" if n else "PASS", "shown": f"{n or 'None'} open on {day}", "from": "the company's quarterly statement to NSE"}


def promoters_since(start, h, events, later, today):
    """Promoter shares now against the day of listing, with every bonus and split since then."""
    if not start or not start.get("date") or not h or h.get("promoter_shares") is None or not start["promoter_shares"]:
        return None
    grown = {(e["ex"], e["factor"]) for e in events if start["date"] < e["ex"] <= today.isoformat() and e["factor"] != 1}
    f = math.prod(x for _, x in grown)
    # All shares together can only have grown by at least the same bonus and split; else an event is missing or doubtful.
    spread = h["shares"] * later / (start["shares"] * f)
    if grown and spread < 0.97:
        return None
    then, now = start["promoter_shares"] * f, h["promoter_shares"] * later
    pct = now / then * 100
    # More shares than before without a known bonus: a rights or private issue, or a bonus missing from NSE's list.
    # A pass must hold in the worst case too.
    sure = pct / max(spread, 1) >= 50 if pct >= 50 else True
    return {"status": "FAIL" if pct < 50 else "PASS" if sure else "MANUAL", "value": round(pct, 2),
            "shown": f"{pct:.0f}% of the listing-day shares" if not 49 <= pct <= 51 else f"{pct:.2f}% of the listing-day shares",
            "from": f"shareholding patterns: {commas(then)} promoter shares on {plain_day(start['date'])}"
                    f"{' after later bonus and split' if grown else ''}, {commas(now)} on {plain_day(h['date'])}"
                    + ("" if sure else ". Many new shares were issued since then, so check whether a bonus is missing")}


def nse_companies():
    names, holds = load("companies.json", {}), load("holdings.json", {})
    results, events = load("results.json", {}), load("actions.json", {})
    prices, calendar, _, series, t2t = read_days("nse")
    lists, opened, starts = load("surveillance.json", {}), load("complaints.json", {}), load("listing_day.json", {})
    today, out = calendar[-1], {}

    def one(sym, c):
        h, rows, warnings = holds.get(sym, {}), {}, []
        for s in (*c.get("was", []), sym):  # earlier symbols of the same share
            rows.update(prices.get(s, {}))
        happened = [e for s in (*c.get("was", []), sym) for e in events.get(s, [])]
        held_on = date.fromisoformat(h["date"]) if h else None
        rows, later, notes, steady = adjust(rows, happened, held_on)
        warnings += notes
        shares = h["shares"] * later if h else None
        d = {"symbol": sym, "name": c["name"], "isin": c["isin"], "series": series.get(sym, c["series"]),
             "first_trade_date": c["listed"]}
        if c["listed"]:
            d["listed_years"] = years_between(date.fromisoformat(c["listed"]), today)
        d.update(market(rows, calendar, shares))
        if not steady:  # averages across an unexplained jump would be wrong
            for k in ("avg_mcap_6m_cr", "avg_mcap_3m_cr", "avg_mcap_3m_nse_cr", "liq_pct_shares"):
                d.pop(k, None)
        d["data_until"] = today.isoformat()
        latest = results.get(sym, {})
        if h:
            d["shares_outstanding"] = round(shares)
            if "public_holders" in h:
                d["public_shareholders"] = int(h["public_holders"])
            if "promoter_pct" in h:
                d["promoter_holding_pct"] = h["promoter_pct"]
            d["holding_date"] = h["date"]
        capital = shares * c["face"] if shares and c["face"] else None
        money, notes = finances(latest, capital)
        d.update(money)
        warnings += notes
        d["fy"] = last_year(today, d["filings"])
        if d["filings"] and str(d["fy"]) not in d["filings"]:
            warnings.append(f"no usable yearly results for FY {d['fy']} were found on NSE, so rules about that year are left for you to check")
        if held_on and held_on < last_pattern(today):
            warnings.append(f"the newest shareholding pattern that can be read is of {plain_day(h['date'])}. A later one may exist as a PDF only")
        if capital:
            d["paid_up_capital_cr"] = capital / CR
            filed = d["filings"][max(d["filings"])]["capital"] if d["filings"] else []
            # Bonus shares raise the capital, a split does not; rights issues can triple it. Beyond that, say so.
            since = f"{max(d['filings'])}-03-31" if filed else ""
            grown = math.prod(e["factor"] for e in happened if since and e["ex"] > since)
            if filed and all(not 0.3 < capital / CR / (x * g) < 3.2 for g in (1, grown) for x in filed):
                warnings.append(f"the shareholding pattern shows equity capital of ₹{capital / CR:,.2f} Cr, but the last yearly results show "
                                f"₹{filed[0]:,.2f} Cr. Market capitalisation uses the shareholding pattern")

        def doubt(ratio, reason):
            """The share count may really be `ratio` times as large: drop every figure whose result would change."""
            left = [k for k, limit, r in (("paid_up_capital_cr", 10, ratio), ("avg_mcap_3m_nse_cr", 100, ratio), ("avg_mcap_3m_cr", 100, ratio),
                                          ("avg_mcap_6m_cr", 1000, ratio), ("liq_pct_shares", 5, 1 / ratio))
                    if d.get(k) is not None and (d[k] >= limit) != (d[k] * r >= limit)]
            for k in left:
                del d[k]
            warnings.append(reason + (". Where this could change a result, the rule is left for you to check" if left else ""))

        before = (h or {}).get("previous")
        if before:
            grown = math.prod(e["factor"] for e in happened if before["date"] < e["ex"] <= h["date"])
            ratio = before["shares"] * grown / h["shares"]
            # Shares rarely disappear, so one of the two patterns is probably wrong, unless the balance sheet agrees with the newer one.
            agrees = capital and any(abs(h["shares"] * c["face"] / CR / x - 1) < 0.01 for x in filed)
            if ratio > 1.01 and not agrees:
                doubt(ratio, f"the last two shareholding patterns do not agree: {commas(h['shares'] * ratio)} shares on {plain_day(before['date'])}, "
                             f"{commas(h['shares'])} on {plain_day(h['date'])}. The newer one is used")
        for e in happened:
            if e.get("rights") and held_on and date.fromisoformat(e["ex"]) > held_on - timedelta(45) and e["ex"] <= today.isoformat():
                doubt(e["rights"], f"a rights issue ({e['text']}, {plain_day(e['ex'])}) may have added shares after the last shareholding pattern")
        codes = (*c.get("was", []), sym)
        d["official"] = {k: v for k, v in (
            ("watch", watched(max((t2t[s] for s in codes if s in t2t), default=None), today, lists, codes)),
            ("ibc", insolvency(lists, codes, today)), ("complaints", complaints_open(opened.get(sym), today)),
            ("listing_day", promoters_since(starts.get(sym), h, happened, later, today))) if v}
        if warnings:
            d["warnings"] = warnings
        json.dumps(d, allow_nan=False)  # raises for a figure that is not a number
        return d

    sc_cache = screener.load_cache()
    for sym, c in names.items():
        try:
            d = one(sym, c)
            if sym in sc_cache:
                screener.fill_missing(d, sc_cache[sym])
            out[sym] = d
        except Exception as e:  # one odd company must never stop the update of all the others
            print(f"PROBLEM {sym}: {e!r}")
            out[sym] = {"symbol": sym, "name": c["name"], "isin": c["isin"], "series": c["series"], "first_trade_date": c["listed"],
                        "data_until": today.isoformat(), "revenue_history": {}, "ebitda_history": {}, "net_worth_history": {},
                        "warnings": ["the figures of this company could not be read, so every rule is left for you to check"]}
    return out


def bse_companies():
    """BSE does not let programs read company filings, so only price figures are ready-made here."""
    prices, calendar, names, series, t2t = read_days("bse")
    if not calendar:
        return {}
    recent, first, out = calendar[-1] - timedelta(45), load("bse_first.json", {}), {}
    sc_cache = screener.load_cache()
    # BSE gives out codes in the order of listing. A share first seen long after shares with higher codes
    # had simply not traded before, or came to SME later, so its listing date is not certain.
    unsure, lowest = set(), "9999"
    for code in sorted((c for c in first if c.isdigit()), key=int, reverse=True):
        if first[code]["exact"] and first[code]["first"] > lowest and (date.fromisoformat(first[code]["first"]) - date.fromisoformat(lowest)).days > 30:
            unsure.add(code)
        else:
            lowest = min(lowest, first[code]["first"])
    for code, rows in prices.items():
        if max(rows) < recent:
            continue
        window = {d: v for d, v in rows.items() if d > months_back(calendar[-1], 3)}  # these rules look back 3 months
        _, _, notes, steady = adjust(window, [], None)
        m = market(rows, calendar, None)
        name = re.sub(r"\s*\([^)]*$", "", names[code])  # BSE cuts names at 30 letters, also in the middle of a bracket
        if len(names[code]) >= 29:
            name = re.sub(r" (L|Li|Lim|Limi|Limit|Limite)$", " Limited", name, flags=re.I)
        item = {"code": code, "name": name, "last_close": m["last_close"], "last_traded": m["last_traded"],
                "data_until": calendar[-1].isoformat()}
        day = first.get(code) if code not in unsure else None
        if day:  # first day in BSE's daily files; not exact = listed on that day or earlier
            item.update(first_trade_date=day["first"], first_exact=day["exact"],
                        listed_years=years_between(date.fromisoformat(day["first"]), calendar[-1]))
        if steady and "avg_close_3m" in m:
            item["avg_close_3m"] = round(m["avg_close_3m"], 4)
            item["avg_close_3m_weekly"] = round(m["avg_close_3m_weekly"], 4)
        elif notes:
            item["warning"] = notes[-1]
        watch = watched(t2t.get(code), calendar[-1], {}, ())
        if watch:
            item["official"] = {"watch": watch}
        if code in sc_cache:
            figures = screener.bse_figures(code, sc_cache[code], item.get("avg_close_3m"))
            if figures:
                item["figures"] = figures
        out[code] = item
    return out


def main():
    OUT.mkdir(exist_ok=True)
    nse, bse = nse_companies(), bse_companies()
    facts = {"nse": nse, "bse": bse, "run": load("last_run.json", {})}
    (OUT / "facts.json").write_text(json.dumps(facts, ensure_ascii=False), "utf-8")
    full = sum(all(len(d[k]) >= 3 for k in ("revenue_history", "ebitda_history", "net_worth_history"))
               for d in nse.values())
    print(f"NSE SME {len(nse)} companies, {full} with 3 full years; BSE SME {len(bse)}; "
          f"prices up to {next(iter(nse.values()))['data_until']}")


if __name__ == "__main__":
    main()
