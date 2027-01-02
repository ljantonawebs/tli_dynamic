import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '../holdings-core.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const NOW = Date.parse('2027-01-02T12:00:00Z');
const pos = (o = {}) => ({ symbol: 'X', assetClass: 'STK', currency: 'USD', quantity: 10, avgCost: 50, marketPrice: 100, ...o });
const asset = (o = {}) => ({ sym: 'X', category: 'Bull Case', target: '$200 (Wave 5)', lastUpdated: '2027-01-01T00:00:00Z', ...o });
const call = (a, price = 100, p = pos()) => core.signal(p, a, price, {}, NOW);

test('sell triggers', () => {
  const cases = [
    [asset(), 100, 'HOLD', 'hold'],
    [asset({ category: 'Watchlist' }), 100, 'HOLD', 'hold'],
    [asset(), 194, 'SELL', 'profit'],
    [asset(), 193, 'HOLD', 'hold'],
    [asset({ invalidBelow: 110 }), 100, 'STOP LOSS', 'stop'],
    [asset({ invalidBelow: 110, holderAction: 'hold' }), 100, 'STOP LOSS', 'stop'],
    [asset({ invalidBelow: 110, holderAction: 'sell' }), 100, 'SELL', 'exit'],
    [asset({ invalidBelow: 100 }), 100, 'HOLD', 'hold'],
    [asset({ holderAction: 'trim' }), 100, 'SELL', 'trim'],
    [asset({ holderAction: 'sell' }), 100, 'SELL', 'exit'],
    [asset({ category: 'At Target / Invalidated' }), 100, 'SELL', 'reduce'],
    [asset({ category: 'At Target / Invalidated', holderAction: 'hold' }), 100, 'HOLD', 'hold'],
    // targets in another unit, or downside levels, are not profit targets
    [asset({ target: '$8 (1.618 Fib)' }), 32, 'HOLD', 'hold'],
    [asset({ target: '$95 (downside)' }), 100, 'HOLD', 'hold'],
    [asset({ invalidBelow: 110 }), null, 'HOLD', 'hold'],
    [null, null, 'NO VIEW', 'none'],
  ];
  for (const [a, p, rec, kind] of cases) {
    const r = call(a, p);
    assert.deepEqual([r.rec, r.kind], [rec, kind], JSON.stringify([a, p]));
  }
});

test('support lost is a warning on a HOLD, listed first', () => {
  assert.match(call(asset({ holdAbove: 110 })).warning, /below the 110 level/);
  assert.equal(call(asset({ holdAbove: 110 })).rec, 'HOLD');
  assert.equal(call(asset({ holdAbove: 100 })).warning, null);
  assert.equal(call(asset({ holdAbove: 110 }), null).warning, null);
  assert.equal(call(asset({ holdAbove: 120, invalidBelow: 110 })).warning, null); // already a STOP LOSS
  const data = { assets: [asset({ sym: 'A' }), asset({ sym: 'B', holdAbove: 110 }), asset({ sym: 'C', holderAction: 'sell' }), asset({ sym: 'D', invalidBelow: 110 })] };
  const rows = core.buildRows({ asOf: '2027-01-02', positions: ['A', 'B', 'C', 'D'].map(symbol => pos({ symbol })) }, data, {}, NOW);
  assert.deepEqual(rows.map(r => r.pos.symbol), ['D', 'C', 'B', 'A']);
});

test('options and shorts get no view, old views are flagged', () => {
  assert.equal(call(asset(), 100, pos({ assetClass: 'OPT' })).rec, 'NO VIEW');
  assert.equal(call(asset(), 100, pos({ quantity: -5 })).rec, 'NO VIEW');
  assert.equal(call(asset()).oldView, false);
  assert.equal(call(asset({ lastUpdated: '2026-09-28T00:00:00Z' })).oldView, true);
});

test('matching respects currency and aliases', () => {
  const assets = [asset({ sym: 'RR' }), asset({ sym: 'BRK.B' }), asset({ sym: 'LVMHF', livePrice: 396 })];
  const cfg = { symbolAliases: {} }; // LVMH is a built-in alias
  const m = (symbol, currency) => core.matchAsset({ symbol, currency }, assets, cfg).asset?.sym;
  assert.equal(m('RR', 'USD'), 'RR');
  assert.equal(m('RR.', 'GBP'), undefined);
  assert.equal(m('BRK B', 'USD'), 'BRK.B');
  assert.equal(m('MC', 'EUR'), 'LVMHF');
  assert.equal(m('MC @SBF', 'EUR'), 'LVMHF');
  assert.equal(m('MC', 'USD'), undefined);
  assert.equal(core.signalPrice(pos({ currency: 'EUR', marketPrice: 340 }), assets[2], true, '2027-01-01'), 396);
});

test('seal and open', async () => {
  const keyFile = await core.createKeyFile('correct horse battery staple');
  const h = { asOf: '2027-01-02T12:00:00Z', positions: [pos({ name: 'Société €' })] };
  const sealed = await core.sealHoldings(h, keyFile);
  assert.deepEqual(await core.openHoldings(sealed, await core.unlockKey(keyFile, 'correct horse battery staple')), h);
  await assert.rejects(core.unlockKey(keyFile, 'wrong'));
});

test('update_holdings.mjs: fails closed, never writes plain text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tli-')), repo = join(dir, 'repo');
  cpSync(ROOT, repo, { recursive: true, filter: f => !f.includes('.git/') && !/holdings(-key|\.enc)\.json$/.test(f) });
  const file = join(dir, 'positions.json'), out = join(repo, 'holdings.enc.json');
  const run = (...a) => spawnSync('node', [join(repo, 'update_holdings.mjs'), ...a], { encoding: 'utf8' });
  writeFileSync(file, JSON.stringify({ asOf: '2027-01-02T12:00:00Z', accountId: 'U999', positions: [pos({ symbol: 'PFE', accountId: 'U999' })] }));
  assert.equal(run('--file', file).status, 3);
  assert.ok(!existsSync(out));

  const keyFile = await core.createKeyFile('correct horse battery staple');
  writeFileSync(join(repo, 'holdings-key.json'), JSON.stringify(keyFile));
  const ok = run('--file', file);
  assert.equal(ok.status, 0, ok.stderr);
  const text = readFileSync(out, 'utf8');
  assert.ok(!text.includes('PFE') && !text.includes('U999'));
  const opened = await core.openHoldings(JSON.parse(text), await core.unlockKey(keyFile, 'correct horse battery staple'));
  assert.ok(!JSON.stringify(opened).includes('U999'));

  writeFileSync(file, JSON.stringify({ asOf: '2027-01-02T12:00:00Z', positions: [] }));
  assert.equal(run('--file', file).status, 1);
  assert.equal(readFileSync(out, 'utf8'), text);

  execFileSync('python3', [join(repo, 'init_dashboard.py'), '--yes']);
  assert.ok(!existsSync(out) && !existsSync(join(repo, 'holdings-key.json')));
  assert.equal(JSON.parse(readFileSync(join(repo, 'data.json'), 'utf8')).assets.length, 0);
});

test('update_recommendation.py: sell fields', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tli-'));
  for (const f of ['update_recommendation.py', 'update_market_data.py']) cpSync(join(ROOT, f), join(dir, f));
  const base = { sym: 'X', company: 'X', category: 'Bull Case', wave: 'Wave 3', entry: '$10', target: '$20', analyst: 'Buy', summary: 's' };
  const merge = o => spawnSync('python3', [join(dir, 'update_recommendation.py'), '--json', JSON.stringify({ ...base, ...o })]).status;
  const get = () => JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8')).assets[0];
  assert.equal(merge({ invalidBelow: 8, holderAction: 'trim', currency: 'EUR' }), 0);
  assert.equal(merge({}), 0);
  assert.deepEqual([get().invalidBelow, get().holderAction, get().currency], [8, undefined, 'EUR']);
  assert.equal(merge({ invalidBelow: null }), 0);
  assert.equal(get().invalidBelow, null);
  assert.equal(merge({ holderAction: 'dump' }), 1);
  assert.equal(merge({ invalidBelow: '$8' }), 1);
  assert.equal(merge({ holdAbove: '$9' }), 1);
  assert.equal(merge({ holdAbove: 9 }), 0);
  assert.equal(merge({}), 0);
  assert.equal(get().holdAbove, 9);
});
