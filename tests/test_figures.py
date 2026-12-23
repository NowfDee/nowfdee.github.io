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

print(f"{sum(checks)} of {len(checks)} passed")
sys.exit(not all(checks))
