"""Small made-up companies with known answers, for the figures (compute.py) and the year logic (rules.js).

    python tests/test_figures.py
"""
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "collect"))
import compute  # noqa: E402

CR = 1e7
checks = []


def ok(name, value, shown=""):
    checks.append(bool(value))
    print("pass" if value else "FAIL", "|", name, "" if value else shown)


def filing(rev=100, pbt=10, cap=10, reserves=60, paid=None, **more):
    f = {"revenue": rev, "other_income": 1, "expenses": rev + 1 - pbt, "pbt": pbt, "pat": pbt * .75, "pat_owners": pbt * .75, "finance": 2,
         "depreciation": 1, "share_capital": cap, "reserves": reserves, "assets": 200, "cash": 5, "paid_up": paid or cap}
    f.update(more)
    return {k: float(v) * CR if not isinstance(v, bool) else v for k, v in f.items() if v is not None}


def run(capital=10, kind="standalone", **years):
    return compute.finances({f"{y[1:]}-03-31": ({kind: f} if "revenue" in f else f) for y, f in years.items()}, capital * CR)


old = dict(share_capital=None, reserves=None, assets=None, cash=None)
near = lambda a, b: a is not None and abs(a - b) < .01

m, w = run(y2026=filing())
ok("plain year", near(m["net_worth_history"]["2026"], 70) and near(m["ebitda_history"]["2026"], 12) and not w, (m, w))
m, w = run(capital=6, y2026=filing(cap=10, paid=6))
ok("preference shares are left out", near(m["net_worth_history"]["2026"], 66) and near(m["filings"]["2026"]["preference"], 4), m)
m, w = run(capital=10, y2026=filing(cap=10, paid=7))
ok("capital from before the IPO in the notes is not a preference share", near(m["net_worth_history"]["2026"], 70), m)
m, w = run(capital=6, y2026=filing(cap=10, paid=6, reserves=67))
ok("75 crore between with and without preference shares: left open", "2026" not in m["net_worth_history"] and w, m)
m, w = run(y2026=filing(reserves=70, reserves_note=50))
ok("75 crore between with and without revaluation: left open", "2026" not in m["net_worth_history"] and w, m)
m, w = run(y2025=filing(rev=5), y2026=filing(rev=800, pbt=90))
ok("a real jump in sales is kept", near(m["revenue_history"]["2026"], 800) and not w, (m, w))
m, w = run(y2026=filing(rev=100, expenses=20))
ok("sales that do not add up are not used", "2026" not in m["revenue_history"] and "2026" not in m["ebitda_history"] and w, m)
m, w = run(y2025=filing(), y2026=filing(reserves=67))
ok("last year's figures filed again are not used", "2026" not in m["revenue_history"] and "2025" in m["revenue_history"] and w, m)
m, w = run(y2026={"consolidated": filing(rev=55, repeat=True), "standalone": filing(rev=100)})
ok("half-year figures in the full-year column are not used", "2026" not in m["revenue_history"] and w, m)
m, w = run(y2026={"consolidated": filing(rev=110, repeat=True), "standalone": filing(rev=100)})
ok("first group accounts with the year copied into the half are used", near(m["revenue_history"]["2026"], 110) and not w, m)
m, w = run(y2026={"standalone": {k: v / 1e5 for k, v in filing().items()}})
ok("a filing typed in lakhs is converted", near(m["revenue_history"]["2026"], 100) and near(m["net_worth_history"]["2026"], 70) and w, m)
m, w = run(y2025=filing(rev=90, reserves=52.5), y2024=filing(rev=80, paid=100000, **old))
ok("only the capital mistyped: sales stay, capital is repaired", near(m["revenue_history"]["2024"], 80) and near(m["paid_up_capital_history"]["2024"], 10), m)
m, w = run(y2025={"standalone": filing(rev=90)}, y2024={"consolidated": filing(rev=80, paid=1000000, **old), "standalone": filing(rev=78, paid=1000000, **old)})
ok("capital mistyped, no group accounts next year: sales stay", near(m["revenue_history"]["2024"], 80) and near(m["paid_up_capital_history"]["2024"], 10), m)
m, w = run(y2024=filing(rev=80, paid=1000000, **old))
ok("capital mistyped, nothing to compare: sales stay", near(m["revenue_history"]["2024"], 80) and not m["paid_up_capital_history"], m)
m, w = run(y2025=filing(reserves=52.5), y2024=filing(**old))
ok("net worth worked back from next year", near(m["net_worth_history"]["2024"], 55) and m["filings"]["2024"]["derived"], m)
m, w = run(y2025=filing(reserves=52.5), y2024=filing(**old, reserves_note=45.2))
ok("note confirmed by next year is used", near(m["net_worth_history"]["2024"], 55.2) and not m["filings"]["2024"]["derived"], m)
m, w = run(y2025=filing(reserves=52.5), y2024=filing(**old, reserves_note=20))
ok("note that next year contradicts: neither is used", "2024" not in m["net_worth_history"], m)
m, w = run(y2025=filing(reserves=52.5), y2024=filing(**{**old, "paid_up": 7}))
ok("new shares without reported money: unknown", "2024" not in m["net_worth_history"], m)
m, w = run(y2025=filing(reserves=52.5, issued=20), y2024=filing(**{**old, "paid_up": 7}))
ok("new shares with reported money", near(m["net_worth_history"]["2024"], 35), m)
m, w = run(y2025=filing(cap=10, reserves=1), y2024=filing(**old))
ok("worked back close to the limit: unknown", "2024" not in m["net_worth_history"], m)
m, w = run(y2026={"consolidated": filing(rev=150), "standalone": filing(rev=100)}, y2025={"standalone": filing(rev=90)})
ok("group accounts first, else single company", near(m["revenue_history"]["2026"], 150) and m["filings"]["2025"]["kind"] == "standalone", m)

for day, filed, want in (("2026-12-22", ["2025"], 2026), ("2027-04-20", ["2026"], 2026), ("2027-04-20", ["2026", "2027"], 2027), ("2027-06-14", ["2026"], 2026),
                         ("2027-06-15", ["2026"], 2027), ("2027-01-05", [], 2026), ("2027-03-31", ["2026"], 2026)):
    got = compute.last_year(date.fromisoformat(day), filed)
    ok(f"last financial year on {day} with {filed}", got == want, got)
for day, want in (("2026-12-22", "2026-09-30"), ("2026-10-20", "2026-03-31"), ("2026-10-30", "2026-09-30"), ("2027-04-10", "2026-09-30")):
    ok(f"pattern due on {day}", compute.last_pattern(date.fromisoformat(day)).isoformat() == want)

cases = [{"fy": 2026, "revenue_history": {"2025": 500}, "net_worth_history": {"2025": 90}, "tangible_assets_history": {"2023": 9, "2025": 9, "2026": 9},
          "monetary_pct_history": {"2023": 5, "2025": 5, "2026": 5}, "ebitda_history": {"2023": 5, "2025": 5, "2026": 5}},
         {"fy": 2026, "revenue_history": {"2024": 500, "2025": 500, "2026": 500}, "net_worth_history": {"2024": 5, "2025": 90, "2026": 90},
          "tangible_assets_history": {"2024": 9, "2025": 9, "2026": 9}, "monetary_pct_history": {"2024": 5, "2025": 5, "2026": 5},
          "ebitda_history": {"2024": 5, "2025": 5, "2026": 5}}]
out = json.loads(subprocess.run(["node", str(ROOT / "tests" / "run_rules.mjs")], input=json.dumps(cases), capture_output=True, text=True,
                                encoding="utf-8", check=True).stdout)
gap, full = ({r[0]: r[1] for route in o.values() for r in route["rows"]} for o in out)
for rid in ("nse_3", "nse_8", "nso_5", "bsd_3", "bsd_5", "nse_4", "bse_5", "bse_6"):
    ok(f"{rid}: a missing year is never replaced by an older one", gap[rid] == "MANUAL", gap[rid])
    ok(f"{rid}: passes with all years", full[rid] == "PASS", full[rid])

D = date.fromisoformat
today = D("2026-12-22")
lists = {"from": "2026-08-01", "until": "2026-12-22", "now": {"A": ["ESM Stage I"], "I": ["Insolvency and Bankruptcy Code (IBC) - Receipt"]},
         "last_seen": {"A": "2026-12-22", "B": "2026-11-30", "C": "2026-10-01"}}
for name, args, want in (
        ("on a surveillance list today", (None, today, lists, ("A",)), "listed"), ("left the list 3 weeks ago", (None, today, lists, ("B",)), "listed"),
        ("left the list long ago", (None, today, lists, ("C",)), "clear"), ("never on a list", (None, today, lists, ("Z",)), "clear"),
        ("in trade-to-trade today", (today, today, lists, ("Z",)), "t2t"), ("left trade-to-trade 1 month ago", (D("2026-11-20"), today, lists, ("Z",)), "t2t"),
        ("left trade-to-trade 2 months ago", (D("2026-10-22"), today, lists, ("Z",)), "clear"),
        ("our records are too young", (None, today, {**lists, "from": "2026-12-01"}, ("Z",)), "open"),
        ("lists have stopped", (None, today, {**lists, "until": "2026-12-01"}, ("A",)), None), ("BSE share, no lists", (None, today, {}, ()), None)):
    got = compute.watched(*args)
    ok(name, (got and got["state"]) == want, got)
ok("insolvency mark", compute.insolvency(lists, ("I",), today)["status"] == "FAIL" and compute.insolvency(lists, ("A",), today) is None)
ok("two months later at a month's end", str(compute.months_later(D("2026-12-31"), 2)) == "2027-02-28")
for n, day, want in ((0, "2026-09-30", "PASS"), (2, "2026-09-30", "MANUAL"), (0, "2026-03-31", None)):
    got = compute.complaints_open({"open": n, "date": day}, today)
    ok(f"{n} complaints open on {day}", (got and got["status"]) == want, got)
start = {"date": "2023-05-10", "shares": 100, "promoter_shares": 70}
bonus = [{"ex": "2025-01-10", "factor": 2.0, "text": "BONUS 1:1"}, {"ex": "2025-01-10", "factor": 2.0, "text": "Bonus 1:1"}]
now = lambda shares, mine: {"date": "2026-09-30", "shares": shares, "promoter_shares": mine}
for name, args, want in (("promoters kept their shares through a bonus", (start, now(210, 140), bonus, 1, today), 100), ("promoters sold most", (start, now(210, 60), bonus, 1, today), 42.86),
                         ("a bonus after the last pattern", (start, now(100, 70), bonus, 2, today), 100), ("bonus not visible in the share count", (start, now(105, 70), bonus, 1, today), None),
                         ("no first pattern", ({"date": None}, now(100, 70), [], 1, today), None)):
    got = compute.promoters_since(*args)
    ok(name, (got and got["value"]) == want, got)
def answers(state):
    case = {"fy": 2026, "official": {"watch": {"state": state, "shown": "x", "from": "y"}, "complaints": {"status": "PASS", "shown": "None", "from": "y"},
                                     "listing_day": {"status": "PASS", "shown": "90%", "from": "y"}}}
    out = json.loads(subprocess.run(["node", str(ROOT / "tests" / "run_rules.mjs")], input=json.dumps([case]), capture_output=True, text=True,
                                    encoding="utf-8", check=True).stdout)[0]
    return {r[0]: r[1] for route in out.values() for r in route["rows"]}


# The circulars differ: BSE counts surveillance lists, NSE speaks of action "by other exchanges".
for state, want in (("listed", ["MANUAL", "FAIL", "FAIL", "FAIL", "FAIL"]), ("t2t", ["MANUAL", "FAIL", "MANUAL", "MANUAL", "MANUAL"]),
                    ("open", ["MANUAL"] * 5), ("clear", ["PASS", "PASS", "PASS", "PASS", "MANUAL"])):
    rows = answers(state)
    got = [rows[i] for i in ("nse_15", "nso_13", "bsd_11", "bse_14c", "bse_14")]
    ok(f"surveillance '{state}' on the four routes", got == want, got)
ok("complaints and listing day reach the rules", [rows[i] for i in ("nse_13", "bse_15", "nse_9", "nse_10")] == ["PASS", "PASS", "PASS", "MANUAL"], rows)

# Gaps filled from Screener when a page is opened (site/company.js).
js = """
import { gaps, filled, bseFigures } from "./site/company.js";
const s = { found: true, revenue: { 2020: 5, 2024: 80, 2025: 90, 2026: 100 }, ebitda: { 2024: 7 }, pat: {}, networth: { 2024: 40, 2026: 99 }, capital: 12.5, promoter: 55.1, holders: 700, face: 10, date: "2026-12-23" };
const c = (x) => ({ symbol: "A", fy: 2026, revenue_history: { 2025: 90.2 }, ebitda_history: {}, pat_history: {}, net_worth_history: {}, filings: { 2026: {} }, ...x });
const a = filled(c(), s), b = filled(c({ warnings: ["the last two shareholding patterns do not agree"] }), s);
console.log(JSON.stringify({
  "only gaps of the last 3 years": JSON.stringify(a.revenue_history) === '{"2024":80,"2025":90.2}' && JSON.stringify(a.net_worth_history) === '{"2024":40}' && a.paid_up_capital_cr === 12.5 && a.public_shareholders === undefined,
  "named as the source": a.warnings.at(-1).startsWith("from Screener.in"),
  "a doubt is not overruled": b.paid_up_capital_cr === undefined,
  "another company is refused": filled(c({ revenue_history: { 2025: 300 } }), s) === null,
  "nothing found": filled(c(), { found: false }) === null && filled(c(), null) === null && bseFigures(null, 5) === null,
  "BSE figures": bseFigures(s, 50).shares === 12500000 && bseFigures(s, 50).holders === 700 && bseFigures(s, 50).revenue[2026] === undefined,
  "BSE: rounded capital near a market cap limit": bseFigures({ ...s, capital: 11 }, 90).shares === undefined,
  "BSE: holders just above a limit": bseFigures({ ...s, holders: 1010 }, 50).holders === undefined,
}));"""
for name, good in json.loads(subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=True).stdout).items():
    ok(f"Screener: {name}", good)

print(f"{sum(checks)} of {len(checks)} passed")
sys.exit(not all(checks))
