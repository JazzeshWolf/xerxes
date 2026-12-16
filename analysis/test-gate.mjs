// The curve-fitting test for one gate:  node analysis/test-gate.mjs <stk|idx> <lab.json> '<gate json>'
//   e.g. node analysis/test-gate.mjs stk out/lab.json '{"cush":1.2,"conv":65,"rom":3,"dte":5,"dteMax":20,"res":"skip"}'
// Five checks, bars fixed in advance:
//  1 neighbours  ≥80% of one-notch dial moves stay profitable and keep half the return
//  2 time split  profitable before and after SPLIT; gate rankings carry over (rank corr > 0)
//  3 forward     entries after FROZEN profitable; ITM rate no worse than 2x before
//  4 luck        beats ≥90% of random same-size baskets with the same calls/puts mix
//  5 concentration  still profitable with its biggest names removed (read, not scored)
import { load } from './engine.mjs';
const [kind, file, gateJson] = process.argv.slice(2);
const E = load(file, kind); const { CO, CT, SYM } = E;
const G = JSON.parse(gateJson);
const SPLIT = process.env.SPLIT || '2026-10-01', FROZEN = process.env.FROZEN || '2026-11-02';
const DIALS = kind === 'stk'
  ? { cush: [0, 1, 1.1, 1.2, 1.25, 1.3, 1.4, 1.5], conv: [0, 60, 65, 68, 70, 75], rom: [0, 2, 3, 4, 5, 6], dte: [0, 3, 5, 7, 10], dteMax: [0, 15, 20, 25, 30, 35], res: ['allow', 'skip'] }
  : { cush: [0, 1.25, 1.5, 1.75, 2, 2.25], rom: [0, 1, 1.5, 2, 2.5, 3], conv: [0, 30, 40, 50, 60], dte: [0, 3, 5, 7, 9], dteMax: [0, 10, 14, 16, 18] };
for (const k of Object.keys(DIALS)) if (!DIALS[k].includes(G[k] ?? 0)) DIALS[k] = [...DIALS[k], G[k] ?? 0].sort((a, b) => (a > b ? 1 : -1));
const f = (v, d = 2) => (v == null ? '–' : (v > 0 ? '+' : '') + v.toFixed(d));
const sub = (sel, lo, hi) => sel.filter((r) => (!lo || E.D(r) >= lo) && (!hi || E.D(r) < hi));
const line = (name, sel, opt) => { const s = E.stats(sel, opt); return `${name.padEnd(30)} n ${String(s.n).padStart(4)}  mean ${f(s.mean).padStart(6)}%  month ${f(s.month).padStart(7)}%  ITM ${s.itm}  worst ${f(s.worst, 1)}%`; };
const all = E.select(G), res = [];
console.log(`${kind === 'stk' ? 'STOCKS' : 'INDICES'} gate ${JSON.stringify(G)}  (data to ${E.M.lastDay})\n${line('everything', all)}`);

console.log('\n1) NEIGHBOURS'); const b0 = E.stats(all).month; let ok = 0, tot = 0;
for (const [k, vals] of Object.entries(DIALS)) { const i = vals.indexOf(G[k] ?? 0);
  for (const j of [i - 1, i + 1]) { if (j < 0 || j >= vals.length) continue; const sel = E.select({ ...G, [k]: vals[j] }), s = E.stats(sel); tot++;
    const good = s.month > 0 && s.month >= b0 / 2; if (good) ok++; console.log('  ' + line(`${k} ${G[k] ?? 0} → ${vals[j]}`, sel) + (good ? '' : '   ✗')); } }
res.push(['neighbours', ok / tot >= 0.8, `${ok}/${tot} hold`]);

console.log(`\n2) TIME SPLIT at ${SPLIT} (resolved trades)`);
const keys = Object.keys(DIALS), grid = [];
(function rec(i, g) { if (i === keys.length) { grid.push({ ...g }); return; } for (const v of DIALS[keys[i]]) { g[keys[i]] = v; rec(i + 1, g); } })(0, {});
const MIN = kind === 'stk' ? 10 : 30;
const rows = grid.map((g) => { const sel = E.select(g); return { tr: E.stats(sub(sel, null, SPLIT), { resolvedOnly: true }), te: E.stats(sub(sel, SPLIT, null), { resolvedOnly: true }) }; }).filter((x) => x.tr.n >= MIN && x.te.n >= MIN);
const tr = E.stats(sub(all, null, SPLIT), { resolvedOnly: true }), te = E.stats(sub(all, SPLIT, null), { resolvedOnly: true });
const rank = (arr) => { const r = []; arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).forEach(([, i], k) => (r[i] = k)); return r; };
const A = rank(rows.map((x) => x.tr.month)), B = rank(rows.map((x) => x.te.month)), n = rows.length, mid = (n - 1) / 2;
let num = 0, da = 0, dbb = 0; for (let i = 0; i < n; i++) { num += (A[i] - mid) * (B[i] - mid); da += (A[i] - mid) ** 2; dbb += (B[i] - mid) ** 2; }
const rho = num / Math.sqrt(da * dbb);
console.log(`  before: n ${tr.n}, ${f(tr.month)}%/mo, ITM ${tr.itm} | after: n ${te.n}, ${f(te.month)}%/mo, ITM ${te.itm} | rank corr across ${n} gates ${rho.toFixed(2)}`);
res.push(['time split', tr.month > 0 && te.month > 0 && rho > 0, `${f(tr.month)} / ${f(te.month)} %/mo, rho ${rho.toFixed(2)}`]);

console.log(`\n3) FORWARD from ${FROZEN}`);
const fw = sub(all, FROZEN, null), bk = sub(all, null, FROZEN);
console.log('  ' + line('before', bk) + '\n  ' + line('after (incl. open marks)', fw) + '\n  ' + line('after (resolved)', fw, { resolvedOnly: true }));
const itmB = bk.filter((r) => CT[r[CO.ci]].itm).length / Math.max(1, bk.length), itmF = fw.filter((r) => CT[r[CO.ci]].itm).length / Math.max(1, fw.length);
res.push(['forward', E.stats(fw).month > 0 && itmF <= 2 * itmB + 0.02, `${fw.length} trades, ${f(E.stats(fw).month)}%/mo, ITM ${(itmF * 100).toFixed(1)}% vs ${(itmB * 100).toFixed(1)}%`]);

console.log('\n4) LUCK');
const pool = E.select({ liq: 1, res: 'allow' }).filter((r) => E.exitOf(r)), gSel = all.filter((r) => E.exitOf(r)), N = gSel.length, gs = E.stats(gSel);
const nC = gSel.filter((r) => CT[r[CO.ci]].c).length, calls = pool.filter((r) => CT[r[CO.ci]].c), puts = pool.filter((r) => !CT[r[CO.ci]].c);
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const draw = (k, arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k); };
let beat = 0; const T = 3000; for (let t = 0; t < T; t++) if (gs.month > E.stats(draw(nC, calls).concat(draw(N - nC, puts))).month) beat++;
console.log(`  beats ${((beat / T) * 100).toFixed(1)}% of same-mix random baskets (pool ${f(E.stats(pool).month)}%/mo)`);
res.push(['luck', beat / T >= 0.9, `beats ${((beat / T) * 100).toFixed(1)}%`]);

console.log('\n5) CONCENTRATION');
const cnt = {}; all.forEach((r) => { const s = SYM[CT[r[CO.ci]].s]; cnt[s] = (cnt[s] || 0) + 1; });
const tops = Object.keys(cnt).sort((p, q) => cnt[q] - cnt[p]).slice(0, kind === 'stk' ? 4 : 3);
for (const s of tops) console.log('  ' + line(`without ${s} (${cnt[s]})`, E.select({ ...G, excl: new Set([s]) })));
const wo = E.select({ ...G, excl: new Set(tops) });
console.log('  ' + line('without all of those', wo));
for (const sd of ['ce', 'pe']) console.log('  ' + line(sd === 'ce' ? 'calls only' : 'puts only', E.select({ ...G, side: sd })));
res.push(['concentration', E.stats(wo).month > 0, `${f(E.stats(wo).month)}%/mo without ${tops.join(', ')}`]);

const w1 = E.walk(all, 1), w2 = E.walk(all, 2);
console.log(`\n₹5L account: 1 trade/wk ${f(w1.pm)}%/mo (${f(w1.py, 0)}%/yr), 2/wk ${f(w2.pm)}%/mo (${f(w2.py, 0)}%/yr)`);
console.log('\nVERDICT'); for (const [k, p, d] of res) console.log(`  ${p ? 'PASS' : 'FAIL'}  ${k.padEnd(14)} ${d}`);
