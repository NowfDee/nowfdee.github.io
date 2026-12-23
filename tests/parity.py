"""Compare the website's rules with the desktop app's own check functions, rule by rule.

    python tests/parity.py D:/SME_Analyzer/SME        (folder that holds app.py)
"""
import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, sys.argv[1])
sys.dont_write_bytecode = True
import app  # noqa: E402  the desktop app

EDGES = {"paid_up_capital_cr": [10, 9.999, 10.001], "avg_mcap_3m_nse_cr": [100, 99.99, 25, 24.99, 3000], "avg_mcap_3m_cr": [100, 99.99],
         "avg_mcap_6m_cr": [1000, 999.9, 5000], "liq_pct_shares": [5, 4.99, 60], "liq_pct_days": [80, 79.9, 100], "liq_avg_turnover_lakh": [10, 9.99, 90],
         "liq_min_turnover_lakh": [5, 4.99, 30], "total_trades": [6300, 6299, 50000, 0], "min_trades": [25, 24, 90], "listed_years": [3, 2.99, 6],
         "public_shareholders": [500, 499, 1000, 999], "promoter_holding_pct": [20, 19.99, 70]}
HIST = {"revenue_history": [100, 99.99, 100.01, 400], "ebitda_history": [0, 0.01, -2, 1, 0.99, 10, 9.99, 15, 25], "pat_history": [0, 0.01, -1, 8],
        "net_worth_history": [75, 74.99, 1, 0.99, 200], "tangible_assets_history": [3, 2.99, 90], "monetary_pct_history": [50, 50.01, 10]}


def synthetic(n):
    rnd = random.Random(11)
    out = []
    for _ in range(n):
        d = {k: rnd.choice(v) for k, v in EDGES.items() if rnd.random() > 0.07}
        for k, v in HIST.items():
            years = ["2022", "2023", "2024", "2025", "2026"][rnd.choice([0, 1, 2, 2, 2, 3, 4]):]
            d[k] = {y: rnd.choice(v) for y in years if rnd.random() > 0.04}
        d.update(liq_total_days=126, liq_traded_days=120, liq_from="2026-06-23", data_until="2026-12-22", first_trade_date="2022-01-03")
        out.append(d)
    return out


def exe(d):
    x = {**d, "rounded_cr": False, "bse_local_total_trades": d.get("total_trades"), "bse_local_min_trades": d.get("min_trades")}
    return {"NSE>NSE": app.check_nse({**x, "nse_route": "own_sme"}), "BSE>NSE": app.check_nse_other_sme(x),
            "NSE>BSE": app.check_bse({**x, "bse_case": "direct"}), "BSE>BSE": app.check_bse({**x, "bse_case": "sme"})}


def main():
    cases = synthetic(5000)
    facts = ROOT / "build" / "facts.json"
    real = list(json.loads(facts.read_text("utf-8"))["nse"].values()) if facts.exists() else []
    # The desktop app has no official lists ("official") and no "fy": it uses the newest years it has. tests/test_figures.py checks the website's stricter way.
    cases += [{k: v for k, v in d.items() if k not in ("fy", "official")} for d in real]
    web = json.loads(subprocess.run(["node", str(ROOT / "tests" / "run_rules.mjs")], input=json.dumps(cases), capture_output=True,
                                    text=True, encoding="utf-8", check=True).stdout)
    compared, wrong = 0, []
    for d, w in zip(cases, web):
        for route, rows in exe(d).items():
            mine = {r[0]: r for r in w[route]["rows"]}
            if set(mine) != {r["id"] for r in rows}:
                wrong.append((route, "different rules", set(mine) ^ {r["id"] for r in rows}))
                continue
            for r in rows:
                m = mine[r["id"]]
                a = [r["status"], r["required"], r["parent"], r["option"], r.get("a_status"), r.get("b_status")]
                b = [m[1], m[2], m[4], m[5], m[7], m[8]]
                same_value = r["actual"] is None and m[3] is None or (r["actual"] is not None and m[3] is not None and abs(r["actual"] - m[3]) < 1e-6)
                compared += 1
                if a != b or not same_value:
                    wrong.append((d.get("symbol"), route, r["id"], a, b, r["actual"], m[3]))
    print(f"{len(cases)} cases ({len(real)} real companies), {compared:,} rule results compared, {len(wrong)} different")
    for x in wrong[:15]:
        print("  ", x)
    sys.exit(bool(wrong))


main()
