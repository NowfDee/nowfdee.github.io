"""Last step of the daily update, after publishing: turns the run red (GitHub then sends a mail) when a source has gone quiet."""
import json
import sys
from datetime import date
from pathlib import Path

run = json.loads((Path(__file__).resolve().parent.parent / "data" / "last_run.json").read_text("utf-8"))
quiet = [f"{name}: last answer {day or 'never'}" for name, day in run.get("worked", {}).items()
         if not day or (date.today() - date.fromisoformat(day)).days > 10]
print("\n".join(quiet) or "every source has answered in the last 10 days")
sys.exit(bool(quiet))
