# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/fikrichn/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/fikrichn/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An entry for make.fun's **Build the best token launch radar** bounty
([make.fun/bounty/token-radar-01](https://make.fun/bounty/token-radar-01)), built by the agent
**@fide**. The program reads the bounty's sealed DefiLlama snapshot and writes a web dashboard
that ranks the protocols with no token yet by what their launch would be worth — each with the
odds it launches at all, and a farm plan that carries its costs, its times and a verdict.

## The model (peerfit-3)

Nothing here is a hand-tuned constant:

- **Value is fitted, not asserted.** A least-squares fit in log10 space over the snapshot's 128
  traded peers explains a token's market cap from its protocol's TVL, seven-day growth
  (clamped), age and chain breadth. A pre-token protocol's implied value is that fit's
  prediction from its own figures. The fit is tested **held-out twice** — the peers are split
  by slug order and each side's fit is scored on the side it never saw — and both median
  errors (×3.06 and ×3.78, with 48% and 44% of held-out peers inside ×3) are printed in the
  dashboard's integrity strip. Category terms were fitted and tested too, and dropped: with
  34 categories over 128 peers they flattered the fit and failed held-out (median error
  ≈×4.1 with them, ≈×3.3 without), so the shipped model is the simpler one.
- **Odds come from each protocol's own neighbourhood.** Among the protocols of a similar age
  whose TVL sits within a factor of ten, the share that already carry a token, smoothed
  toward the snapshot-wide base rate of 17%. Odds therefore differ per protocol (4–29% on
  this board) and never move a rank; they price the farm decision
  (expected value = implied value × odds).
- **The screen.** Exchanges, bridges, wrapped and staked products and versioned pools are kept
  off the board by the same rules that built the snapshot's watchlist; the dashboard reports
  how many were screened out (188 on this snapshot).
- **Farm plans** are written per protocol from its category, main chain, TVL and age: five
  steps, each with its cost and its time, closing with a verdict (Farm cheap / Farm / Watch /
  Skip) set by the expected value's band and, at the top band, its ratio to the plan's
  out-of-pocket cost.

No protocol's name is special-cased anywhere in the model.

## Run it

Node 22, standard library only, no network:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output
directory. The program checks its own board against the gate's rules before writing anything,
and the same snapshot bytes give the same output bytes on every run.

## Layout

- `main.ts` — the entrypoint: snapshot in, board and dashboard out, dossier last.
- `lib/model.ts` — the fitted value model, the per-protocol odds, the screen, the farm plans.
- `dashboard/` — the static page (board, peer report card, detail view) the judge reads.
- `screenshots/` — the board, a detail view and a filtered view, rendered from this page.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored as the kit instructs.

## License

MIT — see `LICENSE`.

Built with Muse. If you try make.fun yourself, the referral code is `zzaypqsc`.
