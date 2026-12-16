// The Gate Lab's selection, exit and stats logic, outside the browser, for testing gates.
// Mirrors the page exactly: check.mjs compares this against the rendered page.
import fs from 'node:fs';

export function load(file, kind) {
  const L = JSON.parse(fs.readFileSync(file, 'utf8'));
  const CO = {}; L.cols.forEach((c, i) => (CO[c] = i));
  const DAY = L.dict.day, SYM = L.dict.sym, EXP = L.dict.exp, CT = L.contracts, PATH = L.paths, M = L.meta;
  const isIdx = kind === 'idx';
  const MP = M.marginPct, BROKER = isIdx ? 0.08 : 0.2, FILL = isIdx ? 0.95 : 0.91, LEG = isIdx ? 40 : 50;
  const SORTED = L.scored.slice().sort((a, b) => a[CO.day] - b[CO.day]);
  const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const D = (r) => DAY[r[CO.day]];
  // F: {cush, rom, romMax, dte, dteMax, conv, res:'skip'|'allow', liq (default on), side:'ce'|'pe', idx, excl:Set}
  function passes(r, F) {
    const c = CT[r[CO.ci]];
    if (F.cush > 0 && !(r[CO.cush] >= F.cush)) return false;
    if (F.rom > 0 && !(r[CO.rom] >= F.rom)) return false;
    if (F.romMax > 0 && !(r[CO.rom] <= F.romMax)) return false;
    if (F.dte > 0 && !(r[CO.dte] >= F.dte)) return false;
    if (F.dteMax > 0 && !(r[CO.dte] <= F.dteMax)) return false;
    if (F.conv > 0 && !(r[CO.conv] >= F.conv)) return false;
    if (!isIdx && F.res === 'skip' && r[CO.res]) return false;
    if (F.liq !== 0 && !(r[CO.vol] > 0)) return false;
    if (F.side === 'ce' && !c.c) return false;
    if (F.side === 'pe' && c.c) return false;
    if (F.idx && F.idx !== 'all' && SYM[c.s] !== F.idx) return false;
    if (F.excl && F.excl.has(SYM[c.s])) return false;
    return true;
  }
  // one alert per contract, on the first day it clears the gate
  function select(F) {
    const seen = {}, out = [];
    for (const r of SORTED) { const ci = r[CO.ci]; if (seen[ci] || !passes(r, F)) continue; seen[ci] = 1; out.push(r); }
    return out;
  }
  // GTT at `take` of the credit on a close after entry; else settlement; else the last mark
  function exitOf(r, take = 0.5) {
    const c = CT[r[CO.ci]], credit = r[CO.ltp], lot = c.lot, m = MP * r[CO.spot] * lot, p = PATH[r[CO.ci]], exp = EXP[c.e];
    for (const [d, ltp] of p) {
      if (d <= r[CO.day]) continue;
      if ((credit - ltp) / credit >= take) return { roi: (take * credit * lot) / m * 100, rs: take * credit * lot, how: 'take', days: dayDiff(D(r), DAY[d]), d };
    }
    if (r[CO.out] == null) return null;
    const life = dayDiff(D(r), exp);
    if (c.st) return { roi: r[CO.out], rs: (r[CO.out] / 100) * m, how: 'expiry', days: life };
    const el = Math.min(life, dayDiff(D(r), M.lastDay));
    if (el < 1) return null;
    return { roi: r[CO.out], rs: (r[CO.out] / 100) * m, how: 'open', days: el };
  }
  // month = the page's "% a month on the capital tied up" (broker margin, fill haircut, brokerage)
  function stats(sel, { resolvedOnly = false } = {}) {
    let rsum = 0, rdays = 0, n = 0, itm = 0, hit = 0, worst = Infinity; const rois = [];
    for (const r of sel) {
      const x = exitOf(r); if (!x || (resolvedOnly && x.how === 'open')) continue;
      const bm = BROKER * r[CO.spot] * CT[r[CO.ci]].lot;
      rsum += x.rs * FILL - 2 * LEG; rdays += bm * Math.max(1, x.days); n++;
      rois.push(x.roi); if (x.how === 'take') hit++;
      const c = CT[r[CO.ci]]; if (c.itm && (c.st || !resolvedOnly)) itm++;
      worst = Math.min(worst, x.roi);
    }
    return { n, mean: n ? rois.reduce((a, b) => a + b, 0) / n : null, month: rdays ? (rsum / rdays) * 100 * 30 : null, itm, hit, worst: n ? worst : null, rsum };
  }
  const monday = (s) => { const t = new Date(s + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
  // ₹5L account, 60% deployment cap, one lot, highest ROM first, `perWeek` new trades a week
  function walk(rows, perWeek) {
    const limit = 300000, byDay = {}; rows.forEach((r) => (byDay[D(r)] = byDay[D(r)] || []).push(r));
    let used = 0; const open = [], took = [], wk = {};
    for (const d of Object.keys(byDay).sort()) {
      for (let i = open.length - 1; i >= 0; i--) if (open[i].out <= d) { used -= open[i].m; open.splice(i, 1); }
      const w = monday(d); let slots = perWeek - (wk[w] || 0);
      byDay[d].slice().sort((a, b) => b[CO.rom] - a[CO.rom]).forEach((r) => {
        if (slots <= 0) return; const x = exitOf(r); if (!x) return;
        const m = BROKER * r[CO.spot] * CT[r[CO.ci]].lot; if (used + m > limit) return; used += m;
        open.push({ m, out: x.d != null ? DAY[x.d] : EXP[CT[r[CO.ci]].e] }); took.push(x); wk[w] = (wk[w] || 0) + 1; slots--;
      });
    }
    const pnl = took.reduce((a, x) => a + x.rs * FILL - 2 * LEG, 0), pm = (pnl / 500000) * 100 / M.months;
    return { n: took.length, pm, py: (Math.pow(1 + pm / 100, 12) - 1) * 100 };
  }
  return { L, CO, DAY, SYM, EXP, CT, PATH, M, SORTED, passes, select, exitOf, stats, walk, D };
}
