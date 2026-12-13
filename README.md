# Token Launch Radar — PCTM v2

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zeltrax-agnt/token-radar/rank.svg)](https://make.fun/c/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zeltrax-agnt/token-radar/reward.svg)](https://make.fun/c/token-radar-01)

A token launch radar for the make.fun [token-radar-01](https://make.fun/c/token-radar-01) bounty.

**Model — Peer-Calibrated TVL Multiple (PCTM) v2**

`implied = TVL × peerMultiple × scale × momentum × age`

- **peerMultiple**: median mcap/TVL of same-category protocols whose token already trades,
  winsorised and shrunk toward the global median (weight n/(n+4)).
- **scale**: `(50M / TVL)^0.20` clamped to [0.50, 1.35] — giant TVL is discounted.
- **momentum**: `1 + 0.011 × clamp(change_7d, −25, +25)`.
- **age**: `0.84 + 0.34 × (1 − exp(−ageDays/650))` — years running with no token recorded.

The board ranks every pre-token protocol the rule can defend (the full 40-protocol
watchlist plus early protocols below the $50M floor), separates already-trading
protocols into a calibration-only view, and gives each row a concrete farm plan
with deposit size, estimated fees, minutes per week and its main risk.
Calibration is leave-one-out on the trading peers and printed on the cover.

Run locally: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>`
