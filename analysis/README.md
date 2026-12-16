# analysis/ — the Gate Lab toolkit

Tooling behind the two Gate Lab artifacts. Nothing here is run by the app or by any
workflow; it only reads the private EOD archive and writes local files.

| Page | Artifact |
|---|---|
| The Gate Lab (stocks) | https://claude.ai/artifact/Gu1ks4cP1kP6Awc6pH4wNm |
| The Index Gate Lab | https://claude.ai/artifact/XM4buNQo8bYHGrznaoNfgV |

## Update the pages

```bash
bash analysis/update.sh        # clones/pulls ../xerxes-eod-archive, rebuilds its db, builds both pages
```

Then publish `analysis/out/lab.html` and `analysis/out/ilab.html` to the two artifacts.
`analysis/out/` is git-ignored: data is rebuilt, never committed.

Check a page before publishing (every preset, phone + desktop, script errors):

```bash
node analysis/check-page.mjs analysis/out/lab.html
```

## Files

| File | What it does |
|---|---|
| `build.mjs` | archive → `lab.json` / `ilab.json` (displayed lists, price paths, settlements, events, premium cards) |
| `cards.mjs` | every premium Telegram card, at the card price, from `alerts-state` history |
| `assemble.mjs` | data + `templates/<lab|ilab>.html` → the publishable page |
| `templates/` | the two pages (all page logic, presets, charts) with a `__DATA__` slot |
| `engine.mjs` | the page's selection / exit / stats logic in Node, for testing gates |
| `test-gate.mjs` | the five-part curve-fitting test for one gate |
| `check-page.mjs` | headless-browser read of every preset |

## Test a gate

```bash
node analysis/test-gate.mjs stk analysis/out/lab.json '{"cush":1.2,"conv":65,"rom":3,"dte":5,"dteMax":20,"res":"skip"}'
node analysis/test-gate.mjs idx analysis/out/ilab.json '{"cush":1.5,"rom":2,"conv":40,"dte":7,"dteMax":16}'
```

Five checks with bars fixed in advance: neighbours (≥80% of one-notch moves hold), time split
(profitable both sides, rankings carry over), forward (after the gate was frozen), luck (beats ≥90%
of random same-mix baskets), concentration (biggest names removed).

## Verified

`build.mjs` was rebuilt from scratch on 16 Dec 2026 and checked against the data embedded in the
published pages at that time (archive to the 8 Dec close, 89 premium cards): every section of both
files came out byte-identical.

## Current presets (stock lab)

| Preset | Rule |
|---|---|
| Recommended | cushion ≥ 1.2σ · conviction ≥ 65 · ROM ≥ 3% · 5–20 days · skip known results · traded |
| Old Recommended (Nov) | cushion ≥ 1.25σ · conviction ≥ 70 · ROM ≥ 5% · ≥ 5 days · skip results · traded |
| Premium feed | the Telegram premium bot's rules (= Old Recommended, any quote) |
| Best fit (≤20 days) | conviction ≥ 72 · ROM ≥ 4% · ≤ 20 days · skip results (deliberate curve fit) |

Index lab Recommended: cushion ≥ 1.5σ · ROM ≥ 2% · conviction ≥ 40 · 7–16 days.
