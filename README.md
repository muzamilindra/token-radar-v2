# token-radar-v2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/muzamilindra/token-radar-v2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/muzamilindra/token-radar-v2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: every protocol in the sealed DefiLlama snapshot that records no token, ranked
by an implied value, each with a farm plan. Entry for make.fun's "Build the best token launch radar"
bounty.

## What it does

`main.ts` reads `/input/snapshot.json`, scores every launch candidate with `lib/model.ts`, and writes
`board.json` (the ranked board), `data.js` (the page's data), a copy of `dashboard/` and
`screenshots/`, and the judge's `dossier.json`.

One formula scores every row, with no protocol name special-cased:

```
implied = TVL × peer multiple × maturity × momentum
```

- `peer multiple` is the median market cap over TVL of the protocols that already trade in the same
  category, each ratio clamped to 0.01–10× so one legacy pool cannot set the category. The median is
  shrunk toward the snapshot-wide median by peer count, `(n × category + 3 × market) / (n + 3)`, so a
  thin category borrows the market's number instead of inheriting it whole. The page prints `n=` and
  the raw median beside every multiple it uses.
- `maturity` rises from 0.50 at first listing to 1.0 after four tokenless years; a protocol with no
  listing date in the snapshot takes the snapshot's median age and is marked *not recorded*.
- `momentum` is the seven-day TVL change clamped to −50 %…+150 %, weighted 0.50.

The board covers the house watchlist (a floor, never a ceiling) and every other launch candidate the
snapshot holds. Exchanges, versioned pools and wrapped or staked products of a live token are set
aside; the 119 protocols whose token already trades are kept apart and their multiples are the ones
the board borrows from.

## The page

`dashboard/` is static: `index.html`, `app.css`, `app.js`, no framework and no network. It renders a
value map (TVL against implied value, log-log, watchlist and top-ten marked), a sortable and
filterable board, and a detail rail with the full calculation and the selected protocol's farm plan.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json   # a file, or a directory holding snapshot.json
```

Node 22.18+; standard library only.

## Layout

- `main.ts` — entrypoint: reads the snapshot, validates the board against the gate's rules, writes `/output`.
- `lib/model.ts` — snapshot parsing, the peer-multiple model, farm plans, the gate's board checks.
- `dashboard/` — the page: value map, board, filters, sort and the per-protocol detail rail.
- `screenshots/` — the board, a detail view and a filtered view of that page.
- `vendor/makefun-board.ts` — make.fun's vendored dossier library (copied from the kit's starter).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
