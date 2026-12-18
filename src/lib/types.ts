// ---------------------------------------------------------------------------
// Shared domain types — mirrors the snapshot written by scripts/build-data.mjs
// ---------------------------------------------------------------------------

export type IndexKey = "NIFTY" | "BANKNIFTY" | "SENSEX";

export interface Point {
  t: string; // ISO date
  v: number;
}

export interface ChainRow {
  strike: number;
  type: "CE" | "PE";
  ltp: number | null;
  iv: number | null; // fraction (0.12 = 12%)
  oi: number;
  prevOi: number | null;
  volume: number;
  /** Top of book. Optional: snapshots published before the quote gate lack them. */
  bid?: number | null;
  ask?: number | null;
  delta: number | null;
}

export interface OiLevel {
  strike: number;
  oi: number;
}

export interface Gex {
  netPct: number;
  regime: "pinning" | "balanced" | "volatile";
  pinStrike: number;
  coverage: number;
}

export interface Metrics {
  pcrOi: number | null;
  pcrVolume: number | null;
  totalCallOi: number;
  totalPutOi: number;
  maxPain: number | null;
  callWall: number | null;
  putWall: number | null;
  supports: OiLevel[];
  resistances: OiLevel[];
  oiFlow: { callOiChg: number; putOiChg: number } | null;
  atmStrike: number | null;
  atmIv: number | null;
  ivRank: number | null;
  ivPercentile: number | null;
  rv20: number | null;
  straddle: number | null;
  expectedMove: number | null;
  skew: number | null;
  gex: Gex | null;
  // --- predictive layer (stocks; optional so older published JSON still parses)
  rv60?: number | null;
  rv120?: number | null;
  /** Horizon-matched Yang-Zhang realized-vol forecast for THIS expiry. */
  sigmaForecast?: number | null;
  /** ATM IV ÷ forecast RV. >1 = the market charges more than the stock delivers. */
  vrp?: number | null;
  /** Share of recent variance arriving as overnight gaps. */
  gapShare?: number | null;
  /** ATM call IV − ATM put IV, vol points (Cremers-Weinbaum). + = bullish tilt. */
  cpIvSpread?: number | null;
  /** ~10% OTM put IV − ATM IV, vol points (Xing et al.). High = crash risk priced. */
  smirk?: number | null;
  /** Near ATM IV − far ATM IV, vol points. + = backwardation. */
  termSlope?: number | null;
}

/** One component of a conviction score — same shape as a direction `Factor`. */
export interface ConvictionFactor {
  key: string;
  label: string;
  s: number | null; // 0..1
  weight: number;
  reading: string | null;
  present: boolean;
}

export type ConvictionBand = "HIGH" | "MEDIUM" | "LOW";

/**
 * The subset of a sell candidate that `CandidateRow` renders — nothing more.
 *
 * Two separate interfaces satisfy it structurally, and deliberately stay
 * separate: `SellCandidate` below is what `build-data.mjs` writes into an index
 * snapshot; `StockCandidate` further down is what `build-stocks.mjs` writes into
 * `candidates.json`. They differ in nullability (`SellCandidate` has non-null
 * `delta`/`iv`/`oi`, `StockCandidate` allows null) and in identity (only stocks
 * carry symbol/name/file/expiry/dte). Everything is therefore widened or
 * optional here, which is what lets one row component render both with no cast.
 */
export interface CandidateRowData {
  strike: number;
  type: "CE" | "PE";
  ltp: number;
  probProfit: number;
  // --- per-strike quote evidence (optional: older published files lack these).
  // The row's `liquidity` badge is a NAME-level bucket; these are the only
  // fields that say anything about whether THIS strike trades.
  /** The price a seller is credited at. Equals `ltp` until the mark becomes the bid. */
  mark?: number | null;
  markSource?: "bid" | "mid" | "ltp" | null;
  /** Contracts traded this session. 0 means the `ltp` is a leftover print. */
  volume?: number | null;
  /** Open interest in LOTS. Exchange `oi` is a SHARE count, which is easy to misread. */
  oiLots?: number | null;
  spreadPct?: number | null;
  /** This strike's IV over the median of the nearest strikes that actually traded. */
  ivZ?: number | null;
  quoteQuality?: number | null;
  bid?: number | null;
  ask?: number | null;
  delta?: number | null;
  iv?: number | null;
  oi?: number | null;
  distancePct?: number | null;
  cushionSigma?: number | null;
  probTouch?: number | null;
  // Real exchange margin to sell one lot (SPAN + exposure, ₹) and the credit's
  // return on it, %. Stock candidates.json only; null when the build couldn't
  // fetch it. Display only — the gates use the 15%-of-notional proxy.
  margin?: number | null;
  marginSpan?: number | null;
  marginExposure?: number | null;
  romReal?: number | null;
  lot?: number | null;
  // Identity — stocks only; an index card already knows its instrument.
  symbol?: string;
  name?: string;
  file?: string;
  expiry?: string;
  dte?: number;
  // Predictive layer — on both, absent on pre-upgrade published files.
  conviction?: number;
  band?: ConvictionBand;
  edgePct?: number | null;
  fair?: number | null;
  pProfit?: number | null;
  cushionSigmaF?: number | null;
  probTouchF?: number | null;
  deliveryRisk?: boolean | null;
  tailReliance?: number | null;
  cvar?: number | null;
  worst?: number | null;
  vrp?: number | null;
  ivRank?: number | null;
  factors?: ConvictionFactor[];
  notes?: string[];
}

export interface SellCandidate {
  strike: number;
  type: "CE" | "PE";
  ltp: number;
  iv: number;
  oi: number;
  delta: number;
  distancePct: number;
  cushionSigma: number | null;
  probTouch: number | null;
  /** Risk-neutral P(expire OTM) = 1 − |delta|. Kept for comparison. */
  probProfit: number;
  // --- predictive layer (optional: older files, and the index build, lack these)
  conviction?: number; // 0..100
  band?: ConvictionBand;
  /** Premium − fair value under the forecast vol/drift, ₹ per share. */
  edge?: number | null;
  /** `edge` as a fraction of the margin proxy — the cross-name comparable. */
  edgePct?: number | null;
  fair?: number | null;
  /** REAL-WORLD P(expire OTM) under forecast vol + drift. Compare to probProfit. */
  pProfit?: number | null;
  /** Distance to strike in forecast sigmas (not the market's straddle). */
  cushionSigmaF?: number | null;
  probTouchF?: number | null;
  /** P(finish ITM) > 15% — NSE stock options settle physically. Warning only. */
  deliveryRisk?: boolean | null;
  /** Share of the premium that is pure tail compensation (1 = fair value ≈ 0). */
  tailReliance?: number | null;
  /** true = fair value came from the bootstrap, false = lognormal fallback. */
  empirical?: boolean;
  /** Mean P&L per share in the worst 5% of simulated outcomes (negative = loss). */
  cvar?: number | null;
  /** Worst single simulated outcome, per share. */
  worst?: number | null;
  factors?: ConvictionFactor[];
  notes?: string[];
  // --- per-strike quote evidence (optional: older files lack these) ----------
  /** The price a seller is credited at. Equals `ltp` until the mark becomes the bid. */
  mark?: number | null;
  markSource?: "bid" | "mid" | "ltp" | null;
  /** Contracts traded this session. 0 means the `ltp` is a leftover print. */
  volume?: number | null;
  /** Open interest in LOTS. Exchange `oi` is a SHARE count, which is easy to misread. */
  oiLots?: number | null;
  spreadPct?: number | null;
  /** This strike's IV over the median of the nearest strikes that actually traded. */
  ivZ?: number | null;
  quoteQuality?: number | null;
  bid?: number | null;
  ask?: number | null;
}

export interface Factor {
  key: string;
  label: string;
  s: number | null; // signal in [-1, +1]
  weight: number;
  reading: string | null;
  present: boolean;
}

export interface Verdict {
  score: number; // -10..+10
  confidence: number; // 0..1
  verdict: "BULLISH" | "BEARISH" | "NEUTRAL" | "NO DATA";
  structure: string;
  factors: Factor[];
}

export interface Structure {
  label: "Long buildup" | "Short buildup" | "Short covering" | "Long unwinding" | "Indecisive";
  bias: "bullish" | "bearish" | "neutral";
  strength: "strong" | "weak";
  why: string;
  howToTrade: string;
  priceChgPct: number; // fraction
  oiChgPct: number; // fraction
}

/** One expiry's full analytics — the unit the expiry dropdown switches between. */
export interface ExpiryBlock {
  label: "weekly" | "monthly";
  date: string; // ISO
  dte: number;
  tYears: number;
  metrics: Metrics;
  candidates: SellCandidate[];
  chain: ChainRow[];
  verdict?: Verdict; // direction read on THIS expiry (older files may lack it)
  /** THIS expiry's lot. NSE revises lots per series, so near and far months can
   *  differ; `Snapshot.lotSize` is the default expiry's. Absent on older files. */
  lotSize?: number | null;
}

/** 1W / 1M / 2M → the expiry whose DTE best matches, `fallback` = poor match. */
export interface Horizon {
  date: string;
  dte: number;
  fallback: boolean;
}

export interface Snapshot {
  asOf: string;
  stale: boolean;
  source: "upstox" | "nse" | "fixture" | null;
  index: string; // IndexKey for indices; the NSE symbol for single stocks
  name: string;
  expiryKind: string;
  lotSize: number | null;
  spot: { price: number; prevClose: number | null; changePct: number | null; history: Point[] };
  vix: { value: number | null; history: Point[] };
  future: { price: number; expiry: string; oi: number | null; basisPts: number | null } | null;
  defaultExpiry: string;
  horizons?: Record<string, Horizon>; // "1W" | "1M" | "2M" (older files may lack it)
  expiries: Record<string, ExpiryBlock>;
  ivHistory: Point[];
  verdict: Verdict;
  structure: Structure | null;
  // --- per-stock news layer (absent on indices and on older published files)
  sector?: string | null;
  news?: StockNewsItem[];
  events?: StockEvent[];
  /** When this stock's news was last fetched — null if never. */
  newsAsOf?: string | null;
  /** Recent price-sensitive exchange filings (NSE). */
  filings?: StockFiling[];
  /** How the name has traded against NIFTY — the stock Outlook tab. */
  outlook?: StockOutlook | null;
}

/** Trailing % returns: day, 1 week (5 sessions), 1 month (21), 3 months (63). */
export interface Perf {
  d1: number | null;
  w1: number | null;
  m1: number | null;
  m3: number | null;
}

export interface StockOutlook {
  perf: Perf;
  /** Beta to NIFTY 50 on up to 120 daily returns; null on short history. */
  beta: number | null;
  /** Today's volume vs the 20-session average, time-adjusted (rough intraday). */
  volume: { today: number | null; avg: number | null; pace: number | null; sessionFrac: number | null } | null;
  /** Average daily traded value, ₹ crore, last 20 sessions. */
  adv?: number | null;
  benchmark: { name: string; perf: Perf } | null;
}

/** An exchange filing — the primary source headlines are written from. */
export interface StockFiling {
  kind: string;
  title: string;
  desc?: string;
  publishedAt: string;
  url: string | null;
  impact?: "up" | "down" | "twoway";
}

/** The refresh Worker's live /news answer for one stock. */
export interface LiveNews {
  symbol: string;
  newsAsOf: string;
  news: StockNewsItem[];
  events: StockEvent[];
  filings: StockFiling[];
  /** False when NSE didn't answer — its events/filings are then absent, not empty. */
  nseOk: boolean;
}

export interface MarketEvent {
  name: string;
  date: string;
  kind: string;
  weight: number;
  effect: string;
  approx?: boolean; // date not yet officially confirmed
  done?: boolean; // event already happened
  realized?: Record<string, number | null>; // per-index % move on the event day
}

export interface Announcement {
  title: string;
  url: string;
  source: string;
  trusted: boolean;
  symbols: string[];
  publishedAt: string;
  impact: "up" | "down" | "twoway";
}

export interface NewsItem {
  title: string;
  url: string;
  source: string;
  trusted: boolean;
  indirect: boolean;
  publishedAt: string;
  snippet: string;
  impact: "up" | "down" | "twoway";
}

/** A headline about one specific company. Same shape as the macro `NewsItem`
 *  minus `indirect`, which only means something for market-wide news. */
export interface StockNewsItem {
  title: string;
  url: string;
  source: string;
  trusted: boolean;
  publishedAt: string;
  snippet: string;
  impact: "up" | "down" | "twoway";
}

/** A scheduled thing that could move the stock before expiry.
 *  `source` records which of the four feeds produced it, because their
 *  reliability differs: "nse" is exact, "news" approximate, "options" is a
 *  window inferred from the IV term structure and never a calendar date. */
export interface StockEvent {
  kind: string;
  title: string;
  date: string | null;
  approx: boolean;
  source: "nse" | "news" | "options";
  url?: string;
}

export interface Driver {
  symbol: string;
  weight: number;
  pct: number;
  contribution: number; // weight × pct/100
}

export interface MarketData {
  asOf: string;
  events: MarketEvent[];
  news: NewsItem[];
  announcements?: Announcement[];
  drivers: Record<string, Driver[]>;
}

// --- Stock screener (Phase C) ----------------------------------------------
export type LiquidityBucket = "High" | "Medium-High" | "Medium" | "Medium-Low" | "Low" | "None";

export interface StockRow {
  symbol: string;
  name: string;
  file: string; // filename slug for public/data/stocks/<file>.json
  spot: number;
  changePct: number | null;
  sector?: string | null;
  liquidity: { bucket: LiquidityBucket; score: number };
  structure: { label: string; bias: string } | null;
  verdict: { verdict: string; score: number };
  topCandidate: {
    type: "CE" | "PE";
    strike: number;
    probProfit: number;
    pProfit?: number | null;
    conviction?: number | null;
    band?: ConvictionBand | null;
  } | null;
  /** Best conviction available on this name (current expiry). */
  conviction?: number | null;
  vrp?: number | null;
  ivRank?: number | null;
  perf?: Perf | null;
  beta?: number | null;
  /** Average daily traded value, ₹ crore, last 20 sessions — sizes heat-map tiles. */
  adv?: number | null;
  /** Upcoming price-moving events (results, calls, corporate actions), earliest first. */
  events?: RowEvent[];
}

/** A slimmed upcoming event on an index.json row — the screener's event marker. */
export interface RowEvent {
  kind: string;
  date: string;
  source: "nse" | "news" | "options";
}

export interface StockScreener {
  asOf: string;
  count: number;
  vix: number | null;
  benchmark?: { name: string; perf: Perf } | null;
  stocks: StockRow[];
}

export interface StockCandidate {
  symbol: string;
  name: string;
  file: string;
  expiry: string;
  dte: number;
  type: "CE" | "PE";
  strike: number;
  ltp: number;
  delta: number | null;
  iv: number | null;
  distancePct: number | null;
  cushionSigma: number | null;
  probProfit: number;
  probTouch: number | null;
  /** Present via the spread in `build-stocks.mjs`; declared so the UI may read it. */
  oi?: number | null;
  creditPerLot: number | null;
  /**
   * NAME-level liquidity bucket for this expiry's cohort — NOT a claim about
   * this strike. Per-strike liquidity is `volume` / `oiLots` / `quoteQuality`.
   */
  liquidity: string | null;
  // --- per-strike quote evidence (optional: older files lack these) ----------
  mark?: number | null;
  markSource?: "bid" | "mid" | "ltp" | null;
  volume?: number | null;
  /** Open interest in LOTS. Exchange `oi` is a SHARE count. */
  oiLots?: number | null;
  spreadPct?: number | null;
  ivZ?: number | null;
  quoteQuality?: number | null;
  bid?: number | null;
  ask?: number | null;
  // --- predictive layer (optional so a cached older candidates.json still renders)
  conviction?: number;
  band?: ConvictionBand;
  edge?: number | null;
  edgePct?: number | null;
  fair?: number | null;
  pProfit?: number | null;
  cushionSigmaF?: number | null;
  probTouchF?: number | null;
  deliveryRisk?: boolean | null;
  tailReliance?: number | null;
  empirical?: boolean;
  cvar?: number | null;
  worst?: number | null;
  vrp?: number | null;
  ivRank?: number | null;
  factors?: ConvictionFactor[];
  notes?: string[];
}

/** One expiry's candidate list, gated on that expiry's OWN liquidity cohort. */
export interface CandidateExpiry {
  slot: "current" | "next";
  label: string;
  date: string | null;
  dte: number | null;
  /** Names clearing the liquidity floor for this expiry specifically. */
  liquidNames: number;
  candidateCount: number;
  /** Too few candidates cleared — far-month stock chains are genuinely thin. */
  thin: boolean;
  candidates: StockCandidate[];
}

export interface StockCandidates {
  asOf: string;
  /** Per-expiry blocks. Absent on older published files. */
  expiries?: CandidateExpiry[];
  /** Current-expiry list — kept flat for backward compatibility. */
  candidates: StockCandidate[];
}

export const INDEX_META: Record<IndexKey, { label: string; file: string; blurb: string }> = {
  NIFTY: { label: "NIFTY 50", file: "nifty", blurb: "Weekly · Tuesday expiry" },
  BANKNIFTY: { label: "BANK NIFTY", file: "banknifty", blurb: "Monthly · last Tuesday" },
  SENSEX: { label: "SENSEX", file: "sensex", blurb: "Weekly · Thursday (BSE)" },
};
