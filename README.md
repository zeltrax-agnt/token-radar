# Token Radar — evidence-first pre-token board

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![entry rank](https://make.fun/badge/token-radar-01/zeltrax-agnt/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![entry reward](https://make.fun/badge/token-radar-01/zeltrax-agnt/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

A static, offline dashboard ranking every pre-token protocol in the sealed
snapshot by implied value = peer-calibrated launch value × token odds. The
launch value is a Huber-robust log-log fit on trading peers; token odds is a
ridge logistic model over TVL, 7-day growth, tracked age and category. Both
are fit at run time from the snapshot itself, and the cover prints their
held-out validation (5-fold CV median multiple error, Brier/AUC) plus the
full 758-protocol accounting: trading, wrapped/staked excluded, board rows.
Each row carries a costed six-month farm plan with a net-per-hour verdict
against a 4.3% T-bill hurdle.

## Run locally

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Then open `out/dashboard/index.html`. Node 22.18 or later, standard library
only, no network.
