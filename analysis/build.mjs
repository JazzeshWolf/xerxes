// Builds the data behind the two Gate Lab pages from an EOD archive checkout.
//
//   node analysis/build.mjs <archiveDir> <outDir> [premium-cards.json]
//
// Writes <outDir>/lab.json (stocks) and <outDir>/ilab.json (indices).
// <archiveDir> is a clone of the private xerxes-eod-archive repo with xerxes.db
// rebuilt (`npm run rebuild` there). The optional cards file comes from
// analysis/cards.mjs and adds the premium Telegram feed's cards to lab.json.
//
// Rules that matter (each was checked against the published pages):
//  - a holiday copy (every spot identical to the previous day) is not a trading day:
//    never an entry day, never a mark.
//  - the pool is the screener's DISPLAYED list (candidates.json for stocks, each
//    index file's per-expiry candidates), one row per contract per day.
//  - dictionaries and series come from contracts the scorer ever scored.
//  - cushion on every path point = |K - S| / sigma, sigma taken from the first
//    (primary-key order) scored strike of the same symbol/expiry that day.
//  - `out` = (entry ltp - exit) / (margin% x entry spot), exit = settlement
//    intrinsic, else the last archived mark; blank when nothing has happened yet.
//  - `res` = a Results date seen on or before the entry day, after it and on or
//    before expiry (remembered across days, the way the premium feed does it).
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const ARCH = path.resolve(process.argv[2] || '../xerxes-eod-archive');
const OUT = path.resolve(process.argv[3] || '.');
const PREM = process.argv[4] && fs.existsSync(process.argv[4]) ? JSON.parse(fs.readFileSync(process.argv[4], 'utf8')) : null;
const db = new DatabaseSync(path.join(ARCH, 'xerxes.db'));
const readGz = (p) => JSON.parse(gunzipSync(fs.readFileSync(p)).toString('utf8'));
const IDX = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX']);
const r1 = (v, d) => v == null || !Number.isFinite(v) ? null : +(+v).toFixed(d);
const r21 = (v) => r1(r1(v, 2), 1);   // the pages were built through a 2-dp intermediate
const ckey = (s, e, k, t) => `${s}|${e}|${k}|${t}`;

// ---------- every snapshot row, in primary-key order ----------
const rows = db.prepare(`SELECT trade_date d, symbol s, expiry e, strike k, type t, dte, spot, lot_size lot, ltp, iv, delta,
  oi, volume, conviction conv, p_profit pop, edge_pct edge, cushion_sigma cush, tail_reliance tail, vrp, sector
  FROM snapshots ORDER BY trade_date, symbol, expiry, strike, type`).all();
// Lots are revised per series, and until 18 Dec 2026 the archive stored one lot per stock
// for every expiry (wrong on the other month for PFC, RVNL, IRFC, WAAREEENER, SENSEX).
// The lot stored since then is the expiry's own, so it wins for the whole series; unlike
// the live file it is still there after the expiry settles.
const LOT_FIX = '2026-12-18', expLot = new Map();
for (const r of rows) if (r.d >= LOT_FIX && r.lot > 0) expLot.set(r.s + '|' + r.e, r.lot);
for (const r of rows) r.lot = expLot.get(r.s + '|' + r.e) ?? r.lot;
const scoredContracts = new Set(rows.filter((r) => r.conv != null).map((r) => ckey(r.s, r.e, r.k, r.t)));
const DAY = [], SYM = [], EXP = [], SEC = [];
const dI = new Map(), sI = new Map(), eI = new Map(), secI = new Map();
const add = (arr, m, v) => { if (!m.has(v)) { m.set(v, arr.length); arr.push(v); } return m.get(v); };
for (const r of rows) {
  add(DAY, dI, r.d);
  if (r.conv == null) continue;
  add(SYM, sI, r.s); add(EXP, eI, r.e);
  if (r.sector) add(SEC, secI, r.sector);
}
const byDayKey = new Map(), bySeries = new Map(), spotOf = new Map(), lotOf = new Map(), secOf = new Map();
for (const r of rows) {
  const k = ckey(r.s, r.e, r.k, r.t);
  byDayKey.set(r.d + '|' + k, r);
  if (!bySeries.has(k)) bySeries.set(k, []);
  bySeries.get(k).push(r);
  spotOf.set(r.d + '|' + r.s, r.spot);
  if (r.lot) lotOf.set(k, r.lot);
  if (r.sector && !secOf.has(r.s)) secOf.set(r.s, r.sector);
}

// ---------- holiday copies ----------
const HOL = new Set();
for (let i = 1; i < DAY.length; i++) {
  const syms = SYM.filter((s) => spotOf.has(DAY[i] + '|' + s));
  const same = syms.length > 20 && syms.every((s) => spotOf.get(DAY[i - 1] + '|' + s) === spotOf.get(DAY[i] + '|' + s));
  if (same) HOL.add(i);
}
const REAL = DAY.map((_, i) => i).filter((i) => !HOL.has(i));
const LASTREAL = REAL[REAL.length - 1];

// ---------- window arithmetic ----------
const dd = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const realDays = REAL.map((i) => DAY[i]);
const runs = [];
for (const d of realDays) { const last = runs[runs.length - 1]; if (last && dd(last[1], d) <= 7) last[1] = d; else runs.push([d, d]); }
const span = (rs) => rs.reduce((a, [x, y]) => a + dd(x, y) + 1, 0);
const plusDay = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const big = runs.findIndex((r, i) => i > 0 && dd(runs[i - 1][1], r[0]) > 7);
const gap = big > 0 ? [plusDay(runs[big - 1][1], 1), plusDay(runs[big][0], -1)] : null;
const sepRuns = big > 0 ? runs.slice(big) : runs;
const monday = (s) => { const t = new Date(s + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const weeks = [], tdPerWeek = {};
for (const d of realDays) { const w = monday(d); if (!(w in tdPerWeek)) { weeks.push(w); tdPerWeek[w] = 0; } tdPerWeek[w]++; }
const to = DAY[LASTREAL];
const from5 = realDays[realDays.length - 6];
const move = (s, a, b) => r1((spotOf.get(b + '|' + s) / spotOf.get(a + '|' + s) - 1) * 100, 2);
const firstIdxDay = (s) => realDays.find((d) => spotOf.has(d + '|' + s));
const meta = (mp) => ({
  days: REAL.length, snapshots: DAY.length, from: DAY[0], to,
  covered: span(runs), months: r1(span(runs) / 30.44, 2), gap,
  sep: { from: sepRuns[0][0], covered: span(sepRuns), months: r1(span(sepRuns) / 30.44, 2) },
  recent: { from: from5, to, moves: Object.fromEntries(['BANKNIFTY', 'NIFTY', 'SENSEX'].map((s) => [s, move(s, from5, to)])) },
  capital: 500000, marginPct: mp,
  bench: Object.fromEntries(['BANKNIFTY', 'NIFTY', 'SENSEX'].map((s) => [s, move(s, firstIdxDay(s), to)])),
  weeks, tdPerWeek, lastDay: to,
});

// ---------- settlements ----------
const OUTC = new Map();
for (const o of db.prepare('SELECT expiry e, symbol s, strike k, type t, settle_spot, intrinsic, finished_itm, settle_date FROM outcomes WHERE settle_date IS NOT NULL').all())
  OUTC.set(ckey(o.s, o.e, o.k, o.t), o);

// ---------- displayed lists ----------
function displayed(kind) {
  const out = [];
  for (const i of REAL) {
    const d = DAY[i], dir = path.join(ARCH, 'archive', d, kind === 'idx' ? 'indices' : 'stocks');
    if (!fs.existsSync(dir)) continue;
    const keys = new Set();
    if (kind === 'stk') {
      const f = path.join(dir, 'candidates.json.gz'); if (!fs.existsSync(f)) continue;
      for (const b of readGz(f).expiries || []) for (const r of b.candidates || []) keys.add(ckey(r.symbol, r.expiry || b.date, r.strike, r.type));
    } else {
      for (const f of ['banknifty', 'nifty', 'sensex']) {
        const p = path.join(dir, f + '.json.gz'); if (!fs.existsSync(p)) continue;
        for (const [e, b] of Object.entries(readGz(p).expiries || {})) for (const r of b.candidates || []) keys.add(ckey(f.toUpperCase(), b.date || e, r.strike, r.type));
      }
    }
    const ks = [...keys].filter((k) => byDayKey.has(d + '|' + k)).sort((a, b) => {
      const A = byDayKey.get(d + '|' + a), B = byDayKey.get(d + '|' + b);
      return A.s < B.s ? -1 : A.s > B.s ? 1 : A.e < B.e ? -1 : A.e > B.e ? 1 : A.k - B.k || (A.t < B.t ? -1 : A.t > B.t ? 1 : 0);
    });
    for (const k of ks) out.push([i, k]);
  }
  return out;
}

// ---------- company events (journey markers + the Results flag) ----------
const KINDS = new Set(['Results', 'Earnings call', 'Board meeting', 'AGM', 'EGM']);
const EVTS = new Map();   // sym -> Map(kind|date|origin -> [kind, date, firstSeen])
function loadEvents() {
  for (let i = 0; i < DAY.length; i++) {
    const d = DAY[i], dir = path.join(ARCH, 'archive', d, 'stocks');
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json.gz') || f === 'index.json.gz' || f === 'candidates.json.gz') continue;
      let x; try { x = readGz(path.join(dir, f)); } catch { continue; }
      const s = x.index; if (!s || !Array.isArray(x.events)) continue;
      const items = [];
      for (const e of x.events) if (e && e.date && e.source !== 'options') items.push([e.kind, e.date, e.source + '|' + (e.title || '')]);
      for (const fl of x.filings || []) if (fl && fl.publishedAt) items.push([fl.kind, fl.publishedAt.slice(0, 10), 'fil|' + (fl.title || '')]);
      for (const [kind, date, o] of items) {
        if (!KINDS.has(kind)) continue;
        if (!EVTS.has(s)) EVTS.set(s, new Map());
        const m = EVTS.get(s), k = kind + '|' + date + '|' + o;
        if (!m.has(k)) m.set(k, [kind, date, d]);
      }
    }
  }
}

// ---------- one lab ----------
function build(kind) {
  const isIdx = kind === 'idx', MP = isIdx ? 0.08 : 0.15;
  const disp = displayed(kind);
  const cIx = new Map(), contracts = [], scored = [];
  const newContract = (s, e, kk, t, lot) => {
    const k = ckey(s, e, kk, t), o = OUTC.get(k);
    const c = { s: sI.get(s), e: eI.get(e), k: +kk, c: t === 'CE' ? 1 : 0, lot };
    if (!isIdx) c.sec = secI.has(secOf.get(s)) ? secI.get(secOf.get(s)) : null;
    c.st = o ? 1 : 0; c.itm = o ? (o.finished_itm ? 1 : 0) : 0;
    c.set = o ? [o.settle_spot, r1(o.intrinsic, 2), o.settle_date] : null;
    return c;
  };
  for (const [i, k] of disp) if (!cIx.has(k)) {
    const [s, e, kk, t] = k.split('|');
    cIx.set(k, contracts.length); contracts.push(newContract(s, e, kk, t, byDayKey.get(DAY[i] + '|' + k).lot || lotOf.get(k)));
  }
  const sigma = new Map();
  for (const r of rows) if (r.cush > 0) { const z = r.d + '|' + r.s + '|' + r.e; if (!sigma.has(z)) sigma.set(z, Math.abs(r.k - r.spot) / r.cush); }
  const mkPath = (k) => bySeries.get(k).filter((r) => !HOL.has(dI.get(r.d))).map((r) => {
    const sg = sigma.get(r.d + '|' + r.s + '|' + r.e);
    return [dI.get(r.d), r.ltp, r.spot, r1(sg > 0 ? Math.abs(r.k - r.spot) / sg : null, 2), r.volume];
  });
  const openItm = (c, p) => { if (c.st || !p.length) return; const sp = p[p.length - 1][2]; c.itm = c.c ? (sp > c.k ? 1 : 0) : (sp < c.k ? 1 : 0); };
  const paths = [...cIx.keys()].map(mkPath);
  contracts.forEach((c, ci) => openItm(c, paths[ci]));
  for (const [i, k] of disp) {
    const r = byDayKey.get(DAY[i] + '|' + k), ci = cIx.get(k), c = contracts[ci], pth = paths[ci];
    const exitV = c.st ? c.set[1] : pth[pth.length - 1][1];
    let out = r21((r.ltp - exitV) / (MP * r.spot) * 100);
    if (!c.st && (i >= LASTREAL || i >= pth[pth.length - 1][0] || EXP[c.e] < DAY[LASTREAL])) out = null;
    const row = [ci, i, r.ltp, r1(r.cush, 2), r1(r.ltp / (MP * r.spot) * 100, 1), r1(r.conv, 0), r.dte, r.spot,
      r1(r.pop, 3), r1(r.delta, 3), r1(r.iv, 3), r1(r.vrp, 2), r1(r.tail, 2), r21(r.edge)];
    if (!isIdx) row.push([...(EVTS.get(r.s)?.values() || [])].some((e) => e[0] === 'Results' && e[2] <= DAY[i] && e[1] > DAY[i] && e[1] <= r.e) ? 1 : 0);
    row.push(out, r.volume, r.oi != null && c.lot ? Math.round(r.oi / c.lot) : null);
    scored.push(row);
  }
  const cols = ['ci', 'day', 'ltp', 'cush', 'rom', 'conv', 'dte', 'spot', 'pop', 'delta', 'iv', 'vrp', 'tail', 'edge'];
  if (!isIdx) cols.push('res');
  cols.push('out', 'vol', 'oil');

  // premium cards: contracts the bot sent that may never have been on the closing list
  const poolN = contracts.length;
  let premium = null;
  if (!isIdx && PREM) {
    premium = [];
    for (const p of PREM) {
      const k = ckey(p.s, p.e, p.k, p.t);
      if (!sI.has(p.s) || !eI.has(p.e)) { console.log('premium card for a symbol/expiry the archive never scored, skipped:', k); continue; }
      let ci = cIx.get(k);
      // a contract first listed after the archive's last close has no archived path; the
      // page marks it from the bot's snapshots and the live chain instead
      if (ci == null) { const c = newContract(p.s, p.e, p.k, p.t, expLot.get(p.s + '|' + p.e) ?? p.lot), pth = bySeries.has(k) ? mkPath(k) : []; openItm(c, pth); ci = contracts.length; cIx.set(k, ci); contracts.push(c); paths.push(pth); }
      const di = DAY.indexOf(p.day);
      let day, incl;
      if (di >= 0 && !HOL.has(di)) { day = di; incl = 1; } else { day = REAL.filter((i) => DAY[i] < p.day).pop(); incl = 0; }
      const c = contracts[ci], after = paths[ci].filter((q) => incl ? q[0] >= day : q[0] > day);
      const exitV = c.st ? c.set[1] : (after.length ? after[after.length - 1][1] : null);
      premium.push({ ci, day, incl, at: p.at, ltp: p.ltp, spot: p.spot, lot: expLot.get(p.s + '|' + p.e) ?? p.lot, conv: p.conv, cush: p.cush, pop: p.pop, dte: p.dte,
        out: exitV == null ? null : r21((p.ltp - exitV) / (MP * p.spot) * 100),
        // after the archive's last close: the bot's own snapshots and the live chain (cards.mjs)
        takeAt: p.takeAt ?? null, seen: p.seen ?? null, live: p.live ?? null,
        margin: p.margin ?? null, romReal: p.romReal ?? null, marginSrc: p.marginSrc ?? null });
    }
  }
  const J = { meta: { ...meta(MP), pool: poolN }, dict: { day: DAY, sym: SYM, exp: EXP, sector: SEC }, hol: [...HOL], cols, contracts, scored, paths, events: {} };
  if (premium) J.premium = premium;
  if (!isIdx) {
    for (const [s, m] of EVTS) if (sI.has(s)) J.events[sI.get(s)] = [...m.values()].sort((a, b) => a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);
  } else {
    const listed = new Map();
    for (const r of rows) if (IDX.has(r.s)) { if (!listed.has(r.s)) listed.set(r.s, new Set()); listed.get(r.s).add(r.e); }
    const isMonthly = (s, d) => {   // last listed expiry of its month AND in the month's final 9 days
      const same = [...listed.get(s)].filter((x) => x.slice(0, 7) === d.slice(0, 7)).sort();
      const end = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate();
      return same[same.length - 1] === d && end - +d.slice(8) < 9;
    };
    let w = 0, m = 0;
    for (const c of contracts) { c.wk = isMonthly(SYM[c.s], EXP[c.e]) ? 0 : 1; c.wk ? w++ : m++; }
    J.counts = { weekly: w, monthly: m };
  }
  return J;
}

loadEvents();
fs.mkdirSync(OUT, { recursive: true });
for (const [kind, f] of [['stk', 'lab.json'], ['idx', 'ilab.json']]) {
  const J = build(kind);
  fs.writeFileSync(path.join(OUT, f), JSON.stringify(J));
  console.log(f, 'contracts', J.contracts.length, 'scored', J.scored.length, J.premium ? 'premium ' + J.premium.length : '',
    'to', J.meta.to, 'holidays', J.hol.map((i) => DAY[i]).join(','));
}
