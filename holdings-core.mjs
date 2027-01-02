// Shared by sell.html (browser) and update_holdings.mjs (Node).
// 1. Sell/hold rules: join IBKR positions with the TLI views in data.json.
// 2. Encryption: holdings are sealed with a public key, so the scheduled task
//    can write them without being able to read them, and the public site never
//    carries them in plain text.

export const SELL_DEFAULTS = { targetProximityPct: 3, staleWeeks: 6, symbolAliases: {} };
// Same company, different listing. Generic, so it says nothing about the owner.
const DEFAULT_ALIASES = { 'MC:EUR': 'LVMHF' };
const DAY = 864e5;

/* ───────────── Sell / hold rules ───────────── */

// Price from a free-text TLI target. Same rule as parse_target() in
// update_market_data.py: a currency sign, or a number at the very start.
export function parseTarget(s) {
  if (s == null) return null;
  if (typeof s === 'number') return s;
  const m = s.match(/[$€£¥]\s?([\d,]+(?:\.\d+)?)\s*([kK])?/)
    || s.match(/^\s*~?\s*(\d[\d,]*(?:\.\d+)?)(?![\d.,])\s*([kK])?(?!\s*(?:fib|day|week|wma|dma|ma\b|%|x\b))/i);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1);
  return v || null;
}

// The dashboard asset for a position, or null. Currency must match, so that
// e.g. Rolls-Royce (RR, GBP) is never judged on Richtech Robotics (RR, USD).
// symbolAliases maps "SYMBOL:CURRENCY" or "SYMBOL" to a dashboard symbol.
export function matchAsset(pos, assets, cfg) {
  const aliases = { ...DEFAULT_ALIASES, ...((cfg && cfg.symbolAliases) || {}) };
  const raw = pos.symbol.toUpperCase().split('@')[0].trim(); // IBKR writes "MC @SBF"
  const alias = aliases[`${raw}:${pos.currency}`] || aliases[raw];
  if (alias) return { asset: assets.find(a => a.sym === alias) || null, aliased: true };
  const norm = s => s.toUpperCase().replace(/[ .\-/]/g, '');
  const asset = assets.find(a => norm(a.sym) === norm(raw) && (a.currency || 'USD') === pos.currency);
  return { asset: asset || null, aliased: false };
}

// Price to hold against TLI's levels. It has to be in the unit TLI quotes, so
// an aliased listing or a pence-quoted one uses the dashboard price instead.
export function signalPrice(pos, asset, aliased, holdingsAsOf) {
  const dash = Number(asset.livePrice) || null;
  if (aliased || pos.currency === 'GBP') return dash;
  const own = Number(pos.marketPrice) || null;
  if (!own || !dash) return own || dash;
  return Date.parse(asset.livePriceAsOf) > Date.parse(holdingsAsOf) ? dash : own;
}

const money = n => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

// rec: SELL | HOLD | NO VIEW. kind: exit | trim | profit | reduce | hold | none
// warning: set on a HOLD whose price is below a support level TLI wants to hold
export function signal(pos, asset, price, sellCfg, now = Date.now()) {
  const cfg = { ...SELL_DEFAULTS, ...sellCfg };
  const out = (rec, kind, why) => ({ rec, kind, why, warning: null, oldView: false });
  if (pos.assetClass && !['STK', 'ETF', 'CRYPTO', 'FUND'].includes(pos.assetClass)) {
    return out('NO VIEW', 'none', `${pos.assetClass} position: TLI levels apply to the underlying, not to this contract.`);
  }
  if (pos.quantity < 0) return out('NO VIEW', 'none', 'Short position: these rules cover long positions only.');
  if (!asset) return out('NO VIEW', 'none', 'No TLI email covers this asset, so there is no basis for a sell or hold call.');

  const t = parseTarget(asset.target);
  // A target far below the price is in another unit or a downside level.
  const upside = t && !/downside/i.test(asset.target) && !(price && price > t * 1.25);
  const note = asset.holderNote ? ` ${asset.holderNote}` : '';
  let r;
  if (asset.holderAction === 'sell') {
    r = out('SELL', 'exit', `TLI tells holders to sell.${note}`);
  } else if (asset.invalidBelow && price && price < asset.invalidBelow) {
    r = out('STOP LOSS', 'stop', `Key support lost: price ${money(price)} is below ${money(asset.invalidBelow)}, the level where the TLI thesis breaks.`);
  } else if (asset.holderAction === 'trim') {
    r = out('SELL', 'trim', `TLI tells holders to trim.${note}`);
  } else if (upside && price && price >= t * (1 - cfg.targetProximityPct / 100)) {
    r = out('SELL', 'profit', `Price ${money(price)} is at or within ${cfg.targetProximityPct}% of the TLI target of ${money(t)}: take profits.`);
  } else if (asset.category === 'At Target / Invalidated' && asset.holderAction !== 'hold') {
    r = out('SELL', 'reduce', 'TLI stage is At Target / Invalidated: trim, reduce or step back.');
  } else {
    const why = asset.holderAction === 'hold' ? `TLI tells holders to hold.${note}` : {
      'Buy Zone': 'In the TLI Buy Zone: hold, this is where TLI accumulates.',
      'Bull Case': 'Bull Case intact: hold toward the target.',
      'Watchlist': 'Setup not confirmed yet, but nothing says sell: hold, do not add.',
    }[asset.category] || 'No TLI sell trigger hit.';
    r = out('HOLD', 'hold', why + (price ? '' : ' No price available, so price triggers were not checked.'));
    if (asset.holdAbove && price && price < asset.holdAbove) {
      r.warning = `Support lost: price ${money(price)} is below the ${money(asset.holdAbove)} level TLI wants to hold.`;
    }
  }
  r.oldView = !(now - Date.parse(asset.lastUpdated) <= cfg.staleWeeks * 7 * DAY);
  return r;
}

export function buildRows(holdings, data, config, now = Date.now()) {
  const sell = { ...SELL_DEFAULTS, ...((config && config.sell) || {}) };
  const order = { 'STOP LOSS': 0, SELL: 1, HOLD: 2, 'NO VIEW': 3 };
  return holdings.positions.map(pos => {
    const { asset, aliased } = matchAsset(pos, data.assets, sell);
    const price = asset ? signalPrice(pos, asset, aliased, holdings.asOf) : null;
    return { pos, asset, price, ...signal(pos, asset, price, sell, now) };
  }).sort((a, b) => order[a.rec] - order[b.rec] || !!b.warning - !!a.warning || a.pos.symbol.localeCompare(b.pos.symbol));
}

/* ───────────── Validation ───────────── */

export function validateHoldings(h) {
  const bad = [];
  if (!h || !Array.isArray(h.positions)) return ['positions must be a list'];
  if (isNaN(Date.parse(h.asOf))) bad.push('asOf must be an ISO date-time');
  h.positions.forEach((p, i) => {
    if (!p.symbol || typeof p.symbol !== 'string') bad.push(`positions[${i}]: symbol missing`);
    if (!/^[A-Z]{3}$/.test(p.currency || '')) bad.push(`positions[${i}]: currency must be a 3-letter code`);
    if (typeof p.quantity !== 'number' || !isFinite(p.quantity)) bad.push(`positions[${i}]: quantity must be a number`);
    for (const f of ['avgCost', 'marketPrice']) {
      if (p[f] != null && (typeof p[f] !== 'number' || !isFinite(p[f]))) bad.push(`positions[${i}]: ${f} must be a number or null`);
    }
  });
  return bad;
}

/* ───────────── Encryption (WebCrypto) ───────────── */

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => {
  let s = '';
  for (const c of new Uint8Array(buf)) s += String.fromCharCode(c);
  return btoa(s);
};
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
const ITERATIONS = 600000;
const PAD = 8192; // pad so that the file size does not reveal the number of positions

async function passKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Content of holdings-key.json. Safe to publish as long as the passphrase is strong.
export async function createKeyFile(passphrase) {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
  const salt = rnd(16), iv = rnd(12);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(passphrase, salt, ITERATIONS), pkcs8);
  return {
    v: 1, publicKey: b64(await crypto.subtle.exportKey('spki', pair.publicKey)),
    wrappedPrivateKey: b64(wrapped), salt: b64(salt), iv: b64(iv), iterations: ITERATIONS,
  };
}

// Throws if the passphrase is wrong. The returned key cannot be exported.
export async function unlockKey(keyFile, passphrase) {
  const k = await passKey(passphrase, unb64(keyFile.salt), keyFile.iterations);
  const pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(keyFile.iv) }, k, unb64(keyFile.wrappedPrivateKey));
  return crypto.subtle.importKey('pkcs8', pkcs8, RSA, false, ['decrypt']);
}

export async function sealHoldings(holdings, keyFile) {
  const pub = await crypto.subtle.importKey('spki', unb64(keyFile.publicKey), RSA, false, ['encrypt']);
  const rawKey = rnd(32), iv = rnd(12);
  const aes = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const plain = enc.encode(JSON.stringify(holdings));
  const padded = new Uint8Array(Math.ceil(plain.length / PAD) * PAD).fill(32); // trailing spaces, ignored by JSON.parse
  padded.set(plain);
  return {
    v: 1, sealedAt: new Date().toISOString(),
    key: b64(await crypto.subtle.encrypt(RSA, pub, rawKey)), iv: b64(iv),
    data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, padded)),
  };
}

export async function openHoldings(sealed, privateKey) {
  const rawKey = await crypto.subtle.decrypt(RSA, privateKey, unb64(sealed.key));
  const aes = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, aes, unb64(sealed.data))));
}
