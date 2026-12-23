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
    """{share code: {day: (close, shares, turnover in lakh, trades)}}, trading days, names, series."""
    prices, days, names, series = defaultdict(dict), [], {}, {}
    for p in sorted((DATA / "daily" / exchange).glob("*.csv")):
        d = date.fromisoformat(p.stem)
        days.append(d)
        with open(p, encoding="utf-8", newline="") as f:
            for r in csv.reader(f):
                if r[0] in ("symbol", "code"):
                    continue
                prices[r[0]][d] = (float(r[2]), float(r[3] or 0), float(r[4] or 0), int(float(r[5] or 0)))
                series[r[0]] = r[1]
                if len(r) > 6:
                    names[r[0]] = r[6]
    return prices, days, names, series


def adjust(rows, events, held_on):
    """Bring older prices and volumes to today's share count.

    Returns (rows, factor for the share count known on `held_on`, warnings). An event counts only
    when the price really moved like a bonus or split on that day.
    """
    warnings, later = [], 1.0
    rows = dict(rows)
    for ev in sorted(events, key=lambda e: e["ex"]):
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


def finances(years, capital):
    """Yearly figures. Consolidated results are used where the company files them, else standalone."""
    out = {k: {} for k in ("revenue_history", "ebitda_history", "pat_history", "pat_owners_history", "net_worth_history",
                           "paid_up_capital_history", "tangible_assets_history", "monetary_pct_history")}
    used, warnings = {}, []
    later = None  # the year after the one being read
    for end in sorted(years, reverse=True):
        y = end[:4]
        kind = "consolidated" if "consolidated" in years[end] else "standalone"
        f = years[end][kind]
        cap = f.get("share_capital") or f.get("paid_up") or None
        k = unit_scale(cap, capital)
        if k != 1 and later and later.get("revenue") and f.get("revenue"):
            # Is the whole filing in another unit, or only the capital mistyped? The next year's sales tell.
            fits = [c for c in (1, k) if c and 0.1 <= f["revenue"] * c / later["revenue"] <= 10]
            if fits == [1]:
                k, cap = 1, None
        # Many filings put preference shares into share capital. The rules are about equity shares.
        equity = f.get("paid_up") or cap
        if cap and not 0.2 <= equity / cap <= 1:
            equity = cap
        if k is None:
            warnings.append(f"FY {y}: the amounts in the filing do not fit the company's share capital, so they are not used")
            continue
        g = {n: v * k for n, v in f.items() if isinstance(v, float) and n != "face"}
        if k != 1:
            warnings.append(f"FY {y}: the filing was typed in another unit (lakhs, for example) and has been converted to rupees")
        if "revenue" in g:
            out["revenue_history"][y] = g["revenue"] / CR
        if "pat" in g:
            out["pat_history"][y] = g["pat"] / CR
            out["pat_owners_history"][y] = g.get("pat_owners", g["pat"]) / CR
        if "pbt" in g:
            ebitda = g["pbt"] + g.get("finance", 0) + g.get("depreciation", 0) - g.get("other_income", 0)
            out["ebitda_history"][y] = ebitda / CR
        if cap is not None:
            total, equity = cap * k, equity * k
            if capital and equity > capital * 1.05:
                equity = capital  # more than all equity shares of today: the rest is preference capital
            other = total - equity if total - equity > 0.005 * CR else 0
            out["paid_up_capital_history"][y] = equity / CR
        reserves = g.get("reserves", g.get("reserves_note") or None)  # a zero in the note means "not filled in"
        if cap is not None and reserves is not None:
            worth, g["equity"] = equity + reserves, equity
            g["worth"] = worth
            if other and (worth >= 75 * CR) != (worth + other >= 75 * CR):
                warnings.append(f"FY {y}: net worth is ₹{worth / CR:,.2f} Cr without and ₹{(worth + other) / CR:,.2f} Cr with preference "
                                f"shares, and the limit lies between. Please ask the exchange which one it takes")
            else:
                out["net_worth_history"][y] = worth / CR
            if "assets" in g:  # only with a balance sheet: unknown intangibles are never taken as zero
                real = worth - g.get("intangible", 0) - g.get("goodwill", 0) - g.get("intangible_wip", 0)
                out["tangible_assets_history"][y] = real / CR
                if real > 0 and "cash" in g:
                    money = g["cash"] + g.get("bank", 0) + g.get("inv_long", 0) + g.get("inv_short", 0)
                    out["monetary_pct_history"][y] = money / real * 100
        used[y] = {"end": end, "kind": kind, "filed": f.get("filed"), "page": f.get("page") or f.get("read"),
                   "preference": round(other / CR, 4) if cap is not None else 0,
                   "derived": False,
                   "parts": {n: round(g[n] / CR, 4) for n in ("pbt", "finance", "depreciation", "other_income") if n in g}}
        if "worth" not in g and later and later["year"] == int(y) + 1 and "worth" in later and "assets" in later and "pat_owners" in later:
            # No balance sheet in the older files: go back from the next year's closing figure.
            worth = later["worth"] - later["pat_owners"] - later.get("issued", 0) + abs(later.get("dividend", 0))
            same = cap and abs(equity - later["equity"]) < 0.005 * later["equity"]
            if worth > 3 * CR and (same or later.get("issued", 0) > 0):  # new shares but no money reported: unknown  # far enough from BSE's limit of 1 crore
                out["net_worth_history"][y] = worth / CR
                used[y]["derived"] = True
        later = {**g, "year": int(y)}
    out = {k: dict(sorted(v.items())) for k, v in out.items()}
    out["filings"] = dict(sorted(used.items()))
    # A figure 10 times bigger or smaller than the year before is far more often a typing mistake
    # in the filing than a real change, so it is not used for a pass or fail.
    rev = out["revenue_history"]
    for a, b in zip(sorted(rev), sorted(rev)[1:]):
        if rev[a] and rev[b] and max(rev[a], rev[b]) > 5 and not 0.1 <= rev[b] / rev[a] <= 10:
            odd = b if b == max(rev) or not 0.1 <= rev[max(rev)] / rev[b] <= 10 else a
            warnings.append(f"FY {odd}: the filing gives revenue of ₹{rev[odd]:,.2f} Cr, more than 10 times away from "
                            f"the next year on record. It is not used here; please check the annual report")
            rev[odd] = None
            break
    out["revenue_history"] = {y: v for y, v in rev.items() if v is not None}
    return out, warnings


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


def nse_companies():
    names, holds = load("companies.json", {}), load("holdings.json", {})
    results, events = load("results.json", {}), load("actions.json", {})
    prices, calendar, _, series = read_days("nse")
    today, out = calendar[-1], {}
    for sym, c in names.items():
        h, rows, warnings = holds.get(sym, {}), prices.get(sym, {}), []
        held_on = date.fromisoformat(h["date"]) if h else None
        rows, later, notes, steady = adjust(rows, events.get(sym, []), held_on)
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
        if capital:
            d["paid_up_capital_cr"] = capital / CR
            filed = d["paid_up_capital_history"]
            last = filed[max(filed)] if filed else None
            # Bonus shares raise the capital, a split does not; rights issues can triple it. Beyond that, say so.
            grown = max((e["factor"] for e in events.get(sym, []) if e["ex"] > max(filed) + "-03-31"), default=1) if filed else 1
            if last and all(not 0.7 < capital / CR / (last * g) < 3.2 for g in (1, grown)):
                warnings.append(f"the shareholding pattern shows equity capital of ₹{capital / CR:,.2f} Cr, but the results of FY "
                                f"{max(filed)} show share capital of ₹{last:,.2f} Cr. Market capitalisation uses the shareholding pattern")
        before = (h or {}).get("previous")
        if before:
            grown = math.prod(e["factor"] for e in events.get(sym, []) if before["date"] < e["ex"] <= h["date"])
            ratio = before["shares"] * grown / h["shares"]
            if ratio > 1.01:  # shares rarely disappear, so one of the two patterns is probably wrong
                left = []
                for k, limit, r in (("paid_up_capital_cr", 10, ratio), ("avg_mcap_3m_nse_cr", 100, ratio), ("avg_mcap_3m_cr", 100, ratio),
                                    ("avg_mcap_6m_cr", 1000, ratio), ("liq_pct_shares", 5, 1 / ratio)):
                    if d.get(k) is not None and (d[k] >= limit) != (d[k] * r >= limit):
                        left.append(d.pop(k))
                warnings.append(f"the last two shareholding patterns do not agree: {commas(h['shares'] * ratio)} shares on {plain_day(before['date'])}, "
                                f"{commas(h['shares'])} on {plain_day(h['date'])}. The newer one is used" +
                                (", but where the older one would change a result, the rule is left for you to check" if left else ""))
        if warnings:
            d["warnings"] = warnings
        out[sym] = d
    return out


def bse_companies():
    """BSE does not let programs read company filings, so only price figures are ready-made here."""
    prices, calendar, names, series = read_days("bse")
    recent, out = calendar[-1] - timedelta(45), {}
    for code, rows in prices.items():
        if max(rows) < recent:
            continue
        window = {d: v for d, v in rows.items() if d > months_back(calendar[-1], 3)}  # these rules look back 3 months
        _, _, notes, steady = adjust(window, [], None)
        m = market(rows, calendar, None)
        name = re.sub(r"\s*\([^)]*$", "", names[code])  # BSE cuts long names in the middle of a bracket
        item = {"code": code, "name": name, "last_close": m["last_close"], "last_traded": m["last_traded"],
                "data_until": calendar[-1].isoformat()}
        if steady and "avg_close_3m" in m:
            item["avg_close_3m"] = round(m["avg_close_3m"], 4)
            item["avg_close_3m_weekly"] = round(m["avg_close_3m_weekly"], 4)
        elif notes:
            item["warning"] = notes[-1]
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
