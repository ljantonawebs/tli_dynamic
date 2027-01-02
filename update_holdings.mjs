#!/usr/bin/env node
/*
update_holdings.mjs

Encrypts the current IBKR positions into holdings.enc.json for sell.html and
prints the sell/hold calls. No dependencies, needs Node 20+.

    node update_holdings.mjs --file /tmp/positions.json [--allow-empty]

positions.json (keep it OUTSIDE the repo, it is the plain-text portfolio):
    {
      "asOf": "2027-01-02T12:00:00Z",
      "positions": [
        { "symbol": "PFE", "name": "Pfizer Inc", "assetClass": "STK",
          "currency": "USD", "quantity": 100, "avgCost": 27.1, "marketPrice": 28.4 }
      ]
    }
assetClass: STK, ETF, CRYPTO, FUND, OPT, FUT, BOND, CASH. avgCost and
marketPrice are per share in `currency`, or null when IBKR returns none.
Never include account numbers.

Exit codes: 0 written, 1 invalid input, 3 sell side not set up yet (no
holdings-key.json). Nothing is written unless the exit code is 0.
*/
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRows, sealHoldings, validateHoldings } from './holdings-core.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const read = f => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const fail = (code, msg) => { console.error(msg); process.exit(code); };

const args = process.argv.slice(2);
const i = args.indexOf('--file');
if (i < 0 || !args[i + 1]) fail(1, 'ERROR: pass --file positions.json');
const file = resolve(args[i + 1]);
if (file.startsWith(ROOT + sep)) fail(1, 'ERROR: keep the plain-text positions file outside the repo');
if (!existsSync(join(ROOT, 'holdings-key.json'))) {
  fail(3, 'NOT SET UP: no holdings-key.json. The owner has to open sell.html once and choose a passphrase.');
}

const raw = JSON.parse(readFileSync(file, 'utf8'));
const errors = validateHoldings(raw);
if (errors.length) fail(1, 'ERROR: ' + errors.join('; '));
if (!raw.positions.length && !args.includes('--allow-empty')) {
  fail(1, 'ERROR: no positions. Pass --allow-empty only if IBKR confirmed that the account holds nothing.');
}
// Keep only the known fields, so nothing else (an account number) slips in.
const holdings = {
  asOf: raw.asOf,
  positions: raw.positions.map(p => ({
    symbol: p.symbol, name: p.name || '', assetClass: p.assetClass || 'STK', currency: p.currency,
    quantity: p.quantity, avgCost: p.avgCost ?? null, marketPrice: p.marketPrice ?? null,
  })),
};

const sealed = await sealHoldings(holdings, read('holdings-key.json'));
writeFileSync(join(ROOT, 'holdings.enc.json'), JSON.stringify(sealed, null, 2) + '\n');

const rows = buildRows(holdings, read('data.json'), existsSync(join(ROOT, 'config.json')) ? read('config.json') : {});
const count = r => rows.filter(x => x.rec === r).length;
console.log(`OK: sealed ${rows.length} positions. STOP LOSS ${count('STOP LOSS')}, SELL ${count('SELL')}, HOLD ${count('HOLD')}, NO VIEW ${count('NO VIEW')}, support lost ${rows.filter(x => x.warning).length}`);
console.log('PRIVATE, for the notification only (never in a commit message):');
rows.forEach(r => console.log(`  ${r.rec.padEnd(9)} ${r.pos.symbol}: ${r.why}${r.warning ? ' ' + r.warning : ''}${r.oldView ? ' [old TLI view]' : ''}`));
