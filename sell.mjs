// Sell-side page. Everything is rendered with textContent, never innerHTML:
// the TLI text comes from emails and this page holds decrypted positions.
import { buildRows, createKeyFile, openHoldings, parseTarget, unlockKey } from './holdings-core.mjs';

const $ = id => document.getElementById(id);
const show = (...ids) => ['message', 'setup', 'unlock', 'content'].forEach(id => { $(id).hidden = !ids.includes(id); });
const message = (text) => { $('message').textContent = text; show('message'); };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const td = (cls, ...kids) => { const c = el('td', cls); c.append(...kids); return c; };

// null when the file does not exist yet; throws on any other failure
async function getJson(path) {
  const r = await fetch(path, { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/* ── Remembered key: a non-exportable CryptoKey in IndexedDB ── */
function idb(mode, fn) {
  return new Promise((ok, no) => {
    const open = indexedDB.open('tli-dashboard:' + location.pathname, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const req = fn(open.result.transaction('keys', mode).objectStore('keys'));
      req.onsuccess = () => { ok(req.result); open.result.close(); };
      req.onerror = () => { no(req.error); open.result.close(); };
    };
  });
}
const savedKey = pub => idb('readonly', s => s.get(pub)).catch(() => null);
const saveKey = (pub, key) => idb('readwrite', s => s.put(key, pub));
const forgetKeys = () => idb('readwrite', s => s.clear()).catch(() => {});

/* ── Table ── */
const num = (n, d = 2) => n == null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const SIGNS = { USD: '$', EUR: '€', GBP: '£', JPY: '¥' };
const cash = (n, cur) => n == null ? '—' : (SIGNS[cur] || cur + ' ') + num(n);
const KIND = { stop: 'Key support lost', exit: 'Exit', trim: 'Trim', profit: 'Take profit', reduce: 'Reduce' };
const day = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function rowFor(r, i) {
  const { pos, asset } = r;
  const tr = el('tr', { 'STOP LOSS': 'row-stop', SELL: 'row-sell' }[r.rec] || '');
  const name = el('div', asset ? 'ticker' : 'modal-level-value', pos.symbol);
  if (asset) {
    name.tabIndex = 0;
    name.setAttribute('role', 'button');
    name.onclick = () => openModal(asset);
    name.onkeydown = e => { if (e.key === 'Enter') openModal(asset); };
  }
  const recCls = { 'STOP LOSS': 'rec-stop', SELL: 'rec-sell', HOLD: 'rec-hold', 'NO VIEW': 'rec-none' }[r.rec];
  const why = td('why', r.why);
  if (r.warning) why.append(el('div', 'support-lost', '⚠ ' + r.warning));
  if (r.oldView) why.append(el('div', 'old-view', `Old TLI view: ${day(asset.lastUpdated)}. Re-check before acting.`));

  const stage = td('');
  if (asset) stage.append(el('span', 'badge ' + asset.categoryClass, asset.category), el('div', 'category-date', day(asset.lastUpdated)));
  else stage.append('—');
  const wave = td('');
  const w = asset && asset.wave.match(/\bwave\b\s*\(?\s*([0-9]+|[a-z])\b/i);
  wave.append(asset ? el('span', 'wave ' + asset.waveClass, w ? w[1].toUpperCase() : '—') : '—');
  if (asset) wave.title = asset.wave;

  const own = pos.marketPrice, gain = own != null && pos.avgCost ? (own / pos.avgCost - 1) * 100 * Math.sign(pos.quantity) : null;
  const target = asset ? parseTarget(asset.target) : null;
  const left = target && r.price && target / r.price < 15 && r.price / target < 15 ? (target / r.price - 1) * 100 : null;
  const pct = n => n == null ? '—' : (n >= 0 ? '+' : '') + num(n, 0) + '%';
  const targetTd = td('price-val', target ? num(target) : '—');
  if (asset) targetTd.title = asset.target || '';
  // Contracts carry a multiplier that is not in the data, so no value for them.
  const perShare = ['STK', 'ETF', 'CRYPTO', 'FUND'].includes(pos.assetClass);

  tr.append(
    td('price-none', String(i + 1)),
    td('', name, el('div', 'company', pos.name || (asset ? asset.company : ''))),
    td('', el('span', recCls, r.rec), el('div', 'category-date', r.warning ? 'Support lost' : KIND[r.kind] || '')),
    why, stage, wave,
    td('price-val', num(pos.quantity, Number.isInteger(pos.quantity) ? 0 : 4)),
    td('price-val', cash(pos.avgCost, pos.currency)),
    td('live-price', cash(own, pos.currency)),
    td('price-val', perShare && own != null ? cash(own * pos.quantity, pos.currency) : '—'),
    td(gain == null ? '' : gain >= 0 ? 'up' : 'dn', pct(gain)),
    td('price-val', asset && asset.invalidBelow ? num(asset.invalidBelow) : '—'),
    td('price-val', asset && asset.holdAbove ? num(asset.holdAbove) : '—'),
    targetTd,
    td(left == null ? '' : left >= 0 ? 'up' : 'dn', pct(left)),
  );
  return tr;
}

function render(holdings, data, config) {
  const rows = buildRows(holdings, data, config);
  const count = rec => rows.filter(r => r.rec === rec).length;
  $('sum-total').textContent = rows.length;
  $('sum-stop').textContent = count('STOP LOSS');
  $('sum-sell').textContent = count('SELL');
  $('sum-hold').textContent = count('HOLD');
  $('sum-warn').textContent = rows.filter(r => r.warning).length;
  $('sum-none').textContent = count('NO VIEW');
  const body = $('tbody');
  body.replaceChildren();
  const headings = {
    'STOP LOSS': '⛔  STOP LOSS: key support lost, the TLI thesis is broken',
    SELL: '🔴  SELL: exit, trim or take profit', HOLD: '🔵  HOLD: no TLI sell trigger',
    'NO VIEW': '⚪  NO VIEW: not covered by TLI, decide on your own',
  };
  let last = null;
  rows.forEach((r, i) => {
    if (r.rec !== last) {
      const tr = el('tr', 'section-header'), c = el('td', '', headings[r.rec]);
      c.colSpan = 15; tr.append(c); body.append(tr); last = r.rec;
    }
    body.append(rowFor(r, i));
  });
  const ageDays = (Date.now() - Date.parse(holdings.asOf)) / 864e5;
  $('status-dot').className = 'status-dot ' + (ageDays > 3 ? 'error' : 'ok');
  $('status-text').textContent = `Positions from Interactive Brokers, ${new Date(holdings.asOf).toLocaleString('en-US')}`
    + (ageDays > 3 ? `. ${Math.floor(ageDays)} days old: check the IBKR connection.` : '');
  $('as-of').textContent = `TLI analysis: ${data.meta.analysisDate}`;
  show('content');
}

/* ── Modal ── */
function openModal(a) {
  $('modal-ticker').textContent = '$' + (a.displaySym || a.sym);
  $('modal-company').textContent = a.company;
  $('modal-summary').textContent = a.summary || '';
  $('modal-badges').replaceChildren(el('span', 'badge ' + a.categoryClass, a.category), el('span', 'wave ' + a.waveClass, a.wave));
  $('modal-levels').replaceChildren(...(a.levels || []).map(l => {
    const d = el('div', 'modal-level');
    d.append(el('div', 'modal-level-label', l.label), el('div', 'modal-level-value', l.value));
    return d;
  }));
  $('modal-overlay').classList.add('open');
  $('modal-close').focus();
}
const closeModal = () => $('modal-overlay').classList.remove('open');
$('modal-close').onclick = closeModal;
$('modal-overlay').onclick = e => { if (e.target === $('modal-overlay')) closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

/* ── First-time setup ── */
$('suggest').onclick = () => {
  // 24 characters from a 32-letter alphabet = 120 bits
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const s = [...crypto.getRandomValues(new Uint8Array(24))].map(b => abc[b % 32]).join('');
  $('new-pass').value = s.match(/.{6}/g).join('-');
};
$('setup-form').onsubmit = async e => {
  e.preventDefault();
  const json = JSON.stringify(await createKeyFile($('new-pass').value), null, 2);
  $('key-json').value = json;
  const owner = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split('/')[1];
  if (owner && repo && !repo.endsWith('.html')) {
    $('commit-link').href = `https://github.com/${owner[1]}/${repo}/new/main?filename=holdings-key.json&value=${encodeURIComponent(json)}`;
    $('commit-link').hidden = false;
  }
  $('setup-result').hidden = false;
};
$('copy').onclick = async () => {
  $('key-json').select();
  await navigator.clipboard.writeText($('key-json').value);
  $('copy').textContent = 'Copied';
};

/* ── Start ── */
async function start() {
  const [keyFile, sealed, data, config] = await Promise.all(
    ['holdings-key.json', 'holdings.enc.json', 'data.json', 'config.json'].map(getJson));
  if (!data) return message('data.json is missing. Run the scheduled task first.');
  if (!keyFile) return show('setup');
  if (!sealed) return message('The key is in place. Your positions appear here after the next scheduled run that reaches Interactive Brokers.');

  $('lock').onclick = async () => { await forgetKeys(); location.reload(); };
  const saved = await savedKey(keyFile.publicKey);
  if (saved) {
    try { return render(await openHoldings(sealed, saved), data, config); } catch (err) { await forgetKeys(); }
  }
  show('unlock');
  $('unlock-form').onsubmit = async e => {
    e.preventDefault();
    $('unlock-err').textContent = '';
    $('unlock-btn').disabled = true;
    try {
      let key;
      try { key = await unlockKey(keyFile, $('pass').value); } catch (err) { throw new Error('Wrong passphrase.'); }
      let holdings;
      try { holdings = await openHoldings(sealed, key); } catch (err) {
        throw new Error('The positions were sealed with an older key. They refresh on the next scheduled run.');
      }
      if ($('remember').checked) await saveKey(keyFile.publicKey, key).catch(() => {});
      $('pass').value = '';
      render(holdings, data, config);
    } catch (err) { $('unlock-err').textContent = err.message; }
    $('unlock-btn').disabled = false;
  };
}
start().catch(err => message('Could not load the page: ' + err.message));
