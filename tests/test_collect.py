"""Runs the collector on a copy of the data against a pretend NSE that is down, half down or cut short.

    python tests/test_collect.py
"""
import json
import shutil
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "collect"))
import collect  # noqa: E402
import nse  # noqa: E402

now = datetime.now()
recent = f"{now - timedelta(3):%d-%b-%Y}"
XML = "https://x/{}.xml"
FILING = {"qe_Date": "31-MAR-2026", "consolidated": "Standalone", "type": "Integrated Filing- Financials",
          "creation_Date": recent, "broadcast_Date": recent, "ixbrl": None}
GOOD = {"end": "2026-03-31", "revenue": 5.0, "share_capital": 1.0, "reserves": 1.0}
checks = []


def ok(name, value):
    checks.append(bool(value))
    print("pass" if value else "FAIL", "|", name)


def run(data, get, api, args=()):
    collect.DATA, collect.problems[:] = data, []
    nse.get, nse.api = get, api
    collect.xbrl.annual = lambda text: dict(GOOD) if "good" in text else None
    sys.argv = ["collect.py", *args]
    collect.log = lambda *a: None
    collect.main()
    return {p.name: json.loads(p.read_text("utf-8")) for p in data.glob("*.json")}


def down(*a, **k):
    raise OSError("NSE is down")


with tempfile.TemporaryDirectory() as t:
    data = Path(t) / "data"
    shutil.copytree(ROOT / "data", data, ignore=shutil.ignore_patterns("*.tmp"))
    before = {p.relative_to(data): p.read_bytes() for p in data.rglob("*") if p.is_file()}
    out = run(data, down, down)
    after = {p.relative_to(data): p.read_bytes() for p in data.rglob("*") if p.is_file()}
    kept = [n for n in before if n.name != "last_run.json" and n.parent.name not in ("nse", "bse")]
    ok("everything down: run still ends normally and reports it", len(out["last_run.json"]["problems"]) >= 4)
    ok("everything down: no company data changed", all(json.loads(before[n]) == json.loads(after[n]) for n in kept if n.name != "holdings.json"))
    ok("everything down: no price file lost or damaged", all(after[n] == before[n] for n in after if n in before and n.suffix == ".csv"))

    syms = list(out["companies.json"])[:4]
    for s in syms:
        out["results.json"].pop(s, None)
    (data / "results.json").write_text(json.dumps(out["results.json"]), "utf-8")
    rows = [{**FILING, "symbol": s, "xbrl": XML.format(s)} for s in syms]

    def api(path, **k):
        return rows if path == "integrated-filing-results" else down()

    def half(url, **k):
        name = url.split("/")[-1][:-4]
        if name == syms[0]:
            return b"<xbrl>good"
        if name == syms[1]:
            raise OSError("timed out")
        if name == syms[2]:
            raise nse.NotFound(url)
        if name == syms[3]:
            return b"<xbrl>no full year in this one"
        down()

    out = run(data, half, api)
    ok("half down: readable filing is stored", out["results.json"].get(syms[0]))
    ok("half down: timed-out filing is not marked as done", XML.format(syms[1]) not in out["no_year.json"])
    ok("half down: new filing without its file yet is not marked as done", XML.format(syms[2]) not in out["no_year.json"])
    ok("half down: filing without a full year is marked, so it is opened once", XML.format(syms[3]) in out["no_year.json"])
    out = run(data, lambda url, **k: b"<xbrl>good" if "x/" in url else down(), api)
    ok("next run repairs both", out["results.json"].get(syms[1]) and out["results.json"].get(syms[2]))
    ok("next run does not open the finished one again", syms[3] not in out["results.json"])

    names = b"SYMBOL,NAME_OF_COMPANY,SERIES,DATE_OF_LISTING,PAID_UP_VALUE,ISIN_NUMBER,FACE_VALUE\n"
    full_list = len(out["companies.json"])
    out = run(data, lambda url, **k: names + b"AAA,A Ltd,SM,01-Jan-2024,1,INE,10\n" if "SME_EQUITY" in url else down(), down)
    ok("cut-short company list is refused", len(out["companies.json"]) == full_list)

print(f"{sum(checks)} of {len(checks)} passed")
sys.exit(not all(checks))
