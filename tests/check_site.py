"""Stops a broken site from being published: the last good version then stays online."""
import json
import re
import sys
from urllib.parse import unquote
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
facts = json.loads((ROOT / "build" / "facts.json").read_text("utf-8"))["nse"]
bad = []


def need(ok, text):
    if not ok:
        bad.append(text)


def share(key):
    return sum(bool(d.get(key)) for d in facts.values()) / len(facts)


for key, least in {"avg_mcap_3m_nse_cr": .9, "public_shareholders": .9, "promoter_holding_pct": .9, "revenue_history": .85,
                   "ebitda_history": .85, "net_worth_history": .85, "listed_years": .9, "total_trades": .85}.items():
    need(share(key) >= least, f"only {share(key):.0%} of companies have {key}")
old = [d for d in facts.values() if (d.get("listed_years") or 0) >= 3]
full = sum(len(d["ebitda_history"]) >= 3 for d in old) / max(len(old), 1)
need(full >= .7, f"only {full:.0%} of the companies listed for 3 years have 3 years of results")
until = date.fromisoformat(next(iter(facts.values()))["data_until"])
need((date.today() - until).days <= 8, f"prices stop at {until}")

pages = list(DIST.rglob("*.html"))
need(len(pages) >= len(facts) + 5, f"only {len(pages)} pages")
files = {p.relative_to(DIST).as_posix() for p in DIST.rglob("*") if p.is_file()}
for p in pages:
    text = p.read_text("utf-8")
    # Whole words only, and "Infinity" only as a number: a company may be called Infinity.
    wrong = re.search(r">[^<]*(\bundefined\b|\bNaN\b|\[object|₹-?Infinity|Infinity (?:Cr|%)|\bnull\b)", text)
    need(not wrong, f"'{wrong and wrong.group(1)}' shown on {p.relative_to(DIST)}")
    if p.name == "404.html":
        continue
    for link in re.findall(r'(?:href|src)="([^"#?]+)', text):
        if re.match(r"https?:|mailto:", link):
            continue
        target = (p.parent / unquote(link)).resolve()
        rel = target.relative_to(DIST.resolve()).as_posix() if target.is_relative_to(DIST.resolve()) else "outside"
        need(rel in files or (rel + "/index.html").lstrip("./") in files or rel == ".", f"broken link {link} on {p.relative_to(DIST)}")

print(f"{len(pages)} pages checked, {len(bad)} problem(s)")
for b in bad[:20]:
    print("  -", b)
sys.exit(bool(bad))
