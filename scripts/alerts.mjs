// ---------------------------------------------------------------------------
// Telegram conviction alerts.
//
// Runs at the end of stocks.yml (source "stocks") and data.yml (source
// "indices"). Each run compares the fresh snapshot against the tracked set in
// the `alerts-state` branch and sends ONE Telegram message with everything that
// changed:
//
//   NEW      crossed the threshold (stocks >= 70, indices >= 60)
//   MOVED    tracked, still above, score changed
//   DROPPED  tracked, fell below the threshold → untracked
//   LEFT     tracked, no longer scored at all → untracked
//
// Every message notifies with sound — the owner asked for no silent messages,
// score moves included.
//
// Entry is gated on the DISPLAYED list only (stocks: candidates.json top 24 per
// expiry; indices: each expiry's candidate list). Once tracked, a stock is
// followed through its own file, which scores more strikes than the cross-
// universe list shows, so leaving the top 24 does not end tracking by itself.
//
// Delivery is at-least-once: state is written only after Telegram accepts the
// message, so a failed send is retried by the next run instead of vanishing.
// A missing state file "arms" instead: one message listing what is
// already above the bar, so switching alerts on neither floods nor hides it.
//
// The pure pieces (collect*, diff, format*, isMonthly) are unit-tested in
// alerts.test.mjs; main() is the thin I/O shell around them.
// ---------------------------------------------------------------------------

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// A third feed, "stocks-sharp" (owner's call, 2026-11-01): the PREMIUM stream. It
// runs in addition to the two above, never instead — same stock data, its own
// state file (stocks-sharp.json), a stricter entry gate, and NEW entries sent as
// premium image cards (premium.mjs). Rows stay source "stocks" (that key picks the
// margin proxy); the FEED key is what picks gates, rules, state and header.
export const SHARP = "stocks-sharp";
export const FEEDS = {
  stocks: { data: "stocks", title: "Stocks", icon: "📈" },
  indices: { data: "indices", title: "Indices", icon: "🏛" },
  [SHARP]: { data: "stocks", title: "Premium", icon: "💎" },
};

// Dec 2026 rework (owner's call): Premium and Indices run the Gate Lab's "Recommended"
// gates, each of which passed a five-part out-of-sample test on the EOD archive
// (neighbouring settings, a time split, forward trades after the gate was frozen, random
// baskets, concentration). The plain Stocks feed is retired (its step was removed from
// stocks.yml); its defaults stay only so old state and tests still read.
//   Premium: conviction 65+ · cushion 1.2σ+ · ROM 3%+ · 5–20 days · no known results
//            before expiry · traded today · best strike per stock + expiry
//            (archive to 16 Dec: 55 alerts, 1 in the money, worst −2.7%)
//   Indices: conviction 40+ · cushion 1.5σ+ · ROM 2%+ · 7–16 days · traded today ·
//            best strike per index + expiry · not on expiry day. Both sides alert, puts
//            highlighted: in the archive all 7 in-the-money results were calls.
export const DEFAULT_THRESHOLDS = { stocks: 70, indices: 40, [SHARP]: 65 };
// Minimum return on capital (ROM %, see romPct) for a contract to START being
// tracked. Owner's call (2026-10-01) to cut alert volume: a 70+ stock must
// also return 5%+. (Indices had a 3% bar until 2026-10-03; cushion replaced
// it — see below.) Entry only — ROM shrinks as the
// option decays in the seller's favour, so using it to exit would spam drops.
export const DEFAULT_MIN_ROM = { stocks: 5, indices: 2, [SHARP]: 3 };
// Index gate (2026-10-03, owner's rule, measured on the EOD archive): an index
// contract qualifies on CUSHION IN FORECAST SIGMAS, not days or percent — sigma
// already contains the horizon. Archive outcomes to 2 Oct, settled index trades at
// cushion ≥ 1.5σ: 136 at conviction 40+ (0 finished ITM, worst +0.5%), 65 at 50+,
// only 7 at 60+. The 1.25–1.5σ band had the losers (worst −3.2% at 40+), hence 1.5.
// Conviction is 60, not 40, for VOLUME: ~80 index contracts pass 40+ · 1.5σ at
// any moment intraday (replayed 28 Sep–1 Oct) — the archive counts one snapshot
// a day, the bot sees every 10-minute run. Measured on indices ONLY — stocks stay
// on conviction / ROM / days to expiry.
// Premium: 1.25σ on stocks is the owner's floor (2026-11-01). Unlike the index
// 1.5σ it is NOT calibrated on the archive — nobody has run the cushion cut on
// the stock book yet.
export const DEFAULT_MIN_CUSHION = { stocks: 0, indices: 1.5, [SHARP]: 1.2 };
// Stocks need at least this many days to expiry (owner's existing rule).
export const DEFAULT_MIN_DTE = { stocks: 5, indices: 7, [SHARP]: 5 };
// A ceiling on days to expiry (0 = none). Near-expiry premium is where the archive's
// sellers made money: 11–20 days was the only horizon positive on its own, and both
// gates collapse past ~25-30 days (stocks) / ~18 days (indices).
export const DEFAULT_MAX_DTE = { stocks: 0, indices: 16, [SHARP]: 20 };
// The contract must have traded in the session (volume > 0): a quote nobody traded is
// the stale-price trap the screener's quote gate exists for.
export const DEFAULT_REQUIRE_TRADED = { stocks: false, indices: true, [SHARP]: true };
// Premium skips any contract with a Results date already known on the entry day
// that falls inside its life (entry day → expiry). Entry only, like every gate.
export const DEFAULT_SKIP_RESULTS = { stocks: false, indices: false, [SHARP]: true };
/** Every default gate in the shape thresholdsFromEnv() returns. */
export const DEFAULT_GATES = { ...DEFAULT_THRESHOLDS, rom: DEFAULT_MIN_ROM, cushion: DEFAULT_MIN_CUSHION, dte: DEFAULT_MIN_DTE,
  maxDte: DEFAULT_MAX_DTE, traded: DEFAULT_REQUIRE_TRADED, results: DEFAULT_SKIP_RESULTS };
// Anti-noise rules, indices only (owner's call, 2026-10-01). Index scores sit
// around the 60 bar and move a point most 10-minute runs, which produced
// ~40-60 messages a day. Stocks keep every move (their volume is low).
//   moveMin     report a move only when the score has moved this far since it
//               was last reported
//   exitBuffer  DROPPED only below threshold − exitBuffer (57 for indices)
//   leftAfter   REMOVED only after this many consecutive runs off the list
//   bestPerCard  only the best qualifying strike per underlying + expiry may
//               enter (2026-10-03): a ladder of neighbouring strikes is one trade
//   noExpiryDay  no entry on expiry day — the archive's entries are post-close,
//               so a same-day sale was never measured
// Every contract is announced NEW once in its life, both sources (state
// `announced`); a re-cross after DROPPED is tracked again silently.
export const RULES = {
  stocks: { moveMin: 1, exitBuffer: 0, leftAfter: 1, bestPerCard: false, noExpiryDay: false },
  [SHARP]: { moveMin: 1, exitBuffer: 0, leftAfter: 1, bestPerCard: true, noExpiryDay: false },
  indices: { moveMin: 3, exitBuffer: 3, leftAfter: 2, bestPerCard: true, noExpiryDay: true },
};
// The scorer's own margin proxies (analytics.mjs / INDEX_SELL_OPTS): capital
// deployed per lot ≈ this share of spot × lot. ROM in the alert uses the same
// number the conviction score was normalised by, so the two agree.
export const MARGIN_PCT = { stocks: 0.15, indices: 0.08 };
const SCREENER_URL = "https://jazzeshwolf.github.io/xerxes/";
const TG_LIMIT = 3900; // Telegram caps a message at 4096 chars; leave headroom.
const INDEX_FILES = { nifty: "NIFTY", banknifty: "BANKNIFTY", sensex: "SENSEX" };
// The heartbeat goes out on the first premium run at or after the close. It rode the
// plain Stocks feed until that was retired (Dec 2026); the premium step runs in the same
// stock job, so it still lands on the real scheduler (cron-job.org).
export const HEARTBEAT_FEED = SHARP;
const CLOSE_IST_MINUTES = 15 * 60 + 30;
// Scores are only compared while the market is open. Outside it a rebuild
// re-prices the SAME closing quotes with less time to expiry (time is measured
// by the wall clock), so fair value falls and conviction drifts up with nothing
// traded. Seen live: a GitHub schedule run fired ~7 h late at 23:17 IST and
// announced BANKNIFTY 66→69 on identical prices.
const OPEN_IST_MINUTES = 9 * 60 + 15;
const LAST_IST_MINUTES = 15 * 60 + 50;

/** Weekday and between the open and just after the close, IST. */
export function inAlertWindow(d) {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const dow = ist.getUTCDay();
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return dow >= 1 && dow <= 5 && m >= OPEN_IST_MINUTES && m <= LAST_IST_MINUTES;
}

// --- time helpers ---------------------------------------------------------

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
export const istDate = (d = new Date()) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
export const istTime = (d = new Date()) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
const istMinutes = (d) => {
  const [h, m] = istTime(d).split(":").map(Number);
  return h * 60 + m;
};

/** Monthly = the LAST listed expiry of its month, and in the month's final 9
 *  days. Neither half works alone:
 *   - by date only, a weekly can sit 8 days from month end (NIFTY 22 Sep, a week
 *     before the 29 Sep monthly) while a holiday pulls a monthly back to the
 *     same distance (NIFTY Nov 2026: Tue 24 → Mon 23);
 *   - by list only, a truncated list could end the month on a weekly.
 *  The builder always keeps the monthlies, so "last listed in the month" is
 *  reliable, and the date window guards the truncation case. */
export function isMonthly(date, listed = [date]) {
  const [y, m, d] = date.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const laterSameMonth = listed.some((x) => x.slice(0, 7) === date.slice(0, 7) && x > date);
  return !laterSameMonth && d > daysInMonth - 9;
}

const key = (sym, expiry, strike, type) => `${sym}|${expiry}|${strike}|${type}`;

// --- results warnings (stocks) ------------------------------------------------
// A stock card says when results land before its expiry. Added 2026-10-27 after
// a LAURUSLABS 2360 CE alert went out with results two days away (NSE calendar,
// 29 Oct) and nothing on the card said so. Warning only, by the owner's choice:
// which trades alert is unchanged. Results-type events only — corporate actions
// stay on the screener, where the grey marker covers them.

/** Same-day order: the results themselves, then the board meeting, then the call. */
const EARNINGS_RANK = { Results: 0, "Board meeting": 1, "Earnings call": 2 };

/** Dated results-type events from a stock file's `events`, slimmed for state. */
export function earningsDates(events) {
  return (Array.isArray(events) ? events : [])
    .filter((e) => e?.date && e.kind in EARNINGS_RANK)
    .map(({ kind, date }) => ({ kind, date }))
    .sort((a, b) => (a.date === b.date ? EARNINGS_RANK[a.kind] - EARNINGS_RANK[b.kind] : a.date < b.date ? -1 : 1))
    .slice(0, 4);
}

/** The first results-type event inside a trade's life (today → expiry day), or null. */
export function earningsBefore(earnings, expiry, today) {
  return (earnings ?? []).find((e) => e.date >= today && e.date <= expiry) ?? null;
}

// --- results announced after a premium card (owner's ask, 2026-11-04) -------
// The premium gate skips results that are KNOWN on the entry day. It can't skip
// a date nobody has published yet: RVNL 202.5 CE got its card on 2 Nov, NSE
// listed results for 13 Nov only on 4 Nov, and nothing said so — by then the
// contract had dropped below 70 and wasn't even tracked. So this follows every
// contract a premium card went out for (`announced`, until expiry), tracked or
// not, and warns once per (contract, results date) when a Results date appears
// inside its life. A rescheduled date warns again.

/** Contracts to warn about now. Pure. `announced` is {key: expiry}, `earningsOf`
 *  {symbol: [{kind, date}]}, `warned` {key: date already warned}. */
export function resultsWarnings(announced, earningsOf, warned, today) {
  const out = [];
  for (const [k, expiry] of Object.entries(announced ?? {})) {
    if (!(expiry >= today)) continue;
    const [symbol, , strike, type] = k.split("|");
    const date = (earningsOf?.[symbol] ?? []).find((e) => e.kind === "Results" && e.date >= today && e.date <= expiry)?.date;
    if (!date || warned?.[k] === date) continue;
    out.push({ key: k, symbol, expiry, strike: Number(strike), type, date });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

/** Every Results date the premium feed has seen, per stock, kept until it has
 *  passed. The stock data can lose a known date for a run when one NSE call
 *  fails — on 9 Nov KALYANKJIL's 10 Nov results vanished for the 15:01-15:45 runs
 *  and three premium cards went out in that gap. The fix upstream keeps the date
 *  in the data; this is the second layer: once seen, a date gates and warns until
 *  it passes, whatever a later run's data says. A date that is moved later stays
 *  remembered until the old day goes by — the safe error for a seller. Pure. */
export function rememberResults(known, earningsOf, today) {
  const out = {};
  const add = (sym, d) => { if (d && d >= today) (out[sym] ??= new Set()).add(d); };
  for (const [sym, dates] of Object.entries(known ?? {})) for (const d of dates ?? []) add(sym, d);
  for (const [sym, evs] of Object.entries(earningsOf ?? {}))
    for (const e of evs ?? []) if (e?.kind === "Results") add(sym, e.date);
  return Object.fromEntries(Object.entries(out).map(([sym, set]) => [sym, [...set].sort()]));
}

/** Stamp each row with the earliest remembered Results date inside its life when
 *  its own data has none, or only a later one. Mutates `rows`, which are built
 *  fresh each run and never saved as they are. */
export function applyKnownResults(rows, known, today) {
  for (const r of rows.values()) {
    const d = (known?.[r.symbol] ?? []).find((x) => x >= today && x <= r.expiry);
    if (!d) continue;
    const cur = resultsInLife(r, today);
    if (!cur || d < cur) r.nextResults = d;
  }
}

/** The contract's current quote from a stock file's chain, or null. Pure. */
export function chainQuote(file, expiry, strike, type) {
  const e = Object.values(file?.expiries ?? {}).find((x) => x.date === expiry);
  const r = (e?.chain ?? []).find((x) => x.strike === strike && x.type === type);
  return r ? { ltp: r.ltp ?? null, bid: r.bid ?? null, ask: r.ask ?? null, spot: file?.spot?.price ?? null } : null;
}

/** One message for every warning this run. `quotes` and `cards` are keyed like
 *  `announced`; either may be missing a contract, and then that line is left out. */
export function formatResultsWarnings(list, { when, today, quotes = {}, cards = {} }) {
  if (!list.length) return null;
  const wd = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  const p2 = (n) => Number(n).toFixed(2);
  const blocks = list.map((w) => {
    const q = quotes[w.key];
    const c = cards[w.key];
    const inDays = daysLeft(w.date, today);
    const before = daysLeft(w.expiry, w.date);
    const lines = [
      `<b>${esc(w.symbol)} ${w.strike} ${w.type} · ${dm(w.expiry)}</b>`,
      `Results <b>${wd(w.date)} ${dm(w.date)}</b> (${inDays === 0 ? "today" : inDays === 1 ? "tomorrow" : `in ${inDays} days`})` +
        `${before > 0 ? `, ${before} day${before === 1 ? "" : "s"} before expiry` : ", on expiry day"}`,
    ];
    const price = [c?.ltp != null ? `card at ₹${p2(c.ltp)}${c.date ? ` (${dm(c.date)})` : ""}` : null,
      q?.ltp != null ? `now ₹${p2(q.ltp)}${q.bid != null && q.ask != null ? ` (bid ${p2(q.bid)} / ask ${p2(q.ask)})` : ""}` : null]
      .filter(Boolean).join(" · ");
    if (price) lines.push(price.charAt(0).toUpperCase() + price.slice(1));
    if (q?.spot) lines.push(`Spot ₹${p2(q.spot)} · strike ${((Math.abs(w.strike - q.spot) / q.spot) * 100).toFixed(1)}% away`);
    return lines.join("\n");
  });
  return [
    `💎 <b>Xerxes · Premium</b> · ${when} IST`,
    `⚠️ <b>Results announced before your expiry</b>`,
    "",
    blocks.join("\n\n"),
    "",
    `<i>${list.length > 1 ? "These premium cards" : "This premium card"} went out with no results date on file. New premium alerts skip known results; this follows up on cards already sent.</i>`,
    `<a href="${SCREENER_URL}">Open screener</a>`,
  ].join("\n");
}

// --- collecting the current snapshot --------------------------------------

/**
 * Stocks. `candidates` is candidates.json; `stockFiles` maps file slug → that
 * stock's JSON. Returns every scored strike, flagging which ones are on the
 * displayed list (the only ones allowed to START tracking), plus the set of
 * symbols whose file was refreshed after `sinceAsOf`.
 */
export function collectStocks(candidates, stockFiles, sinceAsOf = null) {
  const rows = new Map();
  const fresh = new Set();
  const spotOf = {};
  const earnOf = {};
  for (const [slug, f] of Object.entries(stockFiles)) {
    if (!f || f.stale) continue;
    const sym = f.index ?? slug;
    spotOf[sym] = f.spot?.price ?? null;
    earnOf[sym] = earningsDates(f.events);
    if (!sinceAsOf || (f.asOf && f.asOf > sinceAsOf)) fresh.add(sym);
    for (const e of Object.values(f.expiries ?? {})) {
      for (const c of e.candidates ?? []) {
        if (c.conviction == null) continue;
        rows.set(key(sym, e.date, c.strike, c.type), {
          source: "stocks", symbol: sym, name: f.name, expiry: e.date, dte: e.dte,
          strike: c.strike, type: c.type, conviction: c.conviction, ltp: c.ltp,
          lot: e.lotSize ?? f.lotSize, credit: Math.round(c.ltp * (e.lotSize ?? f.lotSize)), kind: "Monthly", displayed: false, volume: c.volume ?? null,
          spot: spotOf[sym], pop: c.pProfit ?? null, cushion: cushionOf(c),
          earnings: earnOf[sym], quotedAt: f.quotedAt ?? f.asOf ?? null,
        });
      }
    }
  }
  for (const block of candidates?.expiries ?? []) {
    for (const c of block.candidates ?? []) {
      const k = key(c.symbol, c.expiry, c.strike, c.type);
      const lot = c.lot ?? (c.creditPerLot && c.ltp ? Math.round(c.creditPerLot / c.ltp) : rows.get(k)?.lot);
      rows.set(k, {
        ...(rows.get(k) ?? {}),
        source: "stocks", symbol: c.symbol, name: c.name, expiry: c.expiry, dte: c.dte,
        strike: c.strike, type: c.type, conviction: c.conviction, ltp: c.ltp,
        lot, credit: c.creditPerLot ?? Math.round(c.ltp * (lot ?? 0)), kind: "Monthly",
        spot: spotOf[c.symbol] ?? rows.get(k)?.spot ?? null, pop: c.pProfit ?? rows.get(k)?.pop ?? null,
        cushion: cushionOf(c) ?? rows.get(k)?.cushion ?? null,
        volume: c.volume ?? rows.get(k)?.volume ?? null,
        earnings: earnOf[c.symbol] ?? rows.get(k)?.earnings ?? [],
        // Stamped by build-stocks.mjs; undefined on a candidates.json older than
        // the stamp, which resultsInLife() then covers from `earnings`.
        nextResults: c.nextResults,
        quotedAt: c.quotedAt ?? rows.get(k)?.quotedAt ?? null,
        // Real exchange margin per lot + return on it (display only, never gated).
        margin: c.margin ?? null, romReal: c.romReal ?? null,
        // The full scored candidate, for the premium card. Not kept in state.
        cand: c,
        displayed: true, slot: block.slot,
      });
      fresh.add(c.symbol);
    }
  }
  return { rows, isFresh: (t) => fresh.has(t.symbol), earningsOf: earnOf };
}

/**
 * Indices. `indexFiles` maps NIFTY/BANKNIFTY/SENSEX → snapshot JSON. An index
 * counts as fresh only when its asOf moved past the one this state last saw, so
 * a failed build (which leaves the old committed file in place) raises nothing.
 */
export function collectIndices(indexFiles, lastAsOf = {}) {
  const rows = new Map();
  const fresh = new Set();
  const asOf = {};
  for (const [sym, f] of Object.entries(indexFiles)) {
    if (!f || f.stale || !f.asOf) continue;
    asOf[sym] = f.asOf;
    if (!lastAsOf[sym] || f.asOf > lastAsOf[sym]) fresh.add(sym);
    const listed = Object.values(f.expiries ?? {}).map((e) => e.date);
    for (const e of Object.values(f.expiries ?? {})) {
      for (const c of e.candidates ?? []) {
        if (c.conviction == null) continue;
        rows.set(key(sym, e.date, c.strike, c.type), {
          source: "indices", symbol: sym, name: f.name, expiry: e.date, dte: e.dte,
          strike: c.strike, type: c.type, conviction: c.conviction, ltp: c.ltp,
          lot: e.lotSize ?? f.lotSize, credit: Math.round(c.ltp * (e.lotSize ?? f.lotSize)),
          spot: f.spot?.price ?? null, pop: c.pProfit ?? null, cushion: cushionOf(c),
          kind: isMonthly(e.date, listed) ? "Monthly" : "Weekly", displayed: true, volume: c.volume ?? null,
        });
      }
    }
  }
  return { rows, isFresh: (t) => fresh.has(t.symbol), asOf, anyFresh: fresh.size > 0 };
}

// --- the diff ---------------------------------------------------------------

const snapshotOf = (r) => ({
  source: r.source, symbol: r.symbol, name: r.name, expiry: r.expiry, strike: r.strike, type: r.type,
  conviction: r.conviction, ltp: r.ltp, lot: r.lot, kind: r.kind,
  // Kept so an OFF LIST row can still show its last ROM / POP.
  credit: r.credit, spot: r.spot ?? null, pop: r.pop ?? null, cushion: r.cushion ?? null, dte: r.dte ?? null,
  // Results dates ride along so end-of-day and snapshot cards can warn too.
  ...(r.earnings?.length ? { earnings: r.earnings } : {}),
  // Real exchange margin, when the build could fetch it (display only).
  ...(r.margin ? { margin: r.margin, romReal: r.romReal ?? null } : {}),
});

/** Cushion in FORECAST sigmas. `cushionSigma` (IV-based) is a different measure and
 *  only a fallback when the forecast one is missing; the 1.5 floor is calibrated
 *  on `cushionSigmaF`. */
export const cushionOf = (c) => c?.cushionSigmaF ?? c?.cushionSigma ?? null;

/** Credit ÷ capital (margin proxy × spot × lot), in %. null when an input is missing. */
export function romPct(r) {
  const cap = r?.spot && r?.lot && r?.credit != null ? MARGIN_PCT[r.source] * r.spot * r.lot : null;
  return cap ? (r.credit / cap) * 100 : null;
}

/** The first Results date inside a row's life (today → expiry), or null. Uses
 *  the build's `nextResults` stamp; a row without one (older candidates.json)
 *  falls back to the stock file's results-type events, Results kind only. */
export function resultsInLife(r, today) {
  if (r.nextResults !== undefined) return r.nextResults && r.nextResults >= today ? r.nextResults : null;
  return (r.earnings ?? []).find((e) => e.kind === "Results" && e.date >= today && e.date <= r.expiry)?.date ?? null;
}

/** The entry gate: may this contract START being tracked? A missing input that a
 *  gate needs means no — the bot never fires on something it can't verify. */
export function qualifies(r, { threshold, minRom = 0, minCushion = 0, minDte = 0, maxDte = 0, requireTraded = false, skipResults = false }, today) {
  if (!(r.conviction >= threshold)) return false;
  if (skipResults && resultsInLife(r, today)) return false;
  if (minRom > 0 && !(romPct(r) >= minRom)) return false;
  if (minCushion > 0 && !(r.cushion >= minCushion)) return false;
  if (minDte > 0 || maxDte > 0) {
    const dte = r.dte ?? (today ? daysLeft(r.expiry, today) : null);
    if (minDte > 0 && !(dte >= minDte)) return false;
    if (maxDte > 0 && !(dte <= maxDte)) return false;
  }
  if (requireTraded && !(r.volume > 0)) return false;
  return true;
}

/**
 * Compare tracked state with the current rows. Pure: returns the events and
 * the next tracked map, never mutates its inputs.
 */
export function diff(tracked, current, {
  threshold, today, isFresh, minRom = 0, minCushion = 0, minDte = 0, maxDte = 0, requireTraded = false, skipResults = false,
  moveMin = 1, exitBuffer = 0, leftAfter = 1, announced = null, bestPerCard = false, noExpiryDay = false,
}) {
  const next = {};
  const events = [];
  for (const [k, t] of Object.entries(tracked)) {
    if (t.expiry < today) continue; // expired: drop quietly
    if (!isFresh(t)) {
      next[k] = t; // no fresh data for this name this run — hold, say nothing
      continue;
    }
    // `reported` is the score last announced; moves are measured from it, so
    // several small steps add up to one reportable move.
    const reported = t.reported ?? t.conviction;
    const r = current.get(k);
    if (!r) {
      const missing = (t.missing ?? 0) + 1;
      if (t.expiry === today || missing >= leftAfter) {
        events.push({ kind: "LEFT", from: reported, row: t, expiring: t.expiry === today });
      } else {
        next[k] = { ...t, missing }; // one miss: often back next run, say nothing yet
      }
    } else if (r.conviction < threshold - exitBuffer) {
      events.push({ kind: "DROPPED", from: reported, row: r });
    } else {
      const moved = Math.abs(r.conviction - reported) >= moveMin;
      if (moved) events.push({ kind: "MOVED", from: reported, row: r });
      next[k] = { ...snapshotOf(r), reported: moved ? r.conviction : reported };
    }
  }
  // Entry gate only (conviction / ROM / cushion / days). Exits stay conviction-based:
  // ROM and cushion both drift as the trade ages, and exiting on them would
  // announce winners as drops.
  let entries = [...current].filter(([k, r]) => !(k in tracked) && r.displayed && r.expiry >= today
    && !(noExpiryDay && r.expiry === today)
    && qualifies(r, { threshold, minRom, minCushion, minDte, maxDte, requireTraded, skipResults }, today));
  if (bestPerCard) {
    // One strike per underlying + expiry: the highest conviction, then the most
    // cushion. Neighbouring strikes on one ladder are the same trade.
    const best = new Map();
    const better = (a, b) => a.conviction - b.conviction || (a.cushion ?? 0) - (b.cushion ?? 0) || a.strike - b.strike;
    for (const [k, r] of current) {
      if (!r.displayed || !qualifies(r, { threshold, minRom, minCushion, minDte, maxDte, requireTraded, skipResults }, today)) continue;
      const g = `${r.symbol}|${r.expiry}`;
      if (!best.has(g) || better(r, best.get(g)[1]) > 0) best.set(g, [k, r]);
    }
    const winners = new Set([...best.values()].map(([k]) => k));
    entries = entries.filter(([k]) => winners.has(k));
  }
  for (const [k, r] of entries) {
    // A contract that just dropped out this run is not re-entered in the same run.
    if (events.some((e) => key(e.row.symbol, e.row.expiry, e.row.strike, e.row.type) === k)) continue;
    next[k] = { ...snapshotOf(r), reported: r.conviction };
    // Announced before (dropped and came back): track it again, quietly. Each
    // contract is announced once in its life.
    if (announced?.has(k)) continue;
    events.push({ kind: "NEW", row: r });
  }
  const order = { NEW: 0, DROPPED: 1, LEFT: 2, MOVED: 3 };
  events.sort((a, b) => order[a.kind] - order[b.kind] || b.row.conviction - a.row.conviction);
  return { events, tracked: next };
}

/** Once-ever dedupe state: { key: expiry }, pruned once the expiry has passed.
 *  A v2 state stored { date, keys } for one day only; its keys are carried over. */
export function loadAnnounced(stored, today) {
  const map = Array.isArray(stored?.keys)
    ? Object.fromEntries(stored.keys.map((k) => [k, k.split("|")[1]]))
    : { ...(stored ?? {}) };
  for (const [k, exp] of Object.entries(map)) if (!(exp >= today)) delete map[k];
  return map;
}

// --- formatting -------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

// Telegram has no table markup, so each section is a <pre> block with padded
// columns: monospace keeps them aligned. Rows are kept to ~34 characters so
// they fit a phone held upright without wrapping, which would break the
// alignment. Emoji go only at a row's END, where their double width can't
// shift a later column.

const ROWS_PER_BLOCK = 30;

/** Render rows as an aligned monospace table. `align` is "l"/"r" per column. */
export function table(head, rows, align) {
  const all = [head, ...rows.filter((r) => r.cells).map((r) => r.cells)];
  const w = head.map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
  const fmt = (cells) =>
    cells.map((c, i) => (align[i] === "r" ? String(c).padStart(w[i]) : String(c).padEnd(w[i]))).join(" ").trimEnd();
  return [fmt(head), ...rows.map((r) => {
    if (r.divider) return r.divider;
    return fmt(r.cells) + (r.mark ? " " + r.mark : "");
  })].join("\n");
}

// ≥ ₹100 to one decimal, so a premium never needs more than 5 characters.
const num = (n) => (n >= 1000 ? Math.round(n).toLocaleString("en-IN")
  : n >= 100 ? String(Number(Number(n).toFixed(1))) : String(Number(Number(n).toFixed(2))));
const lakh = (n) => Math.round(n).toLocaleString("en-IN");
const daysLeft = (expiry, today) =>
  Math.round((Date.parse(expiry + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000);

/**
 * One card per (underlying, expiry): a bold header outside the grid, then a
 * single <pre> holding NEW / OUT / MOVED sections whose columns line up with
 * each other. Strike + type is the row key — symbol and expiry live in the
 * header, which is what keeps rows short enough for a phone.
 */
function card(events, { threshold, today }) {
  const r0 = events[0].row;
  const dte = daysLeft(r0.expiry, today);
  const kind = r0.source === "indices" ? `${r0.kind} · ` : "";
  const left = dte <= 0 ? "expires today" : dte === 1 ? "1 day left" : `${dte} days left`;
  // Results before this expiry: one line under the header, outside the <pre>, so
  // the 28-char row width is untouched. Any row in the card may carry the dates.
  const earn = r0.source === "stocks"
    ? earningsBefore(events.map((e) => e.row.earnings).find((x) => x?.length), r0.expiry, today)
    : null;
  const inDays = earn ? daysLeft(earn.date, today) : null;
  const warn = earn
    ? `\n⚠️ <b>${esc(earn.kind)} ${dm(earn.date)}</b> (${inDays === 0 ? "today" : inDays === 1 ? "tomorrow" : `in ${inDays} days`}) — before expiry`
    : "";
  const isIndexCard = r0.source === "indices";
  const putNew = isIndexCard && events.some((e) => e.kind === "NEW" && e.row.type === "PE");
  const head = `<b>${esc(r0.symbol)} · ${dm(r0.expiry)}</b>${putNew ? " · 🟢 put" : ""}\n${kind}${left} · lot ${lakh(r0.lot)}${warn}`;

  const romOf = (r) => {
    const v = romPct(r);
    return v == null ? "–" : v.toFixed(1);
  };
  const popOf = (r) => (r.pop == null ? "–" : String(Math.round(r.pop * 100)));
  const key = (r) => `${r.strike}${r.type}`;
  const convOf = (e) =>
    e.kind === "NEW" || e.kind === "HELD" ? String(e.row.conviction) : e.kind === "LEFT" ? `${e.from}→–` : `${e.from}→${e.row.conviction}`;

  // Sections, in reading order. Exits are split by reason so the reason is the
  // section title rather than a column — one column fewer on a phone.
  // Index NEW entries are split by side, puts first: the side the archive favours.
  const newEv = events.filter((e) => e.kind === "NEW");
  const sections = [
    ...(isIndexCard
      ? [[`NEW PE`, newEv.filter((e) => e.row.type === "PE")], [`NEW CE`, newEv.filter((e) => e.row.type !== "PE")]]
      : [[`NEW`, newEv]]),
    [`ABOVE`, events.filter((e) => e.kind === "HELD").sort((a, b) => b.row.conviction - a.row.conviction)],
    [`MOVED`, events.filter((e) => e.kind === "MOVED")],
    [`DROPPED`, events.filter((e) => e.kind === "DROPPED")],
    [`REMOVED`, events.filter((e) => e.kind === "LEFT" && !e.expiring)],
    [`EXPIRED`, events.filter((e) => e.kind === "LEFT" && e.expiring)],
  ].filter(([, evs]) => evs.length);

  // Every row in a card carries the same columns, so they share one set of widths.
  // Indices lead with CUSH (σ) — their gate — and carry ROM too (owner's call,
  // 2026-10-07), which takes index rows past the 28-char phone width: the owner
  // chose a slight sideways scroll over dropping POP or CUSH. Stocks stay ≤ 28.
  const prem = (e) => (e.row.ltp == null ? "–" : num(e.row.ltp));
  const cushOf = (r) => (r.cushion == null ? "–" : Number(r.cushion).toFixed(2));
  const isIndex = r0.source === "indices";
  const HEAD = isIndex ? ["", "CONV", "CUSH", "PREM", "ROM", "POP"] : ["", "CONV", "PREM", "ROM", "POP"];
  const cells = isIndex
    ? (e) => [key(e.row), convOf(e), cushOf(e.row), prem(e), romOf(e.row), popOf(e.row)]
    : (e) => [key(e.row), convOf(e), prem(e), romOf(e.row), popOf(e.row)];
  const all = events.map(cells);
  const w = HEAD.map((_, i) =>
    Math.max(i === 0 ? Math.max(...sections.map(([t]) => t.length)) : HEAD[i].length,
      ...all.map((c) => c[i].length)));
  const fmt = (c) => [c[0].padEnd(w[0]), ...c.slice(1).map((v, i) => v.padStart(w[i + 1]))].join(" ").trimEnd();

  const body = sections.map(([title, evs]) =>
    [fmt([title, ...HEAD.slice(1)]), ...evs.map((e) => fmt(cells(e)))].join("\n"));
  return `${head}\n<pre>${esc(body.join("\n\n"))}</pre>`;
}

/** Cards ordered so fresh entries lead: groups holding a NEW first (highest
 *  conviction first), then the rest by expiry. */
function cards(events, opts) {
  const groups = new Map();
  for (const e of events) {
    const k = `${e.row.symbol}|${e.row.expiry}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const top = (evs) => Math.max(-1, ...evs.filter((e) => e.kind === "NEW").map((e) => e.row.conviction));
  // Index cards holding a new PUT lead (the highlighted side), then the rest as before.
  const put = (evs) => (evs.some((e) => e.kind === "NEW" && e.row.source === "indices" && e.row.type === "PE") ? 1 : 0);
  return [...groups.values()]
    .sort((x, y) => put(y) - put(x) || top(y) - top(x) || x[0].row.expiry.localeCompare(y[0].row.expiry) || x[0].row.symbol.localeCompare(y[0].row.symbol))
    .flatMap((evs) => {
      // A very large group is split so no <pre> ever straddles two messages.
      const parts = [];
      for (let i = 0; i < evs.length; i += ROWS_PER_BLOCK) parts.push(card(evs.slice(i, i + ROWS_PER_BLOCK), opts));
      return parts;
    });
}

/** One message per run (split only if Telegram's length cap forces it). */
/** "conviction 40+ · cushion 1.5σ+" — the entry gate in words, for headers. */
export function gateText({ threshold, minRom = 0, minCushion = 0, minDte = 0, maxDte = 0, requireTraded = false, skipResults = false }, source = null) {
  const days = minDte && maxDte ? `${minDte}–${maxDte} days` : maxDte ? `≤ ${maxDte} days` : minDte ? `${minDte}+ days` : null;
  return [`conviction ${threshold}+`, minCushion ? `cushion ${minCushion}σ+` : null,
    minRom ? `ROM ${minRom}%+` : null, days,
    skipResults ? "no results before expiry" : null, requireTraded ? "traded today" : null,
    RULES[source]?.bestPerCard ? "best strike" : null].filter(Boolean).join(" · ");
}
// Settled index trades in the EOD archive (outcomes.jsonl, to 2 Oct 2026).
const INDEX_BASIS = "<i>Archive (to 16 Dec), this gate: puts 178 trades, none finished in the money · calls 25, 7 in the money. 🟢 = put</i>";

export function formatMessages(events, { source, threshold, minRom = 0, minCushion = 0, minDte = 0, maxDte = 0, requireTraded = false, skipResults = false, when, today = istDate(), armed = false }) {
  if (!events.length && !armed) return [];
  const feed = FEEDS[source] ?? FEEDS.stocks;
  const header = [`${feed.icon} <b>Xerxes · ${feed.title}</b> · ${when} IST`];
  header.push(`<i>Alert level: ${gateText({ threshold, minRom, minCushion, minDte, maxDte, requireTraded, skipResults }, source)}</i>`);
  if (armed)
    header.push(events.length
      ? `✅ Alerts armed — already above the bar, now tracked (${events.length})`
      : "✅ Alerts armed — nothing above the bar right now");
  if (source === "indices" && minCushion >= 1.5 && events.some((e) => e.kind === "NEW"))
    header.push(INDEX_BASIS);
  const pct = Math.round(MARGIN_PCT[feed.data] * 100);
  const footer = [
    `<i>${source === "indices" ? "CUSH = distance to strike in forecast σ\n" : ""}PREM ₹ per share · credit/lot = PREM × lot\nROM % = credit ÷ capital (${pct}% of spot × lot)\nPOP % = model's chance it expires worthless\nDROPPED = fell below ${threshold - (RULES[source]?.exitBuffer ?? 0)} · REMOVED = off the list</i>`,
    `<a href="${SCREENER_URL}">Open screener</a>`,
  ].join("\n");
  const out = [];
  let cur = header.join("\n");
  for (const block of cards(events, { threshold, today })) {
    if (cur.length + block.length + footer.length + 4 > TG_LIMIT) {
      out.push(cur.trimEnd());
      cur = header[0] + " (cont.)";
    }
    cur += "\n\n" + block;
  }
  out.push(cur.trimEnd() + "\n\n" + footer);
  return out;
}

/** `sharpState` is the premium feed's state; pass it (even null) to add its row.
 *  Left undefined, the report is the two-feed one it always was. */
export function formatHeartbeat(stocksState, indicesState, today, sharpState = undefined) {
  const row = (label, s) => {
    const d = s?.day?.date === today ? s.day : { runs: 0, NEW: 0, MOVED: 0, DROPPED: 0, LEFT: 0 };
    return { cells: [label, d.runs, d.NEW, d.MOVED, d.DROPPED + d.LEFT, Object.keys(s?.tracked ?? {}).length] };
  };
  const last = (s) => (s?.day?.date === today && s.lastRunAt ? istTime(new Date(s.lastRunAt)) : "—");
  const withStocks = stocksState !== null;   // null = the Stocks feed is retired
  const s = stocksState?.day?.date === today ? stocksState.day.runs : 0;
  const i = indicesState?.day?.date === today ? indicesState.day.runs : 0;
  const withSharp = sharpState !== undefined;
  // The premium step runs right after the stock step in the same job, so it can
  // only be at zero while stocks ran if that step itself is failing.
  const p = withSharp && sharpState?.day?.date === today ? sharpState.day.runs : 0;
  const sharpDown = withStocks && withSharp && s > 0 && p === 0;
  const ok = withStocks ? s > 0 && i > 0 && !sharpDown : i > 0 && (!withSharp || p > 0);
  const rows = [...(withStocks ? [row("Stocks", stocksState)] : []), row("Indices", indicesState), ...(withSharp ? [row("Premium", sharpState)] : [])];
  const t = table(["", "Runs", "New", "Moves", "Exits", "Now"], rows, ["l", "r", "r", "r", "r", "r"]);
  return [
    `${ok ? "✓" : "⚠️"} <b>Xerxes alerts · end of day ${dm(today)}</b>`,
    `<pre>${esc(t)}</pre>`,
    `Last run: ${withStocks ? `stocks ${last(stocksState)} · ` : ""}indices ${last(indicesState)}${withSharp ? ` · premium ${last(sharpState)}` : ""} IST`,
    ok || sharpDown ? "" : "\nOne feed ran zero times today — check cron-job.org and the Actions tab.",
    sharpDown ? "\nThe premium feed ran zero times while stocks ran — check the Premium alerts step in Actions." : "",
  ].join("\n").trimEnd();
}

/**
 * End-of-day report: the run counts, then every contract still at or above its
 * alert level at the close, as the same cards the alerts use. Built from the
 * tracked sets, which are only updated during market hours — so this is the
 * closing picture, not whatever a late evening rebuild computed.
 */
export function formatEod(stocksState, indicesState, date, thresholds = DEFAULT_GATES, { snapshotAt = null, sharpState = undefined } = {}) {
  // snapshotAt ("13:15"): the same list mid-session, labelled as a snapshot, not a close.
  const when = snapshotAt ? "now" : "at the close";
  const blocks = [];
  // Premium leads (owner's call, 2026-11-01). Its contracts usually appear under
  // Stocks too: the two feeds track independently. The report is sent from the
  // stock step, which runs before the premium step, so the premium list is as
  // of the premium feed's previous run (its time is on the "Last run" line).
  const feeds = [
    ...(sharpState !== undefined ? [[SHARP, sharpState]] : []),
    ...(stocksState !== null ? [["stocks", stocksState]] : []),
    ["indices", indicesState],
  ];
  for (const [source, st] of feeds) {
    const { icon, title: label } = FEEDS[source];
    const t = thresholds[source];
    const rom = thresholds.rom?.[source];
    const gate = { threshold: t, minRom: rom ?? 0, minCushion: thresholds.cushion?.[source] ?? 0, minDte: thresholds.dte?.[source] ?? 0,
      maxDte: thresholds.maxDte?.[source] ?? 0, requireTraded: thresholds.traded?.[source] ?? false,
      skipResults: thresholds.results?.[source] ?? false };
    // Contracts in the drop buffer (e.g. index 37–39) stay tracked but are not "at 40+".
    // A snapshot re-applies the whole entry gate (a tracked contract can slip under
    // ROM or cushion); the end-of-day report lists everything still tracked at t+.
    const held = Object.values(st?.tracked ?? {}).filter((x) => x.expiry >= date && x.conviction >= t
      && (!snapshotAt || qualifies(x, gate, date)));
    blocks.push(`${icon} <b>${label} · ${gateText(gate)} · ${when} (${held.length})</b>` +
      (source === "indices" && held.length && gate.minCushion >= 1.5 ? "\n" + INDEX_BASIS : "") +
      (held.length ? "" : "\nNone."));
    if (held.length) blocks.push(...cards(held.map((row) => ({ kind: "HELD", row })), { threshold: t, today: date }));
  }
  const header = snapshotAt
    ? `📸 <b>Xerxes · snapshot ${dm(date)}</b>\n<i>Contracts passing the alert rules as of the last run, ${snapshotAt} IST</i>`
    : formatHeartbeat(stocksState, indicesState, date, sharpState)
    .replace("✓ <b>Xerxes alerts · end of day", "📋 <b>Xerxes · end of day")
    .replace("⚠️ <b>Xerxes alerts · end of day", "⚠️ <b>Xerxes · end of day");
  const footer = [
    "<i>PREM ₹ per share · credit/lot = PREM × lot",
    "CUSH = distance to strike in forecast σ (indices)",
    `ROM % = credit ÷ capital (${Math.round(MARGIN_PCT.stocks * 100)}% of spot × lot stocks, ${Math.round(MARGIN_PCT.indices * 100)}% indices)`,
    "POP % = model's chance it expires worthless</i>",
    `<a href="${SCREENER_URL}">Open screener</a>`,
  ].join("\n");
  const out = [];
  let cur = header;
  for (const bl of blocks) {
    if (cur.length + bl.length + footer.length + 4 > TG_LIMIT) {
      out.push(cur.trimEnd());
      cur = snapshotAt ? `📸 <b>Xerxes · snapshot ${dm(date)}</b> (cont.)` : `📋 <b>Xerxes · end of day ${dm(date)}</b> (cont.)`;
    }
    cur += "\n\n" + bl;
  }
  out.push(cur.trimEnd() + "\n\n" + footer);
  return out;
}


// --- state bookkeeping ------------------------------------------------------

export function bumpDay(state, events, today, nowIso) {
  const day = state.day?.date === today ? { ...state.day } : { date: today, runs: 0, NEW: 0, MOVED: 0, DROPPED: 0, LEFT: 0 };
  day.runs += 1;
  for (const e of events) day[e.kind] += 1;
  return { ...state, day, lastRunAt: nowIso };
}

/** Invented sample for `--mock`: three stocks (71, 76, 72) and three index
 *  options (conviction 61-68, cushion 1.6σ+) crossing the bar, plus a few moves and exits so every
 *  section of a card is on show. */
export function mockEvents() {
  const SPOT = { WIPRO: 167, IEX: 112, BANKBARODA: 233, NIFTY: 23140, SENSEX: 73896, BANKNIFTY: 55580 };
  const stock = (symbol, strike, type, conviction, ltp, lot, pop = 0.93) => ({ kind: "NEW", row: {
    source: "stocks", symbol, expiry: "2026-10-27", strike, type, conviction, ltp, lot,
    credit: Math.round(ltp * lot), kind: "Monthly", spot: SPOT[symbol], pop } });
  const index = (symbol, expiry, strike, type, conviction, ltp, lot, kind, cushion, pop = 0.9) => ({ kind: "NEW", row: {
    source: "indices", symbol, expiry, strike, type, conviction, ltp, lot,
    credit: Math.round(ltp * lot), kind, spot: SPOT[symbol], pop, cushion } });
  return [
    ["stocks", 70, [
      stock("WIPRO", 190, "CE", 71, 1.3, 3000),
      stock("IEX", 125, "CE", 76, 1.32, 4350),
      stock("BANKBARODA", 250, "CE", 72, 2.5, 2925),
      { ...stock("WIPRO", 150, "PE", 66, 1.55, 3000), kind: "DROPPED", from: 72 },
      { ...stock("WIPRO", 185, "CE", 75, 1.61, 3000), kind: "MOVED", from: 73 },
      { ...stock("IEX", 120, "CE", 70, 1.9, 4350), kind: "MOVED", from: 71 },
    ]],
    ["indices", 60, [
      index("NIFTY", "2026-10-27", 21600, "PE", 68, 48.7, 65, "Monthly", 2.41),
      index("SENSEX", "2026-10-08", 76000, "CE", 64, 250, 20, "Weekly", 1.62),
      index("BANKNIFTY", "2026-10-27", 52000, "PE", 61, 112.4, 30, "Monthly", 1.87),
      { ...index("NIFTY", "2026-10-27", 21700, "PE", 66, 52.05, 65, "Monthly", 2.28), kind: "MOVED", from: 62 },
      { ...index("SENSEX", "2026-10-08", 76500, "CE", 55, 180, 20, "Weekly", 1.55), kind: "DROPPED", from: 61 },
    ]],
  ];
}

// --- I/O --------------------------------------------------------------------

/** A tracked/collected row → the premium card's fields. Displayed rows carry the
 *  full scored candidate (`cand`); anything else is rebuilt from the row. */
function premiumRow(row) {
  const c = row.cand ?? { ...row, pProfit: row.pop, cushionSigmaF: row.cushion, creditPerLot: row.credit };
  return { candidate: c, spot: row.spot ?? null, lot: row.lot ?? null, quotedAt: row.quotedAt ?? null };
}

async function sendTelegram(text) {
  if (process.env.ALERTS_DRY_RUN === "1") {
    console.log(`--- message ---\n${text}\n`);
    return;
  }
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chat, text, parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  const body = await res.json().catch(() => ({}));
  // Never echo the URL: it carries the token, and Actions logs on a public
  // repo are public.
  if (!res.ok || !body.ok) throw new Error(`Telegram rejected the message: ${res.status} ${body.description ?? ""}`);
}

const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

function thresholdsFromEnv() {
  const pick = (name, fallback) => {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    stocks: pick("ALERT_MIN_CONV_STOCK", DEFAULT_THRESHOLDS.stocks),
    indices: pick("ALERT_MIN_CONV_INDEX", DEFAULT_THRESHOLDS.indices),
    [SHARP]: pick("ALERT_MIN_CONV_SHARP", DEFAULT_THRESHOLDS[SHARP]),
    rom: {
      stocks: pick("ALERT_MIN_ROM_STOCK", DEFAULT_MIN_ROM.stocks),
      indices: pick("ALERT_MIN_ROM_INDEX", DEFAULT_MIN_ROM.indices),
      [SHARP]: pick("ALERT_MIN_ROM_SHARP", DEFAULT_MIN_ROM[SHARP]),
    },
    // pick() ignores 0 and below, so a floor can't be switched OFF through a
    // variable; pass a value low enough to never bind (e.g. 0.01) instead.
    cushion: {
      stocks: pick("ALERT_MIN_CUSHION_STOCK", DEFAULT_MIN_CUSHION.stocks),
      indices: pick("ALERT_MIN_CUSHION_INDEX", DEFAULT_MIN_CUSHION.indices),
      [SHARP]: pick("ALERT_MIN_CUSHION_SHARP", DEFAULT_MIN_CUSHION[SHARP]),
    },
    dte: {
      stocks: pick("ALERT_MIN_DTE_STOCK", DEFAULT_MIN_DTE.stocks),
      indices: pick("ALERT_MIN_DTE_INDEX", DEFAULT_MIN_DTE.indices),
      [SHARP]: pick("ALERT_MIN_DTE_SHARP", DEFAULT_MIN_DTE[SHARP]),
    },
    maxDte: {
      stocks: pick("ALERT_MAX_DTE_STOCK", DEFAULT_MAX_DTE.stocks),
      indices: pick("ALERT_MAX_DTE_INDEX", DEFAULT_MAX_DTE.indices),
      [SHARP]: pick("ALERT_MAX_DTE_SHARP", DEFAULT_MAX_DTE[SHARP]),
    },
    traded: DEFAULT_REQUIRE_TRADED,
    results: DEFAULT_SKIP_RESULTS,
  };
}

/** The full entry gate for one source. */
function gateFor(source, th = thresholdsFromEnv()) {
  return { threshold: th[source], minRom: th.rom[source], minCushion: th.cushion[source], minDte: th.dte[source],
    maxDte: th.maxDte?.[source] ?? 0, requireTraded: th.traded?.[source] ?? false, skipResults: th.results?.[source] ?? false };
}

async function main() {
  const dry = process.env.ALERTS_DRY_RUN === "1";
  if (!dry && (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID)) {
    console.log("::warning::TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set — alerts skipped.");
    return;
  }
  if (process.argv.includes("--mock")) {
    // Rendered by the real formatter so the owner sees exactly what a live
    // alert looks and sounds like. Contracts and prices are invented.
    const when = istTime(new Date());
    for (const [source, threshold, events] of mockEvents()) {
      const [m] = formatMessages(events, { source, ...gateFor(source), threshold, when });
      await sendTelegram("🧪 <b>MOCK ALERT (test only, not real)</b>\n\n" + m);
    }
    const sample = [{ key: "RVNL|2026-11-23|202.5|CE", symbol: "RVNL", expiry: "2026-11-23", strike: 202.5, type: "CE", date: "2026-11-13" }];
    await sendTelegram("🧪 <b>MOCK ALERT (test only, not real)</b>\n\n" + formatResultsWarnings(sample, {
      when, today: "2026-11-04",
      quotes: { [sample[0].key]: { ltp: 2.93, bid: 2.96, ask: 3, spot: 190.31 } },
      cards: { [sample[0].key]: { ltp: 2.25, date: "2026-11-02" } },
    }));
    console.log("Mock alerts sent.");
    return;
  }
  if (process.argv.includes("--eod")) {
    // Resend the end-of-day report on demand, from the saved state.
    const dir = arg("state-dir", "_alerts");
    const st = null; // the Stocks feed is retired
    const ix = readJson(resolve(dir, "indices.json"));
    const sharp = readJson(resolve(dir, `${SHARP}.json`));
    const date = sharp?.day?.date ?? ix?.day?.date ?? istDate();
    for (const m of formatEod(st, ix, date, thresholdsFromEnv(), { sharpState: sharp })) await sendTelegram(m);
    console.log(`End-of-day report for ${date} sent.`);
    return;
  }
  if (process.argv.includes("--snapshot")) {
    // What currently passes the alert rules: the tracked sets from the last run.
    const dir = arg("state-dir", "_alerts");
    const st = null; // the Stocks feed is retired
    const ix = readJson(resolve(dir, "indices.json"));
    const sharp = readJson(resolve(dir, `${SHARP}.json`));
    const last = [ix?.lastRunAt, sharp?.lastRunAt].filter(Boolean).sort().pop();
    const at = last ? istTime(new Date(last)) : istTime();
    for (const m of formatEod(st, ix, istDate(), thresholdsFromEnv(), { snapshotAt: at, sharpState: sharp })) await sendTelegram(m);
    console.log(`Snapshot as of ${at} IST sent.`);
    return;
  }
  if (process.argv.includes("--test")) {
    await sendTelegram("✅ <b>Xerxes alerts connected</b>\nThis chat will receive conviction alerts.");
    console.log("Test message sent.");
    return;
  }

  const source = arg("source");
  const stateDir = arg("state-dir", "_alerts");
  if (!(source in FEEDS)) throw new Error(`--source must be one of ${Object.keys(FEEDS).join(", ")}`);
  const gate = gateFor(source);
  const { threshold, minRom } = gate;

  const now = process.env.ALERTS_NOW ? new Date(process.env.ALERTS_NOW) : new Date();
  const today = istDate(now);
  const statePath = resolve(stateDir, `${source}.json`);
  const prev = readJson(statePath);

  if (!inAlertWindow(now)) {
    console.log(`Outside market hours (${istTime(now)} IST) — scores not compared, nothing sent.`);
    // The end-of-day summary still goes out if a stock run lands after the window.
    if (source === HEARTBEAT_FEED && prev && istMinutes(now) >= CLOSE_IST_MINUTES && prev.heartbeatDate !== today
        && ![0, 6].includes(new Date(now.getTime() + IST_OFFSET_MS).getUTCDay())) {
      for (const m of formatEod(null, readJson(resolve(stateDir, "indices.json")), today, thresholdsFromEnv(),
        { sharpState: prev })) await sendTelegram(m);
      writeFileSync(statePath, JSON.stringify({ ...prev, heartbeatDate: today }, null, 1) + "\n");
      console.log("Heartbeat sent.");
    }
    return;
  }

  let collected;
  let asOfUpdate;
  let stockFiles = {};
  if (FEEDS[source].data === "stocks") {
    const dir = arg("data", "public/data/stocks");
    const candidates = readJson(resolve(dir, "candidates.json"));
    const index = readJson(resolve(dir, "index.json"));
    if (!candidates || !index) throw new Error(`no candidates.json/index.json under ${dir}`);
    const files = {};
    for (const s of index.stocks ?? index.rows ?? []) {
      const slug = s.file ?? s.symbol;
      if (slug) files[slug] = readJson(resolve(dir, `${slug}.json`));
    }
    collected = collectStocks(candidates, files, prev?.lastAsOf ?? null);
    stockFiles = files;
    asOfUpdate = index.asOf;
    if (prev?.lastAsOf && index.asOf <= prev.lastAsOf) {
      console.log(`Stocks asOf ${index.asOf} not newer than last alert run — nothing to do.`);
      return;
    }
  } else {
    const dir = arg("data", "public/data");
    const files = {};
    for (const [f, sym] of Object.entries(INDEX_FILES)) files[sym] = readJson(resolve(dir, `${f}.json`));
    collected = collectIndices(files, prev?.lastAsOf ?? {});
    if (!collected.anyFresh) {
      console.log("No index snapshot newer than the last alert run — nothing to do.");
      return;
    }
    asOfUpdate = { ...(prev?.lastAsOf ?? {}), ...collected.asOf };
  }

  // State v3 = the cushion / days gate (2026-10-03). Older state was tracked
  // under different rules, so it is cleared and the bot RE-ARMS: one message
  // listing what qualifies now, instead of a burst of NEWs or stale follow-ups.
  let prevTracked = prev?.tracked ?? {};
  const rearm = !!prev && (prev.version ?? 1) < 3;
  if (rearm) {
    console.log(`State v${prev.version ?? 1} → v3: cleared ${Object.keys(prevTracked).length} tracked contracts; re-arming under ${gateText(gate, source)}.`);
    prevTracked = {};
  }

  // Premium: gate and warn on every Results date ever seen for the stock, not
  // just the ones this run's data still carries (see rememberResults).
  const knownResults = source === SHARP ? rememberResults(prev?.knownResults, collected.earningsOf, today) : null;
  if (knownResults) applyKnownResults(collected.rows, knownResults, today);

  const rules = RULES[source];
  // A re-arm also forgets today's announcements, or a contract NEW'd earlier
  // under the old rules would be tracked silently and missing from the armed list.
  const announcedMap = rearm ? {} : loadAnnounced(prev?.announced, today);
  const announcedSet = new Set(Object.keys(announcedMap));
  const { events, tracked } = diff(prevTracked, collected.rows, {
    ...gate, today, isFresh: collected.isFresh,
    moveMin: rules.moveMin, exitBuffer: rules.exitBuffer, leftAfter: rules.leftAfter,
    announced: announcedSet, bestPerCard: rules.bestPerCard, noExpiryDay: rules.noExpiryDay,
  });
  for (const e of events)
    if (e.kind === "NEW") announcedMap[key(e.row.symbol, e.row.expiry, e.row.strike, e.row.type)] = e.row.expiry;

  let state = { ...(prev ?? {}), version: 3, tracked, lastAsOf: asOfUpdate,
    announced: announcedMap };
  if (!prev || rearm) {
    // First ever run: announce the starting set in ONE message rather
    // than a loud NEW per contract, so switching alerts on never floods — but
    // nothing already above the bar is swallowed either.
    const msgs = formatMessages(events, { source, ...gate, when: istTime(now), today, armed: true });
    for (const m of msgs) await sendTelegram(m);
    console.log(`First run for ${source}: armed, tracking ${Object.keys(tracked).length} contracts at ≥ ${threshold}.`);
    state = bumpDay(state, [], today, now.toISOString());
  } else {
    // Premium feed: each NEW goes out as its own image card (premium.mjs); the
    // follow-ups (MOVED / DROPPED / LEFT) stay one text message, as elsewhere.
    const cardEvents = source === SHARP ? events.filter((e) => e.kind === "NEW") : [];
    if (cardEvents.length) {
      const { sendPremium, premiumFromCandidate } = await import("./premium.mjs");
      for (const e of cardEvents) {
        const r = premiumRow(e.row);
        await sendPremium(premiumFromCandidate(r.candidate, { spot: r.spot, lot: r.lot, quotedAt: r.quotedAt }),
          { when: `${istTime(now)} IST`, gate: gateText(gate, source) });
        // Kept so a later results warning can say what the card was sent at.
        state.cards = { ...(state.cards ?? {}), [key(e.row.symbol, e.row.expiry, e.row.strike, e.row.type)]: { ltp: e.row.ltp, date: today } };
      }
    }
    const msgs = formatMessages(events.filter((e) => !cardEvents.includes(e)), { source, ...gate, when: istTime(now), today });
    for (const m of msgs) await sendTelegram(m);
    const tally = events.reduce((a, e) => ((a[e.kind] = (a[e.kind] ?? 0) + 1), a), {});
    console.log(`${source}: ${events.length} events ${JSON.stringify(tally)}, ${Object.keys(tracked).length} tracked, ${msgs.length} message(s) sent.`);
    state = bumpDay(state, events, today, now.toISOString());
  }

  if (source === SHARP) {
    const keep = (m) => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => k in announcedMap));
    const warned = keep(state.resultsWarned);
    const remembered = Object.fromEntries(Object.entries(knownResults ?? {})
      .map(([sym, dates]) => [sym, dates.map((date) => ({ kind: "Results", date }))]));
    const list = resultsWarnings(announcedMap, remembered, warned, today);
    if (list.length) {
      const quotes = {};
      for (const w of list) {
        const f = Object.values(stockFiles).find((x) => (x?.index ?? null) === w.symbol);
        quotes[w.key] = chainQuote(f, w.expiry, w.strike, w.type);
      }
      await sendTelegram(formatResultsWarnings(list, { when: istTime(now), today, quotes, cards: state.cards ?? {} }));
      for (const w of list) warned[w.key] = w.date;
      console.log(`Results warnings sent: ${list.map((w) => `${w.key} → ${w.date}`).join(", ")}`);
    }
    // Both maps live only as long as the contract's announcement does (pruned at expiry).
    state.resultsWarned = warned;
    state.cards = keep(state.cards);
    state.knownResults = knownResults;
  }

  // End-of-day heartbeat, piggybacking on the stock job so it runs on the real
  // scheduler (cron-job.org) rather than GitHub's unreliable cron. If the
  // stock job stops, the heartbeat stops too — which is the signal.
  if (source === HEARTBEAT_FEED && istMinutes(now) >= CLOSE_IST_MINUTES && state.heartbeatDate !== today) {
    const indicesState = readJson(resolve(stateDir, "indices.json"));
    for (const m of formatEod(null, indicesState, today, thresholdsFromEnv(), { sharpState: state })) await sendTelegram(m);
    state.heartbeatDate = today;
    console.log("Heartbeat sent.");
  }

  writeFileSync(statePath, JSON.stringify(state, null, 1) + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`::error::${e.message}`);
    process.exit(1);
  });
}
