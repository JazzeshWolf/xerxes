// Every card the premium Telegram feed has sent, at the price on the card, with what
// happened since from two sources the archive does not have:
//
//   node analysis/cards.mjs <out.json> [repoDir] [--until "YYYY-MM-DD HH:MM"] [--live]
//
// - the bot's own snapshots: every run (~15 min) stores the current ltp of each contract
//   it is following in stocks-sharp.json on alerts-state. From those, `takeAt` is the first
//   snapshot after the card at or below half the card price (where a 50% GTT would have
//   filled), and `seen` the last snapshot. They cover days the EOD archive missed.
// - --live: the latest published chain on stocks-data, one file per stock, as `live`.
// Reads the history of stocks-sharp.json on alerts-state (fetch it first:
//   git fetch --depth=20000 origin alerts-state). Times are IST.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const out = process.argv[2];
const repo = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '.';
const ui = process.argv.indexOf('--until'), until = ui > 0 ? process.argv[ui + 1] : null;
const wantLive = process.argv.includes('--live');
const git = (...a) => execFileSync('git', a, { cwd: repo, maxBuffer: 1e9, encoding: 'utf8' });
const ist = (t) => new Date(Date.parse(t) + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const commits = git('log', '--reverse', '--format=%H %cI', 'origin/alerts-state', '--', 'stocks-sharp.json').trim().split('\n').map((l) => l.split(' '));
const first = {}, obs = {};
for (const [h, t] of commits) {
  let j; try { j = JSON.parse(git('show', h + ':stocks-sharp.json')); } catch { continue; }
  for (const k of Object.keys(j.announced || {})) if (!first[k] && j.tracked?.[k]) first[k] = { t, tr: j.tracked[k], card: j.cards?.[k] };
  for (const [k, tr] of Object.entries(j.tracked || {})) {
    if (!first[k] || !(tr?.ltp > 0)) continue;
    (obs[k] ??= []).push([ist(t), tr.ltp, tr.spot ?? null]);
    if (tr.margin > 0 && !first[k].margin) { first[k].margin = tr.margin; first[k].romReal = tr.romReal ?? null; } // real exchange margin, first seen (tracked rows carry it from 18 Dec)
  }
}
let cards = Object.entries(first).map(([k, v]) => {
  const [s, e, K, T] = k.split('|'), tr = v.tr, at = ist(v.t), ltp = v.card?.ltp ?? tr.ltp;
  const o = (obs[k] || []).filter((x) => x[0] > at);
  const hit = o.find((x) => x[1] <= ltp / 2);
  const last = o[o.length - 1];
  return { s, e, k: +K, t: T, day: at.slice(0, 10), at, ltp, spot: tr.spot, lot: tr.lot, conv: tr.conviction, cush: tr.cushion, pop: tr.pop, dte: tr.dte,
    takeAt: hit ? hit[0] : null, seen: last ? { at: last[0], ltp: last[1], spot: last[2] } : null,
    margin: tr.margin ?? v.margin ?? null, romReal: tr.margin ? tr.romReal ?? null : v.romReal ?? null, marginSrc: tr.margin ? 'card' : v.margin ? 'later' : null };
}).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
if (until) cards = cards.filter((c) => c.at <= until);

if (wantLive) {
  const BASE = 'https://raw.githubusercontent.com/JazzeshWolf/xerxes/stocks-data/';
  const files = {};
  for (const s of [...new Set(cards.map((c) => c.s))]) {
    try { const r = await fetch(BASE + s.replace(/[&-]/g, '_') + '.json'); files[s] = r.ok ? await r.json() : null; }
    catch { files[s] = null; }
    if (!files[s]) { try { const r = await fetch(BASE + s + '.json'); files[s] = r.ok ? await r.json() : null; } catch { /* keep null */ } }
  }
  let n = 0;
  for (const c of cards) {
    const f = files[c.s]; if (!f) continue;
    const ex = f.expiries?.[c.e] || Object.values(f.expiries || {}).find((x) => x.date === c.e);
    const leg = ex?.chain?.find((x) => x.strike === c.k && x.type === c.t);
    const spot = typeof f.spot === 'object' ? f.spot?.price : f.spot;
    // The contract's own lot (lots are revised per series; the bot's snapshots before
    // 18 Dec carried one lot per stock, wrong on the other month for PFC, RVNL, IRFC, WAAREEENER).
    if (ex?.lotSize > 0 && ex.lotSize !== c.lot) { c.lotWas = c.lot; c.lot = ex.lotSize; }
    if (leg && leg.ltp != null && f.asOf) { c.live = { at: ist(f.quotedAt || f.asOf), ltp: leg.ltp, bid: leg.bid ?? null, spot: spot ?? null }; n++; }
  }
  console.log('live marks', n, 'of', cards.length, '· lot corrected on', cards.filter((c) => c.lotWas).map((c) => `${c.s} ${c.e} ${c.k}${c.t} ${c.lotWas}→${c.lot}`).join(', ') || 'none');
  // Real margin for cards still on the displayed list, when no snapshot carried one.
  try {
    const cj = await (await fetch(BASE + 'candidates.json')).json();
    const m = new Map();
    for (const b of cj.expiries || []) for (const r of b.candidates || []) if (r.margin > 0) m.set(`${r.symbol}|${r.expiry}|${r.strike}|${r.type}`, r);
    let got = 0;
    for (const c of cards) if (c.margin == null) { const v = m.get(`${c.s}|${c.e}|${c.k}|${c.t}`); if (v) { c.margin = v.margin; c.romReal = v.romReal ?? null; c.marginLot = v.marginLot ?? null; c.marginSrc = 'now'; got++; } }
    console.log('margins: from snapshots', cards.filter((c) => c.marginSrc === 'card' || c.marginSrc === 'later').length, '· from today\'s list', got);
  } catch (e) { console.log('margins: candidates.json unreadable', e.message); }
}
fs.writeFileSync(out, JSON.stringify(cards));
console.log('cards', cards.length, cards.length ? cards[0].at + ' … ' + cards[cards.length - 1].at : '',
  '| took 50% per the bot\'s snapshots:', cards.filter((c) => c.takeAt).length);
