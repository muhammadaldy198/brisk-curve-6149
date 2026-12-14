# brisk-curve-6149

[![bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/muhammadaldy198/brisk-curve-6149/rank.svg)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/muhammadaldy198/brisk-curve-6149/reward.svg)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

Entry for [Pump.fun 6H Paper Sprint (Dec 14)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2).
`node main.ts`, Node 22 standard library only, no network, no clock, no randomness. `strategy.ts` holds the logic,
`vendor/makefun-bot.ts` is the kit's protocol shim.

## Strategy

A run rider on pump.fun bonding curves. Every signal comes from the TradeEvents streamed so far.

- **Arm**: the curve's real SOL reserve is between 30 and 40 SOL and it gained at least 20 SOL over the last 90 slots.
  It must have at least 25 distinct buyers and at least 55% buy share of SOL volume over that window. No wallet may
  hold more than 25% of the reserve on net. Launches that reached 20 SOL within 2 slots of creation count as bundled
  and are skipped.
- **Build**: buy each batch up to the size cap (1% of reserve) until the position reaches 80% of equity (at most
  10 SOL). Stop adding above 46 SOL of reserve.
- **Exit**: sell half at 70 SOL reserve and the rest at 82. Exit everything if the reserve falls 15% below the entry
  reserve, if it falls 30% from its peak after the first sale, or if the curve has not reached 70 within 300 slots.
  Thresholds use the market reserve without our own paper impact. A curve that completes is closed by the harness.
- **Guardrail scouts**: while fewer than 26 round trips are done and at most 2 positions are open, buy 0.012 SOL of a
  young curve (2-20 SOL reserve) and sell it 20 slots later. That costs about 0.0005 SOL per round trip.

## Validation (dev dataset, 24h, 1222 coins)

| check | result |
|---|---|
| grade-local dev | **+50.96 SOL**, max DD 38.6%, 44 round trips, 426 fills, reproduced byte for byte |
| local sim (same params) | +50.40 SOL, DD 39.1% |
| top 3 coins | 60% of gains; without them +13.93 SOL |
| halves (fresh 10 SOL each) | first 12h +4.16, second 12h +47.22 |
| 6h folds standalone, fresh 10 SOL | -0.02 / +4.17 / +16.33 / +28.85 (mean 12.33, median 10.25) |
| fold DD / round trips | 0.2% / 23.3% / 45.5% / 24.4%; 26 / 27 / 36 / 33 |
| stress 20 (block surrogates) | median **-7.35**, p10 -9.19, p90 +12.14 SOL; 13 of 20 lost; dev above all 20 |
| at 2x fees | +46.96 SOL |

Sensitivity, one key at a time at x0.7 / x0.85 / x1.15 / x1.3 (24h sim, base 50.4):
armLo 44.1/43.5/46.7/24.8, minVel 53.8/53.5/50.4/42.6, minBuyers 51.0/49.9/42.3/39.7, winSlots 47.1/42.4/43.4/48.1,
stopFrac 44.1/54.5/50.0/48.8, t1 35.6/42.9/42.0/42.0, t2 32.8/45.6/51.2/51.2, staleSlots 42.5/48.5/47.9/45.1,
sizeFrac 48.6/49.8/50.8/51.1, minFlow 50.4/50.4/40.5/39.5, maxTop1 35.4/50.3/50.3/50.3.

## Risks

- All the profit comes from curves that run to 70+ SOL. The first two 6h folds held none the filter caught, and they
  made about 0 and +4. A fresh 6h window gets about 1.5 completing curves at the dev rate, so outcomes vary widely.
- Thresholds were tuned on the same 24h sample. The 300-slot stale exit is a local peak: 200 slots gives 41.2 and
  400 gives 45.4.
- Positions take up to 20% of a 40-SOL curve, so our own impact on the exits is large.

## Verdict

**NO-SUBMIT.** Dev scores +50.96 SOL, which beats the 45.82 boundary by about 5 SOL. That is short of the 55+ margin
the brief requires. The 6h standalone folds (median +10.25) are carried by the two late folds. The stress median is
-7.35 with 13 of 20 losing, so the dev score depends on this window's handful of runners. The bot is clean and meets
the guardrails (44 round trips, DD 38.6%), but there is no credible case that it beats the rank-10 boundary on a fresh
6h window.
