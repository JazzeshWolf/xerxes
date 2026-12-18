# Xerxes — working notes

Operator + agent handoff doc. `README.md` covers the original index screener
(architecture, data sources, analytics, deploy). **This file covers everything
added since, plus the operational knowledge that isn't obvious from the code.**

Branch: `claude/nifty-option-screener-93xv0y` (this is the de-facto main branch —
Pages deploys and data commits both target it).

---

## The three moving parts

1. **Indices** (NIFTY / BANKNIFTY / SENSEX) — `scripts/build-data.mjs` →
   `public/data/{nifty,banknifty,sensex,market}.json`, committed to the code
   branch by `.github/workflows/data.yml`.
2. **Stocks** (~157 NSE F&O names) — `scripts/build-stocks.mjs` →
   published to the **`stocks-data` branch** (NOT the code branch) by
   `.github/workflows/stocks.yml`.
3. **Frontend** — Preact/Vite, deployed to `gh-pages` by `deploy.yml`, reads data
   from raw.githubusercontent (per-branch) with a Pages copy as fallback. URL
   builders and the branch names now live in `src/lib/dataSource.ts` rather than
   inline in `state/store.ts`.

### Why stocks data lives on its own branch
~157 per-stock JSONs get rewritten every run. Committing those to the code branch
added ~7 MB of git objects per run. `stocks.yml` publishes them to `stocks-data`
with `peaceiris force_orphan: true` → **the branch is replaced by a single commit
each run, so history never grows**. `public/data/stocks/` is gitignored so it can
never re-enter code-branch history.

---

## ⚠️ Scheduling: GitHub's cron is NOT reliable — external cron does the work

GitHub `schedule:` triggers are best-effort. In practice GitHub **dropped most
runs and delayed the rest 20–40 min**, leaving data hours stale during market
hours. The in-repo `schedule:` blocks are kept only as a weak backup.

**The real scheduler is cron-job.org** (free), owned by the user, firing
`workflow_dispatch` via the GitHub API — which runs *immediately*, unbypassed by
throttling. Two jobs exist:

| Job | Workflow | Cadence (IST, Mon–Fri) |
|---|---|---|
| `xerxes stocks` | `stocks.yml` | every 20 min, 9–15 |
| `xerxes indices` | `data.yml` | every 10 min, 9–15 |

Both POST to
`https://api.github.com/repos/jazzeshwolf/xerxes/actions/workflows/<file>/dispatches`
with headers `Authorization: Bearer <PAT>`, `Accept: application/vnd.github+json`,
`Content-Type: application/json`, `User-Agent: xerxes-cron`.
Body: stocks `{"ref":"claude/nifty-option-screener-93xv0y","inputs":{"symbol":""}}`,
indices `{"ref":"claude/nifty-option-screener-93xv0y"}` (no `inputs`).
Setup steps are documented in `worker/README.md`.

**If data goes stale during market hours, check in this order:**
1. cron-job.org dashboard — are both jobs **enabled** with a *Next execution*?
   (A "test run" does NOT save a job — a classic trap.)
2. Recent `workflow_dispatch` runs in Actions — firing? succeeding?
3. The PAT — expired/revoked → every cron 401s.
4. The Upstox token — expired → runs "succeed" but preserve stale data (fail-soft).

**Stale data outside market hours is normal and correct** — NSE/BSE are closed, so
the last post-close snapshot is final until the next open. Don't debug that.

---

## 🔑 Credentials & expiry (the things that will silently break this)

| Secret | Where | Expires | Symptom when dead |
|---|---|---|---|
| `UPSTOX_ACCESS_TOKEN` | repo secret (Actions) | ~1 yr from issue | runs succeed, data frozen/`stale:true` |
| GitHub PAT `xerxes-cron` | cron-job.org headers | **2027-08-05** | crons 401, data stops refreshing |
| `STOCK_REFRESH_URL` (optional) | repo *variable* | n/a | in-app Refresh falls back to re-pull |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | repo secrets (Actions) | never (revoke via @BotFather `/revoke`) | "Conviction alerts" step goes red; no end-of-day heartbeat |

---

## Frontend notes

### Theming (dark / light / system)

`src/lib/theme.ts` owns the mode (`system | light | dark`, persisted at
`xerxes.theme`); `ThemeToggle` cycles it and sits in all four top-level headers.
The resolved value is stamped as `data-theme` on `<html>` — also by a blocking
script in `index.html`, so there's no dark flash before the bundle loads. There
is **no `prefers-color-scheme` CSS block**: `system` is resolved in JS so
`data-theme` stays the single source of truth.

How one attribute repaints everything: the UI is written almost entirely in
alpha-white utilities (`text-white/50`, `bg-white/[0.04]`), and Tailwind v4
compiles those to `color-mix(… var(--color-white) …)`. `style.css` re-points
`--color-white` at an ink token via `@theme inline`, so light mode is the same
design with the ink inverted rather than a second stylesheet. The accent ramps
are remapped the same way (300/400 shades wash out on white → light uses the
600/700 steps).

Two traps if you touch this:
- **Dark mode must stay pixel-identical.** The dark ramp restates Tailwind's
  *oklch* defaults verbatim. Substituting the sRGB hexes (`#34d399` etc.) looks
  equivalent but renders a step less saturated and silently restyles the app.
- **SVG charts can't use `var()` in presentation attributes.** They go through
  `style={{ fill: … }}` reading `src/lib/palette.ts`, which points at the
  `--x-c-*` chart tokens. Those hold the *sRGB literals* the charts always used
  — deliberately not aliased to the oklch ramp, for the reason above.

Verified by screenshot-diffing dark against the pre-theme build: identical
outside the header band where the toggle was added.

- **Indices**: tabs Verdict / Chain / Holistic / Outlook / News / Position.
- **Stocks**: `StockScreenerView` (search + liquidity/structure list + top
  premium-selling candidates) → `StockDashboard` (reuses the index tab components;
  tabs Verdict / Chain / Holistic / **Outlook** / **News** / Position — the same
  set as indices). Both Outlook and News are per-COMPANY, not macro:
  - **Outlook** (`StockOutlookTab`, added 2026-10-10): *what's moving it* (the
    day's move split into market β×NIFTY / sector / own — `src/lib/outlook.ts`,
    an approximation that always sums back — plus beta, futures buildup and
    volume pace), *what's coming* (results, earnings calls, AGMs, ex-dates,
    options-implied window, macro dates up to expiry+7d, each badged before/after
    the selected expiry), *sector & market* (1D/1W/1M/3M vs sector median vs
    NIFTY, peers ranked with the stock itself highlighted), *exchange filings*
    and *headlines that could move it*. Peers cost zero requests — they come from
    `index.json`, whose rows now carry `perf` + `beta` + `adv`.
  - **Sector heat map** (`SectorHeatMap`, added 2026-10-14), under the sector
    card: the stock's sector only, as a squarified treemap (`src/lib/treemap.ts`,
    rendered in % of a fixed-aspect box, no DOM measuring). Tile size = `adv`,
    the 20-session average daily traded value in ₹ crore (`avgTradedValue`, a
    market-cap stand-in — nothing here supplies market cap); a name without
    one gets the sector median, and all-missing means equal tiles. Colour =
    `heatStep` on the -500 shades, saturating at ±3/6/10/20% for 1D/1W/1M/3M.
    Labels shrink to their tile in `cqw` rather than truncating. The heat map and
    the peer list share one period toggle, which opens on **1W when every day
    move is zero** (`defaultPeriod`) — what a weekend/holiday rebuild publishes,
    since the price and the previous close are then the same session.
  - **News**: headlines only, plus **Fetch latest news**, which calls the
    Worker's live `/news` (see below) and overlays the answer via
    `mergeLiveNews`. Without the Worker it re-pulls and offers a Google News link.
- The index dashboard (`src/app.tsx`) was long **deliberately untouched** by stock
  work, and stock UI duplicates the shell rather than parameterising it. That rule
  has now been relaxed **twice**, both times deliberately:
  1. To give indices the seller analytics: they share `VolPremiumCard`
     (`kind="index" | "stock"`) and `SellTable` (which grows its Conv/Edge columns
     only when `conviction` is present, so nothing changed for a snapshot without
     it).
  2. To put the sell candidates **first** on the index Verdict tab, in the stock
     screener's shape. See the next bullet.
  Everything else about the index layout is unchanged — keep it that way absent
  another explicit decision.
- **The index Verdict tab leads with `SellCandidatesCard`**, not with the direction
  read: order is Sell candidates → Direction across horizons → Direction verdict →
  Market structure → Volatility premium → Why. Selling premium is what the app is
  for, so the candidates lead the way they do on the stocks screener.
  - It renders through `CandidateRow` (`kind="index" | "stock"`), the screener's
    row renderer **extracted** from `StockScreenerView` and now shared — the third
    parameterised component after `SellTable` and `VolPremiumCard`. `BAND_TONE`
    moved with it and is re-imported by `StockScreenerView`, which still uses it
    for the stock-list row. `kind="stock"` is the default and its output is
    byte-identical to the pre-extraction render (verified by screenshot hash in
    both themes, row collapsed and expanded); `kind="index"` only drops what an
    index has no data for (symbol, company name, physical settlement) and adds
    back the Δ / OI figures the old table carried in columns.
  - The card **states** the expiry, it does not choose it. `ExpiryChooser` in
    `SpotStrip` owns selection for the whole page and every card keys off the same
    block, so a second selector here would fight it.
  - It reads `exp.verdict ?? snap.verdict` for the favoured side. `SellTable` now
    does the same — `snap.verdict` is the *nearest* expiry's, so on any other
    selection it badged a side computed from a different horizon than the strikes
    under it.
  - `SellTable` survives as the **per-stock dashboard's** card
    (`StockDashboard.tsx:108`), deliberately left in its old fifth position. The
    two dashboards therefore differ now; that was an explicit call, not drift.
  - Expect an **all-LOW** index list and a negative-edge banner much of the time.
    That is the data, not a scoring artifact: measured 2026-08-22, VRP (ATM IV ÷
    forecast RV) was **0.64-0.80 on every index and every expiry**, so `edgePct`
    was negative on 118 of 127 candidates. `INDEX_SELL_OPTS.marginPct` (0.08) already
    normalises against stocks' 0.15, so index scores are not structurally depressed.
    Don't "fix" the scorer for this.
  - Short and lopsided lists are also correct — `sellCandidates` filters on Δ ≤ 0.25
    and a minimum premium, so NIFTY had 5 candidates at 4d vs 24 at 67d, and 0 CE /
    24 PE at 39d. Hence the counts on the All | Puts | Calls chips: without them a
    tap on "Calls" lands on an empty list with no explanation.
- **Opening a stock from a screener candidate carries that candidate's EXPIRY.**
  `CandidateRow`'s `onOpen(file, name, expiry)` → `app.tsx` stock route state →
  `StockDashboard`'s `initialExpiry`, which seeds `selectedExpiry` instead of
  always forcing `snap.defaultExpiry`. Without it, tapping a Next-expiry idea
  (say a 39d put at conviction 70) landed on the 4d chain and showed a different
  strike entirely — the near and next lists are different trades, not a reordering
  of the same one. Falls back to `defaultExpiry` when that expiry isn't in the
  stock's file, which is what a stale `candidates.json` against a fresh snapshot
  looks like. `StockRowItem` (the plain A-Z list) passes no expiry and still opens
  on the default, correctly — there is no candidate context there.
  `SellTable` is keyed on `exp.date` so its Puts/Calls tab re-seeds from the new
  expiry's verdict rather than keeping one picked from the previous horizon.
- `Snapshot.index` is `string` (IndexKey for indices, NSE symbol for stocks). Only
  `PositionTab` reads it (localStorage key); nothing does `INDEX_META[snap.index]`.
- **Expiry selection** is `ExpiryChooser` (in `SpotStrip`): cadence tabs
  Weekly/Monthly, then This week / Next week / Week after — or This month / Next
  month / Month after. It replaced both the ISO-date dropdown (`ExpiryPicker`, now
  deleted) and the 1W/1M/2M `HorizonChips`, which it subsumes. It is **stateless**
  — the cadence is derived from the selected expiry, so it stays correct when
  `HorizonBiasCard`'s dials change the selection; tapping a cadence tab jumps to
  that cadence's nearest expiry. Cadences with no expiries aren't offered, so
  BANKNIFTY shows no toggle. `resolveHorizons`/`src/lib/horizons.ts` survives —
  `HorizonBiasCard` still uses it.
- Index `expirySelect` is **3 weeklies + 3 monthlies** (`MAX_EXPIRIES = 6`) so both
  cadences go three deep. BANKNIFTY has no weeklies and BSE often lists only one
  far SENSEX monthly — a short list is correct, not a bug.
- Screener rows **emphasise whichever field is being sorted** and dim the rest —
  added because a bold LIQUIDITY badge made conviction-sorted lists look wrong.
  Note the sort field named `conviction` is now the **sell**-conviction score;
  the old meaning (|direction score|) survives as `signal`.
- The candidates card has a **Current / Next expiry** switch fed by
  `candidates.json → expiries[]`. Each block is gated on **its own** liquidity
  cohort, so a short or empty next-expiry list is correct, not a bug — far-month
  NSE single-stock chains really are thin. `thin: true` renders the warning.
- Candidate rows expand into their factor breakdown; `VolPremiumCard` (stock-only)
  carries the IV-vs-forecast-RV case on the stock dashboard.
- **Event column on the screener's candidate rows** (added 2026-10-18, owner drew
  where it goes: the gap between strike and P(keep)). A row is marked only when a
  price-moving event lands **between today and that row's own expiry**
  (`eventsForTrade`, `src/lib/events.ts`) — a 27 Oct put on a stock reporting 4 Nov
  stays clean. Counted: results / earnings call / board meeting (amber) and
  corporate actions — dividend ex-date, bonus, split, buyback, rights, fund raise,
  AGM/EGM (grey). Not counted, by the owner's choice: the options-implied window and
  undated news mentions. Data: `index.json → stocks[].events`, built by
  `priceEvents` (`scripts/stock-news.mjs`) from each `snap.events`, so it inherits
  the NSE carry-forward. Same-day results + call show as RES (`leadEvent`).
  Display only; the scorer never reads it. Layout: a size-container cell shows
  "RES 5d" where there's room, "5d" on phones; space is reserved only on rows that
  carry a marker, so at 360-375px an event row trims its edge figure (still in the
  expanded row) while every other row keeps full text.
- **Stock views re-pull every 5 min and on return to foreground** (`useAutoRefresh`
  in `store.ts`, ≥60 s apart). Before this they loaded once, so tapping a
  Telegram alert opened a backgrounded PWA on hours-old data that contradicted
  the alert. A same-stock re-pull keeps the old snapshot on screen (no
  "Loading" flash, chosen expiry kept). Separately, raw.githubusercontent
  **ignores the `?t=` query** in its cache key (measured 2026-10-07: distinct
  random `?t=` values → MISS, HIT, HIT), so any read can be up to 5 min
  (`max-age=300`) behind a publish. Accepted, not fixed — data only moves every
  20 min. Alerts are unaffected by any of this; they fire from the workflow.
- Refresh buttons: if `VITE_STOCK_REFRESH_URL` is set they trigger a real rebuild
  and poll; otherwise they just re-pull the last published snapshot.

## Analytics (`scripts/analytics.mjs`, unit-tested — keep tests passing)

Beyond the README's list: `futuresStructure` (price×OI quadrants),
`liquidityScore` + `liquidityBucket` (cross-universe percentile → High…None).
Verdicts are computed **per expiry** (`directionScore` per block) so the read
follows the selected horizon; `snap.horizons` maps 1W/1M/2M → nearest expiry with
a `fallback` flag (BANKNIFTY/stocks have no weeklies).

Position analyzer (`src/lib/position.ts`): multi-leg payoff, breakevens,
POP + expected P&L (lognormal), net delta/theta, and a rule-based fit assessment.

### The predictive layer (stock selling candidates)

Everything above answers *what does the chain look like now*. The section at the
bottom of `analytics.mjs` answers the different question *is selling this strike
into this expiry likely to pay*, and it is what the stock candidate list ranks by.

**The load-bearing idea**: the market prices the option at its implied vol; we
value it at our forecast of realized vol plus a small drift. The gap between the
premium collected and that fair value is the expected edge (`candidateEdge`),
normalised by a margin proxy so a ₹200 and a ₹4,000 stock compete fairly.

Why it must be measured per name rather than assumed: **Driessen, Maenhout &
Vilkov (2009, J. Finance)** found individual-equity variance risk is essentially
*not* priced — the index variance premium comes from correlation risk. "Sell
premium because premium is rich" is simply false for single stocks.

What replaced what:

| Old | Why it was wrong | New |
|---|---|---|
| `ltp` (raw ₹) | favours expensive stocks, not good trades | `edgePct` on a margin proxy |
| `probProfit = 1−\|Δ\|` | risk-neutral ⇒ fair by construction, zero information | `pMeasureProb` at forecast vol + drift |
| `cushionSigma` ÷ straddle | circular: high IV ⇒ looks "safe" | `cushionSigmaF` ÷ **forecast** σ |
| direction ignored | "Sell CE" on a long-buildup name | `direction` factor, 0.15 weight |

Pieces, all pure and unit-tested:
- `yangZhangVol` — gap-aware OHLC realized vol (~14× more efficient than
  close-to-close). `upstox.dailyCandles` now returns `ohlc` for this; `history`
  stays close-only so the index pipeline is untouched.
- `gapProfile` / `forecastVol` — share of variance arriving overnight, and the
  horizon-matched vol forecast (inflated for gappy names).
- `termStructure`, `cpIvSpread` (Cremers-Weinbaum), `putSmirk` (Xing et al.).
- `sellConviction` — the blended 0-100 score. **Same contract as `directionScore`**:
  components emit s ∈ [0,1], missing ones drop and redistribute pro-rata. Weights
  are hand-set priors, not backtested — same honesty caveat as the direction engine.
- Only the **gap-risk haircut** is aggressive (a multiplier, plus a note). Term
  structure, smirk and direction are scoring components; physical-settlement risk
  (`deliveryRisk`) is a **badge, never a filter** — NSE stock options settle
  physically and ITM shorts face ~40%-of-contract-value margin near expiry.

**IV rank needs history and history needs the seed step.** `stocks.yml` seeds
`public/data/stocks` from the `stocks-data` branch on **every** run (not just
single-symbol) — since that branch is republished as an orphan commit each time,
seeding is the only thing carrying each stock's `ivHistory` forward. Break that
step and IV rank silently never accrues. `ivRank`/`ivPercentile` stay `null` below
20 points and their weight redistributes; `vrp` (IV ÷ forecast RV) carries the same
information from the first run, which is why the feature shipped useful on day one.

The cross-universe list caps **2 strikes per symbol** — without it one rich name's
strike ladder fills the whole list with near-identical trades.

#### The stale-quote trap (found in production — the gate must stay upstream)

The screener ranked `ICICIBANK 2026-10-27 CE 1530` at conviction 83, #2 overall,
quoting ₹8,995/lot off an `ltp` of 12.85 that had **not traded once that
session** — neighbours printed 5.55 and 4.20, and its IV was 1.39× the median of
the strikes that did trade. Across that day's `candidates.json`, **16 of 48 rows
had `volume === 0`** and 8 of 48 had outlier IV, concentrated in the far month.

It was a *selection bias*, not noise: `edge = ltp − fair` carries the heaviest
weight (0.24), so a stale-high print mechanically produces a large apparent edge
and the ranking sorted **toward the most-wrong prices**. The stale IV also
corrupted `delta`, so the `maxDelta` filter was reading greeks derived from a
price nobody traded.

Three things must not be undone:

1. **`oi` and `volume` from the exchange are SHARES, not lots.** Every positive
   OI in the live data is an exact multiple of the name's lot size. The old
   `MIN_STRIKE_OI = 250` was therefore not lax but **inert** — below one lot for
   almost the whole universe, biting only tiny-lot names like DIXON (lot 50).
   The floor now lives in `QUOTE_DEFAULTS.minOiLots`, in lots, in one place.
2. **The gate runs inside `sellCandidates`, upstream of `candidates.slice(0, 24)`.**
   Gate after that slice and a block of 24 stale strikes becomes a handful; gate
   before it and 24 *tradable* strikes get picked. It also runs **before** iv/delta
   are derived, for the delta-corruption reason above.
3. **`quoteContext.bookOpen` decides which branch the gate takes, and the
   volume fallback is UNTESTED IN PRODUCTION.** The design assumed bid/ask vanish
   after 15:30 IST, so `volume` — a session cumulative that survives the close —
   was built as the fallback that keeps a post-close run from rejecting the whole
   universe. **Measured 2026-09-10 at 17:58 IST: that assumption is wrong.** The
   book persists after the close (ICICIBANK 27-Oct CE 1530 still quoted bid 4.00 /
   ask 5.35), so `bookOpen` evaluated **true** and the gate took the two-sided-quote
   branch. The gate is post-close-safe either way, but for a weaker reason than
   originally written: the fallback is pinned only by a unit test and has never
   actually fired live. **If a post-close run ever comes back thin, check this
   first** — that is the path with no production evidence behind it.

Hard exclusion is affordable because the pool is far larger than the 24 shown
(1048 current / 715 next when this was found) — stale strikes get **replaced**,
not subtracted. The run log prints `quote gate: kept N (dropped …)` for the same
reason the news backlog is printed: a gate that silently over-fires is
indistinguishable from a thin market.

`bid`/`ask` are ingested from `market_data` (Upstox) and `bidprice`/`askPrice`
(NSE) at no extra API call, and published through both `slimChain`s. They are
populated, and populated post-close — so `markAt: "bid"` is viable whenever
wanted. It is held at `"ltp"` **by choice, not for want of evidence**: the gate
has already removed the strikes where the last print was badly wrong, and
flipping the mark re-prices every row at once, which would confound the next
verification.

The size of what LTP still overstates, measured the same day: **3.2× on the stale
strike** (₹8,995/lot advertised against a ₹2,800 bid), but only **≤1.21× across
every row that survives the gate**, and under 1.10× for most. That is the case to
weigh if it is revisited — flipping to `"bid"` is what makes `creditPerLot` the
credit a seller could actually collect rather than the last print.

#### The far-OTM trap (found in production — do not undo these three things)

The first live run ranked deep-OTM lottery tickets at the top. LICHSGFIN's
+27%-OTM call traded at ₹3.95 while Black-Scholes valued it at ₹0.14, so 96% of
the premium showed up as "edge". Three separate causes, three fixes:

1. **Every far-OTM strike pegged the same factors.** `edge` clamped at 2% of
   margin, and `cushion`/`survival` saturate by construction out there — so 3 of
   7 components hit 1.0 together. The clamp is now **4%**, which is what restores
   discrimination: edge-per-margin has a real interior maximum along the ladder
   (0.54% → 2.32% → 1.09% on a live SBIN put ladder) and at 2% that shape was
   invisible.
2. **No penalty for betting on an unmeasurable tail.** `tailReliance` = share of
   the premium not explained by modelled fair value; above 0.7 it cuts conviction
   by up to 45% and writes a note. This is the guard that actually stops the
   ranking chasing pennies.
3. **The vol forecast could sit below the name's own long-run realized.**
   `forecastVol` now floors at `0.85 × rv120`. Deliberately asymmetric: vol
   mean-reverts up out of quiet stretches, and for a seller a low forecast is the
   expensive direction.

Regression test: `sellConviction with an empirical sample › ranks the strike
ladder with an interior maximum`. If that ever goes monotonic-outward again, the
list is back to selling lottery tickets.

#### What the bootstrap does and doesn't do

`terminalSample` is a **block** bootstrap (filtered historical simulation):
standardize the name's daily returns, rescale to the forecast vol, resample in
contiguous blocks of horizon/3 (bounded 5-15), sum to the horizon. `riskMetrics`
then prices every strike off that one sorted sample — value, real-world P(OTM)
and CVaR from a single consistent object, with no per-strike sort (the sample is
sorted and a short option's loss is monotone in terminal price, so the tail is
just the k extreme entries). Whole universe: **~430 ms**.

Do not oversell it. Measured at a 37-day horizon, **no block length recovers
excess kurtosis** — it stays ~2.8-3.0 at block 1 through block 37, because
summing that many draws the CLT flattens the daily fat tail regardless. What
blocks do buy is dispersion: terminal sd rises monotonically with block length
(+16% at 12, +30% at 37 vs i.i.d.), which is the conservative direction for a
seller. Both properties are pinned by tests, including one that asserts the
kurtosis limit so nobody later builds on tail shape that isn't there.

The residual gap on wing options is the **volatility smile** — the market charged
~40% IV on that LICHSGFIN wing against a 24% ATM forecast — and history alone
can't settle whether that's overpayment or information. Hence fix (2): flag it
rather than pretend to price it.

#### The same engine on indices — where it's worth MORE

`build-data.mjs` runs the identical scorer, with `A.INDEX_SELL_OPTS` applied:
**cash settlement** (so `deliveryRisk` is null, never a badge — indices don't
deliver) and a **lower margin proxy** (0.08 × spot vs 0.15, since index options
margin far less relative to notional; without it index and stock scores wouldn't
be comparable). `gap` is passed as `null` on purpose — an index has no earnings
and barely gaps, so the haircut would be noise.

The counter-intuitive part: the empirical model earns more here than it does on
monthly stock options, and for the opposite reason to the caveat above. Measured
terminal kurtosis is **~3.5 at 5 trading days and ~3.2 at 10, versus ~2.96 at 21+**
— with only a handful of daily draws the CLT hasn't flattened anything yet, so
Black-Scholes genuinely underprices near-dated index wings. Weeklies are the case
this helps most, which is why the block-length floor is **2, not 5**: at a 5-day
horizon a block of 5 is one block per path and collapses 4000 paths onto ~250
distinct historical windows. Both facts are pinned by tests.

Economically the direction of the research also flips. Individual-equity variance
risk is barely priced, so stock richness must be *verified* per name; the **index**
variance premium is robust and well documented (compensation for correlation
risk), so there the question is how big it is, not whether it exists — which is
what `VolPremiumCard`'s `kind="index"` copy says when VRP drops near or below 1.

---

## Gotchas learned the hard way

- **Sandbox can't reach Upstox/Google News/raw.githubusercontent** — always verify
  data changes by triggering the real workflow, not locally. (raw.githubusercontent
  *does* resolve through the agent proxy in some sessions — worth one `curl` before
  assuming otherwise, since reading the published JSON is the only real check.)
- **The Upstox asset CDN intermittently 403s GitHub runners.** Seen live: both
  instrument-master URLs 403 on one run, fine 30 min either side. Without the
  instrument master the whole stocks build aborts, so `fetchInstruments` retries
  3× with backoff. A run whose "Build stock screener" step lasts ~1 s aborted —
  check the step log for `no NSE instrument master`.
- **A green stocks run does not prove fresh data.** Seeding runs on every build,
  so an aborted build leaves the *seeded* files on disk. The publish guard
  therefore compares `index.json`'s `asOf` before and after the build and refuses
  to republish when it hasn't moved (with a `::warning::`). Never weaken that back
  to a bare file-exists check — it turns a failure into a green run that
  force-pushes stale data.
- **Don't re-list candidate fields by hand.** `candidates.json` rows spread the
  scored candidate; an earlier explicit field list silently dropped
  `tailReliance`/`cvar`/`worst` so the per-stock files had them and the UI (which
  reads `candidates.json`) showed nothing.
- Light mode remaps the **300/400** accent shades only — `amber-200` and friends
  stay as-is and are near-invisible on white. Use `-300` for warning text.
- **Never commit `public/data/*.json`** from a local/fixture run — `git checkout`
  them before committing; the runner regenerates real data.
- Playwright screenshots: abort `**raw.githubusercontent.com**` so the Pages
  fallback loads immediately, else the page sits in a loading state.
- `pkill -f "vite preview"` matches its own shell → exit 144; harmless but noisy.
- Browser caching hides deploys — verify with a private tab / check the build id
  in the header before concluding a change didn't ship.
- **Don't dispatch `stocks.yml` by hand on a weekend or holiday.** The day move
  compares the price with the last close *before today*, and with no session
  today those are the same close, so every stock publishes 0.00% and the
  futures-structure labels and conviction inputs shift with it (seen
  2026-10-10: 194 of 207 structure labels changed, convictions −8…+2). It
  self-corrects at the next weekday run; alerts are unaffected (outside window).

### Per-stock news + events (`scripts/stock-news.mjs`)

**Since 2026-10-10 there are two more NSE feeds and a live path:**
- `nse.fetchCorporateActions` → events dated on the **ex-date** (the day the
  price adjusts); `nse.fetchAnnouncements` → `filings` (last 21 days, kinds in
  `FILING_KINDS`, housekeeping screened out FIRST by `FILING_SKIP` — a
  trading-window notice says "financial results" and would otherwise file as
  Results) and dated events parsed from filing text (con calls, AGM/EGM, board
  meetings). `PERIOD_ENDED` strips "quarter ended September 30" before the date
  is read; without it a yearless period rolls forward a year. **Both endpoints'
  shapes are from public scrapers, not verified from here (sandbox can't reach
  NSE)** — if filings stay empty on names that clearly filed, check the run log
  for `nse announcements` warnings and the field names in `parseAnnouncements`.
- All NSE calls share one primed cookie for 2 min (`primeCookies` caches the
  in-flight promise), so three calls per name don't triple the bot-wall hits.
- `fetchCompanyBundle` is the single entry point, used by the build's rotation
  AND by the Worker's `/news`. It returns `nseOk`; when false the build
  **carries the previous NSE events/filings forward** — before this, any news
  pass on which NSE failed silently erased a stock's known results date.
- The RSS primitives moved to `scripts/rss.mjs` (re-exported from market.mjs)
  because market.mjs imports upstox.mjs → `node:zlib`, which a Worker can't
  bundle. Keep `stock-news.mjs`'s import graph Node-free (`worker/index.test.mjs`
  exercises it; bundle check: `esbuild worker/index.js --bundle --platform=neutral`).
- `snap.outlook` = `{ perf, beta, volume, benchmark }` from `buildOutlook`;
  NIFTY is fetched once per run (`fetchBenchmark`). Quotes now carry `volume`.

`market.mjs` answers "what is happening to the market"; this answers "what is
happening to THIS company". Its RSS primitives (`getText`, `stripTags`,
`decodeEntities`, `tagImpact`, `isTrusted`) are **exported from market.mjs and
reused** — don't fork them.

**Four event sources on purpose, because each fails differently:**

| source | gives | reliability |
|---|---|---|
| `options` | a WINDOW ("something before 25 Aug"), from `termSlope` | never fails, no network |
| `nse` | exact dates (`nse.fetchEventCalendar`, reuses `primeCookies`) | Akamai-gated, intermittent |
| `news` | dates parsed out of headlines | approximate, only sees what got reported |
| Moneycontrol/ET/Mint | extra coverage via Google News `source:` operators | no bespoke scraper to break |

`mergeEvents` dedupes by (kind, date), preferring dated over undated and NSE over
news over options. The options-implied entry is **recomputed every run**, so the
list is never bare even when both scrapes fail.

**How news gets fetched (priority + rotation, since 2026-10-12).** Fetching every
name every run would be rate-limited, so each full run spends a budget of
`NEWS_PER_RUN` (40) names in two parts:
1. **Priority** (`pickNewsPriority`): up to 4 **movers** (`findMovers` — today's
   move minus β×NIFTY minus the sector's excess ≥ 2%, or volume pace ≥ 2.5×),
   refreshed every run; then up to 16 **candidates** from the *previous* run's
   `candidates.json` (this run's list doesn't exist until scoring, which comes
   after news) whose news is ≥ 35 min old — i.e. every other run. Every-run for
   all ~25 candidate names would eat the budget, and scores are too bunched
   (21 names at 60-75 on 9 Oct) to justify a top-N cut.
2. **Rotation** (`pickNewsQueue`): the stalest of everyone else with what's left
   — self-balancing, no cursor, never-fetched first.

Replayed on the 9 Oct published state: 30-36 fetches/run; candidate news peaks
at ~40 min old, the worst stock anywhere ~2.5 h (rotation alone was ~2.8 h). This
is why the live "Fetch latest news" Worker was judged not worth deploying: the
names you'd trade are never more than a run or two behind. The run log prints
`news priority: N (candidates …; movers …); rotation …` — if candidates stays 0
on runs after the first of the day, the seeded `candidates.json` isn't being read.

`findMovers` (and the Outlook tab's `sectorMedian`) take the sector median
**including** the stock itself, and only for 3+ names. Excluding it looks purer
but lets one big mover taint its neighbours: in a 3-name sector BHEL +5% made LT
and ABB read as −2% "own" moves.

Cached news survives via the same seed step `ivHistory` relies on. The
**single-symbol path always fetches**. Without the Worker the stock News button
re-pulls the published copy (labelled "Check for newer news") and links a live
Google News search.

**⚠️ The rotation must only ever see names that RESOLVED to a chain.** The queue
lives in `pickNewsQueue` and is fed from the *fetch pass*, not from `STOCKS` —
`build-stocks.mjs` therefore runs two passes (fetch chains → pick queue → score),
which is the only reason for that split. Feed it the raw universe and the ~33
symbols with no live F&O contracts (delisted or renamed: ZOMATO→ETERNAL,
LTIM→LTM, TATAMOTORS→TMPV …) win the staleness sort **permanently**: they never
write a file, so their `newsAsOf` is null on every future run too.

That is not theoretical — it ran in production for days. The same 15 dead
tickers were fetched every 20 minutes while **48 live names, DELHIVERY among
them, never got news at all**, and both the News and What's Coming panels sat
empty for them. It hid because the build log cheerfully listed 15 refreshed
names every run; what it never said was that the same 15 came back next time.
The log now also prints how many live names are still awaiting a first fetch —
that number must trend to 0, and a run where it doesn't is the tell.

`mentionsCompany` is load-bearing: Google honours an OR query loosely, so without
it a ticker like TITAN or TRENT drags in unrelated headlines.

### Sector tags

`stocks-universe.mjs` rows are `[symbol, name, sector]` — a **trading** grouping,
not GICS (PSU and private banks sit together because they trade together). Peers
are computed client-side from `index.json`, so the panel costs zero requests. A
missing tag silently drops a name from its peer group, so a test asserts every
row has one.

**The file grew 190 → 241 rows** when the live F&O list was derived from the
instrument master and 51 of 206 underlyings turned out to be unmapped (newer
entrants plus renames: ZOMATO→ETERNAL, Tata Motors' demerger→TMPV, LTIM→LTM).
Two consequences worth knowing:

- **The stock screener's universe grew with it**, ~157 → ~206 names, so
  `stocks.yml` does ~30% more chain calls per run. That is a real runtime cost,
  and also a fix: the screener had been silently missing 49 live F&O names.
- 35 older rows no longer have F&O contracts. They resolve to nothing and drop
  out on their own — harmless, and deliberately left in place.

Refresh this whenever SEBI/NSE revise the F&O list. The tell is a live F&O
name that shows up in the stock screener without a peer group.

---

## Telegram conviction alerts (`scripts/alerts.mjs`, `alerts-state` branch)

> **Dec 2026 rework (owner's call) — read this first; parts of the history below are superseded.**
> - **The plain 📈 Stocks feed is retired** (its "Conviction alerts" step was removed from
>   `stocks.yml`; `stocks.json` stays on `alerts-state`, unread). 💎 **Premium is the only stock feed.**
> - **Premium gate** = the Gate Lab's stock *Recommended*: conviction 65+ · cushion 1.2σ+ · ROM 3%+ ·
>   **5–20 days** · no known results before expiry · **traded today** (volume > 0) · **best strike per
>   stock + expiry** (`RULES[SHARP].bestPerCard`). Archive to 16 Dec: 55 alerts, 1 in the money.
> - **Index gate** = the index *Recommended*: conviction 40+ · cushion 1.5σ+ · ROM 2%+ · **7–16 days** ·
>   traded today · best strike per index + expiry · not on expiry day. **Both sides alert; puts are
>   highlighted** (own `NEW PE` section, ` · 🟢 put` on the card, put cards first) because every
>   in-the-money result in the archive came from calls. DROPPED below 37 (exitBuffer 3).
> - New gate pieces: `DEFAULT_MAX_DTE`, `DEFAULT_REQUIRE_TRADED`; repo variables `ALERT_MAX_DTE_SHARP`,
>   `ALERT_MAX_DTE_INDEX`, `ALERT_MIN_DTE_INDEX` (data.yml / stocks.yml pass them). Any old `ALERT_MIN_*`
>   **repository variable still set overrides these defaults** — clear them in Settings if present.
> - **The end-of-day report now rides the premium step** (`HEARTBEAT_FEED`); `formatEod`/`formatHeartbeat`
>   take `stocksState = null` to mean "Stocks retired".
> - Both gates passed a five-part out-of-sample test (`analysis/test-gate.mjs` on the
>   `claude/top-selling-candidates-performance-rkpkce` branch). Weights and bars are archive-fitted:
>   re-test after each monthly expiry.

A step at the end of `stocks.yml` and of `data.yml` messages the owner's
Telegram bot when a contract crosses the bar, and follows it afterwards:

| event | when |
|---|---|
| 🔔 NEW | a contract on the **displayed** list passes its entry gate (see *The firing gates* below) — stocks: conviction ≥ 70, ROM ≥ 5%, ≥ 5 days; indices: conviction ≥ 60, **`cushionSigmaF` ≥ 1.5σ**, best strike of its card. **Once per contract, ever** |
| ⬆️⬇️ MOVED | tracked, still above the bar, score changed by any amount |
| 🔻 DROPPED | tracked, fell below the bar → untracked (a re-cross re-tracks silently — never a second NEW) |
| 🚪 LEFT | tracked, no longer scored at all (or expiry day) → untracked |

One message per run, **always with sound** — the owner explicitly asked for no
silent messages (2026-09-25), score moves included. Don't reintroduce
`disable_notification` without asking. Every gate is overridable with repo
**variables**: `ALERT_MIN_CONV_STOCK` / `ALERT_MIN_ROM_STOCK` / `ALERT_MIN_DTE_STOCK`
and `ALERT_MIN_CONV_INDEX` / `ALERT_MIN_ROM_INDEX` / `ALERT_MIN_CUSHION_INDEX`
(all six are passed to all three alert workflows, since the EOD report renders
both sources). Stock alerts mark ⭐ 75+ / 🔥 80+; index NEW alerts carry the
archive basis line instead (`INDEX_BASIS`), which says plainly that 60+ rests on
only 7 settled trades.
Messages are **cards**, one per underlying + expiry: a bold `SYMBOL · 27 Oct`
line, then `Monthly · 31 days left · lot 65`, then one `<pre>` block (Telegram
has no table markup). Inside it, sections NEW / MOVED / DROPPED / REMOVED /
EXPIRED — the exit reason is the section title, not a column — and **every row
in a card carries the same columns**: strike+type, CONV (`64→63` for a change), PREM,
**ROM%** (credit ÷ the scorer's own margin proxy × spot × lot, `MARGIN_PCT`: 15%
stocks, 8% indices), **CUSH** on index cards only, placed before PREM (distance to
strike in forecast σ — the index gate, so it leads; percent OTM is deliberately
never shown) and **POP%** (`pProfit`, the real-world
forecast-vol probability of expiring worthless — never `probProfit`, which is
1−|Δ| and carries no information). Missing inputs print `–`, never a guess.
**Results warning on stock cards (2026-10-27).** A stock card whose expiry has
results, a board meeting or an earnings call in front of it gets a line under the
header — `⚠️ Results 29 Oct (in 2 days) — before expiry` — outside the `<pre>`, so
row width is untouched. Added after a LAURUSLABS 2360 CE alert went out with
results two days away and nothing said so. **Warning only, by the owner's
choice**: which trades alert is unchanged. Results-type only; corporate actions
stay on the screener's grey marker. Rows get `earnings` from the stock file's
`events` (`earningsDates` in `collectStocks`), `snapshotOf` keeps it in state so
EOD/snapshot cards warn too, `earningsBefore` applies the today→expiry window.
Index cards never warn.
**Rows must stay ≤ 28 chars**: Telegram on the owner's upright iPhone scrolls a
`<pre>` sideways at ~30 (two screenshots, 2026-09-28 — the first at 36, the
second at 30). Hence `55000CE` with no space, `ROM`/`POP` headers, premiums
≥ ₹100 to one decimal, and 7-letter section titles. That is why credit per lot is not a
column — it is PREM × lot, and the lot is in the card header. A test pins the
width. **Index cards are the exception at ≤ 32**: the owner asked for ROM on them
too (2026-10-07) and, offered the choice, kept all six columns and accepted a slight
sideways scroll rather than drop POP or CUSH. Index ROM on 1.5σ+ strikes runs
~2–4%. Cards holding a NEW lead, highest conviction first. Manual check: Actions → **Send test alert** (tick
*mock* to see a sample alert).

**The return bar (2026-10-01, owner's call to cut volume).** A contract only
*starts* being tracked if its ROM (`romPct`: credit ÷ margin proxy × spot × lot)
clears `DEFAULT_MIN_ROM` — 5% stocks (indices had 3% until cushion replaced it on
2026-10-03; now 0); repo variables
`ALERT_MIN_ROM_STOCK` / `ALERT_MIN_ROM_INDEX` override. Missing ROM → no entry.
**ROM is never an exit**: it shrinks as the option decays in the seller's favour,
so exiting on it would announce every winning trade as a drop. State `version: 2`
marks the switch; a v1 state has its sub-bar contracts dropped silently once.
**Index anti-noise rules (2026-10-01, `RULES.indices`; stocks deliberately
excluded — `RULES.stocks` keeps every move).** Moves are reported only at 3+
points from the last *reported* score (`reported` on the tracked snapshot, so
small steps add up); DROPPED only below 57 (3 under the bar — 57–59 stays tracked
quietly, and is left out of the EOD/snapshot lists, which show only 60+); NEW
once per contract ever (originally once per IST day — see below); REMOVED only after 2 consecutive runs off the list (expiry day stays
immediate). Replayed through the real script, index messages per day:

| | before | return bar only | + anti-noise |
|---|---|---|---|
| 29 Sep (busy) | ~60 | 59 | **43** (events 529 → 131) |
| 30 Sep | ~57 | 37 | **26** |

Events fell ~4×, messages less, because most remaining runs carry 1–2 genuine
changes. The next lever, if still too many, is batching (e.g. an hourly digest
— replayed at ~10/day), which changes *when* messages arrive, not what counts.

**The firing gates (2026-10-03, owner's rule — the stricter gate on top of the
screener; the screener itself still shows everything it scores).**

| source | entry gate |
|---|---|
| indices | conviction ≥ 60 **and** `cushionSigmaF` ≥ 1.5σ (`cushionSigma` only if F is null) **and** the best qualifying strike of its index + expiry **and** not on expiry day |
| stocks | conviction ≥ 70 **and** ROM ≥ 5% **and** ≥ 5 days to expiry |

All in `qualifies()` + `RULES` + `DEFAULT_*` at the top of `alerts.mjs`. Why:

- **Cushion, not days, for indices.** Measured on the EOD archive
  (`state/outcomes.jsonl`, settled index trades, `cushion_sigma` = forecast σ):
  outcomes are monotone in cushion. To 2 Oct, at cushion ≥ 1.5σ: **136 at conviction
  40+, 0 finished ITM, worst +0.5%; 65 at 50+; only 7 at 60+.** The 1.25–1.5σ band
  is where the losers were (SENSEX 1 Oct 72100–72300 PE, worst −3.2% at 40+), so
  the owner's 1.25 became 1.5. Sigma already contains the horizon, which a percent
  or a day count doesn't.
- **60 and best-strike are for VOLUME, not evidence.** The owner's 40+ · 1.5σ let
  ~80 index contracts qualify at any moment; replayed 28 Sep–1 Oct that was 40–110
  NEW a day. The archive's "handful a day" counts one snapshot a day; the bot sees
  every 10-minute run, where strikes churn along the ladder. 60+ evidence is thin
  (7 trades) and the alert says so.
- **No expiry-day entry.** Archive entries are post-close, so `entry_dte ≥ 1`; an
  intraday same-day sale was never measured.
- **Cushion is measured on indices ONLY.** Nobody has run the cut on the stock
  book; stocks stay on conviction/ROM/days until someone does. Don't unify them.
- **No path-dependent rules** (stops, profit takes, rolls): the archive has a gap
  in daily marks 26 Aug – 14 Sep, so only entry-to-settlement is measured.
- **Exits stay conviction-based**, as with ROM — cushion shrinks as spot moves and
  time passes, and exiting on it would announce trades as drops for the wrong reason.
- **Once per contract, ever** (`announced: {key: expiry}` in state, pruned at
  expiry, both sources; `loadAnnounced` also reads the old `{date, keys}` shape).
  A strike that loses "best" keeps being followed; the next best is NEW once.

Replayed through the real script (chained state, 28 Sep – 1 Oct), index NEW per
day **18 / 3 / 11 / 21**, no contract NEW twice. Messages per day were 29 / 20 /
26 / 37 — mostly MOVED follow-ups, which the owner chose to keep. If that is still
too many, the levers are the index `moveMin` or batching follow-ups; the entry
side is already where the owner wanted it.

State `version: 3` marks this switch: a v1/v2 state is **cleared and re-armed**
(one "armed" message per feed listing what qualifies now), and today's old
`announced` keys are forgotten so nothing is tracked silently out of the armed list.

Things that will bite:
- **Entry is displayed-list only; tracking is not.** A stock that leaves the
  cross-universe top 24 keeps being followed through its own file (which scores
  more strikes). An index contract has no such fallback — it gets one LEFT.
- **Scores are only compared 09:15–15:50 IST on weekdays** (`inAlertWindow`).
  Outside the session a rebuild re-prices the *same* closing quotes with less
  time to expiry (wall-clock time), so fair value falls and conviction drifts up
  with nothing traded. Found live: a GitHub `schedule:` run of data.yml fired
  ~7 h late at 23:17 IST and announced BANKNIFTY 55000 CE 66→69 on identical
  prices. Outside the window nothing is compared or saved; only the end-of-day
  heartbeat may still go out. (The underlying scorer behaviour — overnight
  hours counted as decay — is untouched and worth a look on its own.)
- **Freshness gates everything.** Stocks run only when the publish guard says
  `ok`; indices compare each index's `asOf` with the last one processed (data.yml
  has no guard of its own). A name whose file wasn't refreshed this run is held
  silently rather than reported as LEFT.
- **Delivery is at-least-once.** State is written only after Telegram accepts
  the message; a failed send or push turns the run red and the next run resends.
- **`alerts-state` is NOT force-pushed**, unlike every other data branch. Both
  workflows write to it (`stocks.json`, `indices.json`); a force push from one
  would erase the other's state and re-announce everything it was tracking.
  `scripts/alerts-state.sh` rebases on a rejected push instead.
- **A missing state file arms instead of alerting**: one "alerts armed"
  message listing everything already above the bar, then normal operation.
  Deleting `alerts-state` is the way to reset tracking without a flood.
- **The end-of-day report rides the stock job**, not a GitHub `schedule:` — the
  first stock run at/after 15:30 IST sends it (`formatEod`): runs checked,
  events and tracked counts (⚠️ if either feed ran zero times), then **every
  contract still at/above its alert level at the close**, as ABOVE cards with the
  usual columns. It is built from the tracked sets, which only change inside
  market hours, so it is the closing picture. Resend on demand: Actions → **Send
  test alert** → tick *eod*. Tick *snapshot* instead for **what passes the rules
  right now** (tracked contracts from the last run, re-filtered by the return
  bar, since a tracked contract can slip under it), headed "snapshot … as of". No heartbeat by
  ~15:50 IST on a trading day means the stock job didn't run after the close.
- Index weekly/monthly labels come from `isMonthly(date, listed)`: last listed
  expiry of its month AND in the month's final 9 days. Date alone can't do it —
  NIFTY 22 Sep (weekly) and a holiday-shifted monthly (Mon 23 Nov) sit the same
  distance from month end.

### Premium feed — `stocks-sharp` (2026-11-01, owner's spec)

A **second stock feed, in addition to the one above** — the existing feed's
thresholds, state and messages are untouched. Same machinery, run twice:
`stocks.yml` has a separate **Premium alerts** step after **Conviction alerts**
running `alerts.mjs --source stocks-sharp` with its own state file
`stocks-sharp.json` on `alerts-state` (never force-pushed — three state files now
share that branch). NEW / MOVED / DROPPED / LEFT, once-per-contract-ever, the
09:15–15:50 window and the publish-guard freshness check all come from the shared
code. `FEEDS` maps the feed key to its data (`stocks`), title and icon; rows keep
`source: "stocks"`, which is what picks the 15% margin proxy.

| entry gate (displayed `candidates.json` list only) | default | override |
|---|---|---|
| conviction | ≥ 70 | `ALERT_MIN_CONV_SHARP` |
| ROM (credit ÷ 15% × spot × lot) | ≥ 5% | `ALERT_MIN_ROM_SHARP` |
| cushion, `cushionOf()` = `cushionSigmaF` (IV-based only if F missing) | ≥ 1.25σ | `ALERT_MIN_CUSHION_SHARP` |
| days to expiry | ≥ 5 | `ALERT_MIN_DTE_SHARP` |
| no Results date known on the entry day, from that day through expiry | on | — |

- **Entry only**, like every gate: exits stay conviction-based (DROPPED below 70),
  because ROM and cushion shrink as a short goes the seller's way.
- **1.25σ is the owner's floor, not an archive measurement** — the cushion cut has
  still only been run on the index book.
- **Results**: `build-stocks.mjs` stamps `nextResults` (first `kind: "Results"`
  date from today through that row's expiry, via `nextResults()` in
  `stock-news.mjs`) on every candidates.json row. **Today counts** — results on the
  entry day usually land after the close. `resultsInLife()` falls back to the stock
  file's `earnings` (Results kind only) for a candidates.json built before the
  stamp. Board meetings and earnings calls don't block; NSE results meetings are
  already classified `Results` (`nse.mjs`: purpose matches /result/).
- **Output**: each NEW is a premium card (`premium.mjs`: rendered image via
  `sendPhoto`, 🔥 message effect, *Open in Xerxes* / *NSE option chain* buttons,
  pinned). Follow-ups go as one text message headed `💎 Xerxes · Premium`. The
  first run with no state file **arms** with one text summary, not a burst of cards.
  If the image can't be rendered (resvg missing), the same caption and buttons go
  out as text — a premium alert is never lost to rendering.
- **The card states the price it was decided on** (owner's ask, 2026-11-03): a
  band under the trade with **LTP** (large), bid / ask, spot, and **"priced
  HH:MM IST"** — when that stock's chain was fetched (`quotedAt`, stamped in
  `fetchStock` and carried snap → candidates.json → alert row), not when the
  message went out (that's the footer's "sent"). The snapshot's `asOf` is stamped
  at scoring, after the fetch pass over ~200 names, so it can trail the quote by
  minutes; it is only the fallback for files built before `quotedAt` existed.
  The caption repeats it: `LTP ₹x × lot = credit` plus an italic priced/bid/ask/spot
  line. Missing bid/ask or time are left out, never guessed.
- **Results announced after a card** (owner's ask, 2026-11-04). The gate can only
  skip results already *known*: RVNL 202.5 CE got its card on 2 Nov, and NSE
  listed results for 13 Nov only on 4 Nov (archive: no dated Results at the 2 or
  3 Nov close; a dateless news mention on 3 Nov, which by the owner's choice is
  never counted). By then the contract had dropped under 70 and wasn't tracked,
  so nothing said so. Now every premium run checks **every contract a card went
  out for** (`announced`, until expiry — tracked or not) via `resultsWarnings`,
  and sends one `⚠️ Results announced before your expiry` text: results date,
  days before expiry, card price vs now (bid/ask) and spot. Once per (contract,
  results date) in `resultsWarned`; a rescheduled date warns again. `cards`
  records each card's LTP and date from now on (pre-2026-11-04 cards have none,
  so that part is left out). Results kind only, like the gate. `--mock` sends a
  sample.
- **A known results date must never drop out for a run (bug, 9 Nov).** KALYANKJIL
  reported 10 Nov and the date was in its file from 4 Nov, yet three premium
  cards went out at 15:01-15:15 on 9 Nov. The run log has `nse event calendar
  KALYANKJIL: 403`: the calendar call failed while corporate actions and
  announcements answered, so `nseOk` was true, the carry-forward (which only ran
  on `!nseOk`) didn't, and the build replaced the events with a set that had no
  results date; the evening rebuild got it back. Two fixes, both pinned by tests:
  1. **Data** — `fetchEventCalendar` returns `null` on failure (403, network, a
     bot-wall page that isn't an array) and `[]` only for a real empty answer;
     the bundle reports `calendarOk`; `carryNseEvents` keeps the previous NSE
     events whenever the calendar itself failed, not only when all of NSE did.
  2. **Premium memory** — `knownResults` in `stocks-sharp.json`: every Results
     date the feed has seen, per stock, until it passes (`rememberResults`).
     `applyKnownResults` stamps it onto rows before the gate, and the results
     warnings read it too. A date moved later stays remembered until the old day
     passes — the safe error for a seller.
- resvg is installed per run into `$RUNNER_TEMP/resvg` and found through
  `RESVG_DIR`; the repo's own dependencies are never installed on the data runner.
  Fonts are bundled in `scripts/fonts` (Inter, OFL).
- **End-of-day report and `--snapshot` lead with it** (owner's call, 2026-11-01):
  a `💎 Premium` block above Stocks and Indices, a Premium row in the run counts,
  `premium HH:MM` on the "Last run" line, and a ⚠️ if the premium step ran zero
  times while stocks ran. `formatEod`/`formatHeartbeat` take the premium state as
  `sharpState`; left undefined they render the old two-feed report. The report is
  sent from the stock step, which runs **before** the premium step, so the premium
  list is as of the premium feed's previous run (~20 min earlier) — its time is on
  the "Last run" line. Premium contracts usually show under Stocks too; the feeds
  track independently.
- `ALERT_MIN_CUSHION_STOCK` now also exists — it sets a cushion floor on the
  **existing** stock feed (default 0 = off, unchanged). `pick()` ignores values
  ≤ 0 and falls back to the default, so a variable set to 0 does NOT switch a
  floor off — set a value too small to bind (e.g. 0.01) instead.
- Volume check, 30 Oct close: 0 displayed stocks at conviction 70+ (max 65), so
  neither feed fired. Of 14 at 60+, cushion ≥ 1.25σ left 4 and the results rule 2
  — expect premium cards to be rare.

### Real margin (2026-12-18, display only)

ROM everywhere is a **proxy**: credit ÷ (15% × spot × lot) for stocks. On
WAAREEENER 2240 CE (18 Dec, after a −9% day) a broker blocked **₹1.01L** against
the proxy's ₹55k, so the proxy read 3.6% where the real return was 2.0%.
`build-stocks.mjs → stampMargins` now asks Upstox `/v2/charges/margin` for every
displayed candidate (one request per contract, SELL one lot, product D) and stamps
`margin` / `marginSpan` / `marginExposure` / `romReal` onto candidates.json rows.
Shown on the screener's expanded row, on Premium cards (tile + caption) and in
the gate lab's Premium table. **No gate reads it** — the gates were tested on the
proxy, the archive has no historical margins, so a real-margin rule would be
untested. The run log prints `upstox margins: N/M`; a `DENIED 401/403` there
means the Analytics token can't call the endpoint, and everything falls back to
"real margin not fetched".

**Lots are per expiry (2026-12-18).** NSE revises lot sizes from a given series
on, so the near and far month can differ (Dec/Jan 2026: PFC 1300/1525, RVNL
1925/2525, IRFC 5425/6450, WAAREEENER 175/225). `pickIndex` returns
`lotByExpiry`; every expiry block carries its own `lotSize`, and `snap.lotSize`
is the **nearest** expiry's (it used to be whichever row the instrument master
listed first). Anything that turns a premium into rupees must use the expiry's
lot: credit per lot, candidates.json `lot`, alert rows, Premium cards,
`SellTable`, the position analyzer. ROM is lot-free (credit and capital scale
together), so no gate decision changed; the OI floor and liquidity score now
count in the right lots, a small scoring change. The margin step logs
`contract lot differs from the stock file's` — after this fix that line should
stop appearing; if it comes back, a lot is being read from the wrong place.

## Retired: the cross-sectional ranker (removed 2026-09-25)

There used to be a fourth moving part — a Python decile ranker (`nse-ranker/`,
`ranker.yml`, `ranker-validate.yml`) behind a **Ranks** tile on the instrument
picker. It was deleted in full: engine, tests, both workflows, the UI route and
the `ranker-data` URL builder. It never cleared its own skill gate (Kronos
measured ICIR −0.335; 12-1 momentum as the engine measured 0.266 against a 0.30
bar set in advance), so it was gated shut for its whole life.

**The `ranker-data` branch is deliberately left on the remote.** Deleting code
should not destroy data. Nothing reads it and nothing writes it any more; it is
frozen at its last publish. Don't wire anything back to it by accident, and
don't delete it without a separate decision to do so.

## Backlog (not started)

- Chain tab: tap-a-strike tooltip + IV-smile overlay.
- Index sell conviction passes `ivRank: null` into the scorer
  (`build-data.mjs:434`) even though `metrics.ivRank`/`ivPercentile` ARE computed
  and written for display. So an index score is a 6-factor blend (weights
  renormalised to .267/.200/.167/.144/.111/.111) while a mature stock score is the
  full 7. The other four index overrides are each documented in `INDEX_SELL_OPTS`;
  this one is not, and no test pins it. Decide whether it's intentional and then
  either comment it or pass the real value.
- Build-time warning when the Upstox token is near expiry.
- **Conviction Book** (deferred 2026-09-25) — a daily performance record of the
  screener's own top candidates, meant for the route slot the Ranks tile vacated.
  Reference design: the hand-built "September conviction book" artifact. Worked
  out before it was parked:
  - **Displayed list only** — `candidates.json → expiries[].candidates` (top 24 per
    slot), never the full scored universe, which is ~4× larger and reads better.
    One position per contract, entered the first day it shows at conviction ≥ 60.
  - Take only the **settlement** (`intrinsic`) from the archive's
    `state/outcomes.jsonl`; its `entry_ltp` is from the first day a strike was
    *scored*, not displayed. An expired contract with no outcome row is "pending",
    never a mark.
  - The hand-built "cleared 60" column counts **new** contracts (18 Sep: 8 of 48
    rows ≥ 60, 1 new). Label it that way.
  - On the displayed list, settled to date: 70+ = 20 contracts, 1 ITM, +5.28% mean,
    worst −2.71%. The "every top-band trade won" claim holds only on the full universe.
  - Open question: the archive is private and Pages is public. Leaning: a daily
    `book.yml` here reading the archive with a **read-only deploy key**, publishing
    to an orphan `book-data` branch. That makes the daily-list history public —
    needs a yes first.
- Optional, judged not worth it for now (2026-10-12): deploy the Cloudflare
  Worker (`worker/`) for live news fetches and on-demand rebuilds. The news
  priority rotation covers the need; the code is in place if that changes.

---

## The EOD archive — a fourth moving part (separate PRIVATE repo)

**`JazzeshWolf/xerxes-eod-archive`** (private, deployed 2026-08-11).

It exists because `stocks.yml` publishes with `force_orphan: true`: `stocks-data`
holds **exactly one commit**, so every build destroys the previous snapshot.
Nothing else on earth keeps that history — that repo is the only copy. Two rules
follow, and both are load-bearing:

- **A missed day is unrecoverable.** There is no backfill source to go back to.
- **Never force-push and never `force_orphan` there.** Reproducing this repo's
  own history-destroying bug on the only surviving copy of the data is the worst
  available outcome; a test fails its build if either string appears in its
  scripts or workflow.

How it works:

- Cron `35 10 * * 1-5` (16:05 IST) — 20 min after the last stock build of the day
  (10:15 UTC = 15:45 IST), which is the one carrying closing prices.
- It **verifies `index.json.asOf`** is today's date AND at/after 10:00 UTC rather
  than trusting the clock. Both checks earn their keep: a failed upstream build
  leaves the *previous* day's files in place looking perfectly valid, and a
  manual dispatch at lunchtime would otherwise be filed as the day's close and
  then locked in by the idempotency check.
- Failure writes a `missed_days` row and exits **0**. A market holiday is an
  expected outcome, not a job failure — a red X every holiday just trains
  everyone to ignore the alerts that matter.
- Stores `archive/YYYY-MM-DD/{stocks,indices}/*.json.gz` (~2.6 MB/day,
  write-once) plus a normalised SQLite `xerxes.db` keyed
  `(trade_date, symbol, expiry, strike, type)`. Rows come from the **chain**, not
  the candidate list, so a strike keeps an unbroken price path on days it drops
  off the ranking.

**Do not keep a second copy of the archiver in this repo** — it cannot run from
here and only rots. As of 2026-08-20: 8 trading days, 149k rows, 37 MB total.

### GitHub's scheduler, again

Same lesson as the `schedule:` blocks above, with a twist. The archive's cron
**does** fire, but 20–50 min late. That is harmless *there* only because upstream
stops rebuilding after the close, so the day's final snapshot sits on
`stocks-data` until the next morning — roughly a 16-hour window, not a 25-minute
one. Do not copy that tolerance back to `data.yml`/`stocks.yml`, where lateness
during market hours is exactly the problem cron-job.org was brought in to solve.

### What the archive has already measured

It is a measurement instrument now, not just a backup — these came out of
querying it, and they correct assumptions that are easy to make from the code:

- **News is far fresher than `NEWS_PER_RUN` suggests.** With 25 names per build
  and builds landing roughly every 15 min, the ~208-name universe completes a
  full lap in **~2 hours**. Measured on 2026-08-20: **208 of 208** stocks
  refreshed that day, median news age at the 16:15 IST snapshot **42 min**, worst
  case **1.7 h**. A stock showing "fetched 8h ago" is simply being viewed after
  hours, when builds have stopped — not a stuck rotation.
- **The `mentionsCompany` ticker collision is real but small.** Foreign listings
  sharing a ticker (Flanigan's `NYSEAMERICAN:BDL`, `CPI FIM (BDL:ORCL)` vs
  Bharat Dynamics) leaked **12 of 1,936 headlines — 0.6%**, across 10 symbols,
  and cleared themselves within a week as they aged out. Short/generic tickers
  are the exposure: `OIL`, `ABB`, `CAMS`, `SAIL`, `KEI`. If it is ever worth
  fixing, the shape is to reject a ticker match sitting inside an
  exchange-qualified symbol (`EXCH:TICKER`) while still matching a bare
  capitalised ticker in prose.

## External references worth keeping

### `public-apis/public-apis` — curated free-API directory
<https://github.com/public-apis/public-apis> (the README *is* the project,
~236 KB, ~50 categories). Scanned 2026-08-20 for anything that helps Xerxes.

**The useful finding is an absence: there is no NSE/BSE option chain source in
it.** The India entries are `Indian Mutual Fund` (mfapi.in) and `Razorpay IFSC`
(bank codes); every equity API in the list (Alpha Vantage, Finnhub, Polygon,
Marketstack, IEX, Alpaca) is US equities/ETFs. So the Upstox-token-expiry risk in
the credentials table above has **no drop-in alternative here** — don't go
looking.

One candidate worth remembering: **MarketAux** (<https://www.marketaux.com/>,
apiKey, free tier) serves market news with **tagged tickers**, which sidesteps
headline text-matching — the whole class of bug `mentionsCompany` guards against.
At a measured 0.6% collision rate it is not worth a migration; and check NSE
coverage first, since these aggregators are usually thin on Indian mid-caps,
which is most of this universe.
