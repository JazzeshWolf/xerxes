// Every card the premium Telegram feed has sent, at the price on the card.
//
//   node analysis/cards.mjs <out.json> [repoDir] [--until "YYYY-MM-DD HH:MM"]
//
// Reads the history of stocks-sharp.json on the alerts-state branch (fetch it first:
//   git fetch --depth=20000 origin alerts-state). A card is the first commit in which a
// contract appears under `announced`; its price is `cards[key].ltp` when the bot recorded
// one (from 4 Nov), else the tracked snapshot's ltp. Times are IST.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const out = process.argv[2];
const repo = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '.';
const ui = process.argv.indexOf('--until'), until = ui > 0 ? process.argv[ui + 1] : null;
const git = (...a) => execFileSync('git', a, { cwd: repo, maxBuffer: 1e9, encoding: 'utf8' });
const commits = git('log', '--reverse', '--format=%H %cI', 'origin/alerts-state', '--', 'stocks-sharp.json').trim().split('\n').map((l) => l.split(' '));
const first = {};
for (const [h, t] of commits) {
  let j; try { j = JSON.parse(git('show', h + ':stocks-sharp.json')); } catch { continue; }
  for (const k of Object.keys(j.announced || {})) if (!first[k] && j.tracked?.[k]) first[k] = { t, tr: j.tracked[k], card: j.cards?.[k] };
}
const ist = (t) => new Date(Date.parse(t) + 5.5 * 3600e3).toISOString();
let cards = Object.entries(first).map(([k, v]) => {
  const [s, e, K, T] = k.split('|'), tr = v.tr, at = ist(v.t);
  return { s, e, k: +K, t: T, day: at.slice(0, 10), at: at.slice(0, 16).replace('T', ' '), ltp: v.card?.ltp ?? tr.ltp,
    spot: tr.spot, lot: tr.lot, conv: tr.conviction, cush: tr.cushion, pop: tr.pop, dte: tr.dte };
}).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
if (until) cards = cards.filter((c) => c.at <= until);
fs.writeFileSync(out, JSON.stringify(cards));
console.log('cards', cards.length, cards.length ? cards[0].at + ' … ' + cards[cards.length - 1].at : '');
