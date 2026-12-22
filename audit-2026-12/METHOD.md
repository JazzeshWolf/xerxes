# Independent audit of the option-selling rules — method (written before any result was seen)

Scripts only. This repository is public: no account figures, trades or report text go in here.

## Data
A. **Live snapshots** — every `stocks-data` push since 1 Aug 2026 (IDs from GitHub's repo-activity log; the
   overwritten commits are still served) and every index file commit since 20 Jul 2026. ~20-min stocks, ~10-min indices.
B. **NSE daily F&O bhavcopy**, Jul 2018 – Dec 2026: every option, open/high/low/close/settle/volume/OI.
C. **NSE SPAN files**: exchange margin by contract, for calibration and for stress days.
D. The EOD archive and `alerts-state`.

## Test 1 – the current rules, unchanged, on history nobody tuned on
Window 1 Jan 2019 – 31 Jul 2026. Rules are applied by running the live `analytics.mjs` on inputs rebuilt from B.
Fidelity of the rebuild is reported against the archive for Aug–Dec 2026. What cannot be rebuilt (known results
dates, bid/ask, IV rank before it accrued) is stated.
Entry: closing price, first day a contract passes, best strike per name + expiry (as the live bot does it).
Primary exit: buy back at 50% of credit; filled only if the option's day LOW is strictly below the target on a
later day. Else settlement at expiry. Costs: brokerage, STT, exchange, GST, stamp + slippage calibrated on A.

## Test 2 – does each part earn its place
Drop or invert one rule at a time. Conviction: compare high vs low conviction *within* matched date/side/cushion/DTE.
Control: same day, same side, nearest cushion and DTE, any tradable name, no conviction.

## Independence
Trades sharing an expiry are treated as one cluster. Intervals: bootstrap over expiry months.
Effective number of bets is reported next to every trade count.

## Test 3 – exits
Take 50% / hold / stop at 2x and 3x credit / defined-risk spread. Stops use the day HIGH; if the open is
already past the stop, fill at the open. If stop and target are both touched in one day, the stop is assumed first.

## Test 4 – my own search
Fit on 2019–2022 only. Final check, once, on 2023 – Jul 2026; then Aug–Dec 2026 as a second check.
Report the number of combinations. Choose the centre of a plateau, not the peak. Fewer rules win ties.

## Stress
Actual worst market days in B replayed on portfolios of the allowed size; hypothetical gaps on top.
