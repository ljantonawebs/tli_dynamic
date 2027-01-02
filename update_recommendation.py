#!/usr/bin/env python3
"""
update_recommendation.py

Merges ONE newly-extracted stock recommendation into data.json.
Called by the Cowork scheduled task once per parsed email / ticker.

Usage:
    python3 update_recommendation.py --file entry.json
    # or
    python3 update_recommendation.py --json '{"sym": "AAPL", ...}'

entry.json / --json must contain at minimum:
    sym, company, category, wave, entry, target, analyst, analystTarget,
    summary, collections (list), levels (list of {label, value})

Sell-side fields (used by sell.html, optional but set them on every email):
    holderAction  "sell" | "trim" | "hold" | null - only what TLI explicitly
                  tells HOLDERS to do. null when the email does not say.
    holderNote    one short sentence of context for holderAction, own words
    invalidBelow  number | null - key support: below it TLI's Bear Case starts
                  or the wave count is invalid (STOP LOSS). Omit it to keep the old value.
    holdAbove     number | null - the support TLI wants to hold, above
                  invalidBelow. Losing it is a warning, not a sell call. Omit
                  it to keep the old value.
    currency      listing currency of the TLI levels, default USD

`category` is one of:
    "Buy Zone"               - price sitting in the named accumulation range
                                (0.5-0.618 Fib, 200 WMA, "load the boat" range),
                                or an explicit BUY ALERT sent. Buy or add here.
    "Watchlist"               - setup identified but unconfirmed; waiting for
                                support confirmation. No action, don't chase.
    "Bull Case"               - support confirmed or First Target broken;
                                riding toward the Wave 3/5 Fib targets. Hold,
                                add on healthy pullbacks.
    "At Target / Invalidated" - approaching the 1.618/3.618 Fib targets (trim,
                                take profits), or a key support broke / bearish
                                pattern formed (thesis invalidated - reduce or
                                step back to Watchlist).

The script:
  - looks up any existing record for `sym`
  - if the category changed, moves the old category into `prevCategory`
    (this is what draws the amber "category changed" highlight on the dashboard)
  - computes `appr` (appreciation potential %) from entry/target if not given
  - derives `categoryClass`, `waveClass`, `analystClass`, `recClass`, `rec`
  - inserts/updates the asset in data.json and updates data.json's
    meta.lastUpdated timestamp
  - never touches index.html — the dashboard is 100% data-driven

Exit code 0 on success, 1 on validation failure (nothing is written on failure).
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

DATA_PATH = Path(__file__).parent / "data.json"

CATEGORY_TO_CLASS = {
    "Buy Zone": "badge-buy-zone",
    "Watchlist": "badge-watchlist",
    "Bull Case": "badge-bull-case",
    "At Target / Invalidated": "badge-at-target",
}

WAVE_CLASS_HINTS = [
    (re.compile(r"wave\s*[3]", re.I), "wave-impulse"),
    (re.compile(r"wave\s*[124]|abc|correct", re.I), "wave-correct"),
    (re.compile(r"top|5\b", re.I), "wave-top"),
]

ANALYST_TO_CLASS = {
    "Strong Buy": "analyst-strong-buy",
    "Buy": "analyst-buy",
    "Moderate Buy": "analyst-mod-buy",
    "Hold": "analyst-hold",
    "Bullish": "analyst-bullish",
}

YF_SYMBOL_OVERRIDE = {"BTC": "BTC-USD"}
DISPLAY_SYMBOL_OVERRIDE = {"RYCEY": "RR"}

REQUIRED_FIELDS = ["sym", "company", "category", "wave", "entry", "analyst", "summary"]


def parse_price(s):
    """Pull the first dollar-ish number out of a free-text price string."""
    if not s:
        return None
    m = re.search(r"\$?([\d,]+(?:\.\d+)?)", s)
    if not m:
        return None
    return float(m.group(1).replace(",", ""))


def compute_appr(entry, target):
    e, t = parse_price(entry), parse_price(target)
    if e is None or t is None or e == 0:
        return None
    return f"{'+' if t >= e else ''}{round((t - e) / e * 100)}%"


def wave_class_for(wave_text):
    for pattern, cls in WAVE_CLASS_HINTS:
        if pattern.search(wave_text or ""):
            return cls
    return "wave-correct"


def rec_for(category, analyst):
    is_buy_zone = category == "Buy Zone"
    analyst_ok = analyst in ("Strong Buy", "Buy", "Bullish")
    if is_buy_zone and analyst_ok:
        return "rec-buy", "BUY"
    return "rec-wait", "WAIT"


def check_sell_fields(entry):
    """Return an error message, or None. Bad sell data must never be merged."""
    if entry.get("holderAction") not in (None, "sell", "trim", "hold"):
        return "holderAction must be sell, trim, hold or null"
    for f in ("invalidBelow", "holdAbove"):
        level = entry.get(f)
        if level is not None and (isinstance(level, bool) or not isinstance(level, (int, float)) or level <= 0):
            return f"{f} must be a positive number or null"
    return None


def load_data():
    if not DATA_PATH.exists():
        return {
            "meta": {
                "title": "The Long Investor — Asset Recommendations Dashboard",
                "subtitle": "Elliott Wave analysis from TLI emails (last 30 days) · Assets & collections parsed from email subjects ($TICKER - COLLECTION) · Click any ticker for full TLI summary",
                "analysisDate": datetime.now().strftime("%B %-d, %Y"),
                "lastUpdated": datetime.now(timezone.utc).isoformat(),
            },
            "collections": {},
            "collectionStyles": {
                "Top 10": "background:#052e2b;color:#5eead4;border:1px solid #0d9488",
                "Top 20": "background:#1c3a5e;color:#93c5fd;border:1px solid #2563eb",
                "Watchlist": "background:#2a1a00;color:#fbbf24;border:1px solid #b45309",
                "Safe Haven": "background:#071f12;color:#4ade80;border:1px solid #166534",
            },
            "assets": [],
        }
    return json.loads(DATA_PATH.read_text(encoding="utf-8"))


def save_data(data):
    data["meta"]["lastUpdated"] = datetime.now(timezone.utc).isoformat()
    data["meta"]["analysisDate"] = datetime.now(timezone.utc).strftime("%B %-d, %Y")
    DATA_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def merge_entry(data, entry):
    missing = [f for f in REQUIRED_FIELDS if not entry.get(f)]
    if missing:
        print(f"ERROR: entry is missing required fields: {missing}", file=sys.stderr)
        sys.exit(1)

    problem = check_sell_fields(entry)
    if problem:
        print(f"ERROR: {problem}", file=sys.stderr)
        sys.exit(1)

    sym = entry["sym"].upper().strip()
    entry["sym"] = sym

    existing = next((a for a in data["assets"] if a["sym"] == sym), None)
    prev_category = existing["category"] if existing else None

    entry.setdefault("target", existing.get("target") if existing else None)
    # holderAction is NOT carried over: old advice must not outlive a new email
    for f in ("invalidBelow", "holdAbove", "currency"):
        if existing and existing.get(f) is not None:
            entry.setdefault(f, existing[f])
    # keep live-price / analyst-source fields written by update_market_data.py
    for f in ("livePrice", "livePriceSource", "livePriceAsOf", "analystSource", "analystAsOf"):
        if existing and existing.get(f) is not None:
            entry.setdefault(f, existing[f])
    if entry.get("livePrice") and "appr" not in entry:
        from update_market_data import compute_live_appr
        entry["appr"], entry["apprBasis"] = compute_live_appr(entry)
    entry.setdefault("appr", compute_appr(entry.get("entry"), entry.get("target")))
    entry.setdefault("analystTarget", existing.get("analystTarget") if existing else None)
    entry.setdefault("levels", existing.get("levels", []) if existing else [])
    entry.setdefault("collections", existing.get("collections", []) if existing else [])

    entry["categoryClass"] = CATEGORY_TO_CLASS.get(entry["category"], "badge-watchlist")
    entry["waveClass"] = wave_class_for(entry["wave"])
    entry["analystClass"] = ANALYST_TO_CLASS.get(entry["analyst"], "analyst-none")
    entry["recClass"], entry["rec"] = rec_for(entry["category"], entry["analyst"])
    entry["prevCategory"] = prev_category if (prev_category and prev_category != entry["category"]) else None
    entry["yfSymbol"] = YF_SYMBOL_OVERRIDE.get(sym, sym)
    entry["displaySym"] = DISPLAY_SYMBOL_OVERRIDE.get(sym, sym)
    entry["lastUpdated"] = datetime.now(timezone.utc).isoformat()

    # update the collections index too, so new collections mentioned in the
    # email (e.g. "$AAPL - Top 10") show up as clickable badges immediately
    for col in entry["collections"]:
        data["collections"].setdefault(col, [])
        if sym not in data["collections"][col]:
            data["collections"][col].append(sym)
        data["collectionStyles"].setdefault(
            col, "background:#1e2433;color:#94a3b8;border:1px solid #2d3748"
        )

    if existing:
        data["assets"][data["assets"].index(existing)] = entry
    else:
        data["assets"].append(entry)

    return entry


def main():
    ap = argparse.ArgumentParser()
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--file", help="path to a JSON file containing one entry")
    src.add_argument("--json", help="a JSON string containing one entry")
    args = ap.parse_args()

    entry = json.loads(Path(args.file).read_text()) if args.file else json.loads(args.json)
    data = load_data()
    merged = merge_entry(data, entry)
    save_data(data)
    print(f"OK: {merged['sym']} → category={merged['category']}"
          + (f" (was {merged['prevCategory']})" if merged["prevCategory"] else "")
          + f", rec={merged['rec']}")


if __name__ == "__main__":
    main()
