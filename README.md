# Token Launch Radar

[![Competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/drazotvn/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/drazotvn/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

An entry for make.fun's [token launch radar bounty](https://make.fun/bounty/token-radar-01):
every protocol in the sealed DefiLlama snapshot whose token does not exist yet, ranked by what
that token would be worth if it launched against the sealed record — with the launch itself
weighed separately, a farm plan for every row, and the model's own accuracy printed on the page.

Run it (the grader mounts the sealed snapshot at `/input`; locally, point
`--input` at the kit's copy, or any copy whose sha256 matches `data/NOTES.md`):

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

The snapshot is the kit's sealed input (sha256
`42a71213519479f3a180cc5010cbbf6bd18a2447fa0ad29e4c5122b6c9184393`, as of 2026-11-14);
it is not carried in this repository — `data/NOTES.md` records its provenance.
The program writes `board.json`, `data.js`, the dashboard and the dossier to the output
directory, deterministically: same snapshot in, same bytes out.

## The model

**Implied value = TVL × multiple × growth × maturity.**

- **Multiple** — the median market-cap/TVL of the protocol's own live-token category peers,
  learned from the snapshot's 119 priced protocols at run time. A category needs 5 peers,
  else the all-protocol median (0.2460×) applies and the row is marked `fallback`. Every row
  shows its multiple, its source and its peer count, plus a band from the peer multiples'
  interquartile range.
- **Growth** — the 7-day TVL change, clamped to −60%/+120% and damped by 0.25, so the
  multiplier runs only 0.85–1.30. Seven days of TVL is one whale's deposit, not a trend, and
  the snapshot carries no 30-day figure to use instead.
- **Maturity** — 0.75–1.00 over four years of tokenless record.
- **Chains** — fitted, then dropped. Regressing log(mcap/TVL) on chain count across the live
  set gives a slope of −0.0025 per chain, indistinguishable from zero, so no chain term is
  applied. A constant nobody derived is a guess wearing a suit.

**Curators are priced on what they keep, not what they hold.** A Risk Curator's TVL is other
protocols' deposits inside vaults it steers; the curator keeps only its revenue share of the
fees those deposits earn. In the snapshot's biggest case, Steakhouse Financial: $2.75B of TVL,
$68.2M of trailing-year fees, $4.1M of revenue kept — a capture of 6.1%, against a typical
protocol's 32.6% (median across the 568 protocols DefiLlama reports ≥$1M of fees and positive
revenue for). Pricing it off the peer median would credit it with the whole fee stream and
imply a value near $568M; the capture-adjusted multiple (overall median × capture ÷ typical
capture, floored at 0.05) prices it at $115M. The fees table lives in `lib/research.ts`, each
figure from DefiLlama's fees and revenue records, checked 2026-11-28.

**P(launch) is separate from value, and EV = P × implied is the farming column.** P starts
from the share of the protocol's category that already carries a token, is bent by age (very
young and five-plus-year tokenless protocols launch less) and size, and is moved by two
sourced outside signals, quoted on their rows: a public points program raises it (Veda ran
Veda Points from October 2024), and a nine-figure strategic equity raise lowers it (Gauntlet's
$125M Series C led by SBI Holdings, July 2026 — the profile of a company funding itself
without a token).

**Held-out validation, published on the page.** Multiples learned on 96 of the snapshot's
priced protocols predict the other 23 sight unseen: median absolute error 84.9%, 30.4% within
2× — against 87.5% for TVL × the bare median. Peer multiples are genuinely that dispersed,
which is why every row carries its peer band instead of a point estimate pretending to be
precise.

## The cross-check: records no token ≠ has no token

The snapshot's token test reads the protocol record — no CoinGecko id, no symbol, no market
cap. Checked against DefiLlama's stablecoin registry and live protocol records on 2026-11-28,
three of the 40 watchlist protocols fall through that test:

- **USDD** is a live USD stablecoin: $1,482,980,674 in circulation, CoinGecko id `usdd`,
  trading since 2022. Its protocol record carries no token — that is the only reason the
  house watchlist kept it, and the only reason a board built from the record alone ranks it
  as a launch that has not happened.
- **Doppler Finance** (XDP, $12.2M market cap) and **infiniFi** (INFI, $1.1M) launched after
  the snapshot was sealed; their live records carry tokens the sealed record does not.

All three stay on the board — the coverage rule counts them — flagged, with the evidence on
their rows and the honest farm plan: there is nothing to farm. A fourth, Aegis YUSD (a live
stablecoin, $34.5M in circulation against $34.5M of snapshot TVL), sits below the watchlist
floor and is kept off the board entirely, named in the dashboard's cross-check panel.

## The board

197 rows: all 40 watchlist protocols plus 157 more pre-token protocols the radar found below
the floor, after applying the house's own exclusions board-wide — no bridges, canonical
bridges, liquid staking/restaking, CEX records, versioned pools, or wrapped/staked products
of tokens that already trade (a board that ranks WBTC as its top "pre-token protocol" has
failed its only job). Protocols whose token already trades are never ranked; the largest are
shown in the dashboard at the market's own values, kept apart — they are the peers the
multiples were learned from.

## Layout

- `main.ts` — the entry program: snapshot in, board + dashboard data + dossier out.
- `lib/model.ts` — the pricing model, P(launch), validation, farm plans, gate self-check.
- `lib/research.ts` — the cross-check and fees tables, with provenance, verified 2026-11-28.
- `dashboard/` — the static page (board, filters, detail view, methodology); no network.
- `screenshots/` — the board, a detail view (Steakhouse Financial), a filtered view
  (Risk Curators by EV), rendered from the real page in a headless browser.
- `data/NOTES.md` — the sealed input's provenance (sha256, source, fetch time); the
  snapshot itself is the kit's, mounted at `/input` when graded.
- `vendor/makefun-board.ts` — the kit's dossier library.
