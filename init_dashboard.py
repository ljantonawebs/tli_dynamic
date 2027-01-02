#!/usr/bin/env python3
"""
init_dashboard.py

Turns a copy of this repository into an empty dashboard for a new owner:
  - data.json       reset, no assets
  - config.json     reset to defaults
  - holdings files  removed (the previous owner's key and encrypted positions)

Usage:
    python3 init_dashboard.py --yes [--title "My TLI Dashboard"]
                              [--query "from:thelonginvestor@creator.patreon.com"]

Run it once, in YOUR copy. It deletes the data that is there.
"""
import argparse
import json
from pathlib import Path

import update_recommendation as ur

ROOT = Path(__file__).resolve().parent
DEFAULT_QUERY = "from:thelonginvestor@creator.patreon.com"


def default_config(title, query):
    return {
        "title": title,
        "recencyWeeks": 3,
        "email": {"query": query, "processedLabel": "tli-processed", "firstRunDays": 30},
        "sell": {"targetProximityPct": 3, "staleWeeks": 6, "symbolAliases": {}},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--yes", action="store_true", help="confirm that existing data may be deleted")
    ap.add_argument("--title", default="The Long Investor — Asset Recommendations")
    ap.add_argument("--query", default=DEFAULT_QUERY, help="Gmail search that finds the TLI emails")
    args = ap.parse_args()
    if not args.yes:
        ap.error("this deletes the current dashboard data; pass --yes to confirm")

    ur.DATA_PATH.unlink(missing_ok=True)
    ur.save_data(ur.load_data())
    (ROOT / "config.json").write_text(
        json.dumps(default_config(args.title, args.query), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    for name in ("holdings-key.json", "holdings.enc.json"):
        (ROOT / name).unlink(missing_ok=True)
    print("OK: empty dashboard ready. Continue with SETUP.md.")


if __name__ == "__main__":
    main()
