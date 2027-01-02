# TLI dashboard

A daily dashboard built from The Long Investor (TLI) emails and an Interactive
Brokers account.

- **Buy side** (`index.html`): every asset TLI covers, with stage, entry, target
  and a BUY / WAIT call
- **Sell side** (`sell.html`): the owner's IBKR holdings, with a STOP LOSS / SELL / HOLD call
  based on the TLI view. Positions are encrypted, so only the owner's passphrase
  opens them.

A Claude scheduled task updates the data once a day. There is no server.

Want your own? Follow [SETUP.md](SETUP.md).

| File | Role |
|---|---|
| `config.json`, `data.json`, `holdings-key.json`, `holdings.enc.json` | The owner's settings and data |
| `ROUTINE.md`, `SOURCES.md`, `SCHEDULE_PROMPT.md` | Instructions for the scheduled task |
| `update_recommendation.py`, `update_market_data.py`, `update_holdings.mjs` | Merge emails, prices and holdings |
| `holdings-core.mjs` | Sell/hold rules and encryption |
| `init_dashboard.py` | Resets a copy for a new owner |

Tests: `node --test tests/*.mjs`

For informational purposes only. Not financial advice.
