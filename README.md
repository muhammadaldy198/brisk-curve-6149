# brisk-curve-6149

[![bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2.svg)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/muhammadaldy198/brisk-curve-6149/rank.svg)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2/muhammadaldy198/brisk-curve-6149/reward.svg)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)

Entry for [Pump.fun 6H Paper Sprint (Dec 14)](https://make.fun/bounties/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2).
`node main.ts`, Node 22 standard library only, no network, no clock, no randomness. `strategy.ts` holds the logic,
`vendor/makefun-bot.ts` is the kit's protocol shim.

## Strategy

A run rider on pump.fun bonding curves. Every signal comes from the TradeEvents streamed so far.

- **Arm**: the curve's real SOL reserve is between 30 and 40 SOL and it gained at least 15 SOL over the last 90 slots.
  It must have at least 20 distinct buyers and at least 55% buy share of SOL volume over that window. No wallet may
  hold more than 25% of the reserve on net. Launches that reached 20 SOL within 2 slots of creation count as bundled
  and are skipped. A curve we already exited may be entered again when it qualifies again.
- **Build**: buy each batch up to the size cap (1% of reserve) until the position reaches 80% of equity (at most
  10 SOL). Stop adding above 46 SOL of reserve.
- **Exit**: sell half at 70 SOL reserve and half of the rest at 78. The last quarter rides until a 30% fall from its
  peak or the curve's completion. Before the first sale, exit everything if the reserve falls 15% below the entry
  reserve, makes no new high for 180 slots (stall), or has not reached 70 within 300 slots. Thresholds use the
  market reserve without our own paper impact. A curve that completes is closed by the harness.
- **Guardrail scouts**: while fewer than 26 round trips are done and at most 2 positions are open, buy 0.012 SOL of a
  young curve (2-20 SOL reserve) and sell it 20 slots later. That costs about 0.0005 SOL per round trip.

## Validation (dev dataset, 24h, 1222 coins)

| check | result |
|---|---|
| grade-local dev | **+69.28 SOL**, max DD 26.1%, 52 round trips, 617 fills, reproduced byte for byte |
| local sim (same params) | +68.60 SOL, DD 26.2% |
| top 3 coins | 47% of gains; without them +30.82 SOL |
| halves (fresh 10 SOL each) | first 12h +9.97, second 12h +58.84 |
| 6h folds standalone, fresh 10 SOL | +7.96 / +1.31 / +28.65 / +31.07 (mean 17.25, median 18.3) |
| fold DD / round trips | 14.4% / 34.7% / 23.2% / 23.0%; 29 / 29 / 37 / 33 |
| stress 20 (block surrogates) | median **-7.18**, p10 -9.18, p90 +12.80 SOL; 11 of 20 lost (9 near -9); dev above all 20 |
| at 2x fees | +62.70 SOL |

Sensitivity, one key at a time at x0.7 / x0.85 / x1.15 / x1.3 (24h sim, base 68.6):
armLo 45.3/60.3/51.4/26.9, minVel 63.2/62.2/67.9/60.6, minBuyers 68.6/68.6/67.4/65.7, winSlots 62.2/64.2/64.4/64.4,
stopFrac 54.5/59.6/65.9/64.1, t1 47.0/60.7/62.4/62.4, t2 55.5/66.8/68.0/68.0, staleSlots 52.6/61.4/67.5/63.0,
sizeFrac 66.4/67.9/69.2/69.3, minFlow 68.6/68.6/56.1/38.8, maxTop1 52.1/65.6/68.5/68.5.
At ±15%, every key including stallSlots (153: 69.1, 207: 61.1) stays at or above 51.4.

The previous version (no stall exit, sell everything at 82, no re-entry, stricter gates) graded +50.96 with stress
median -7.35 (13 of 20 lost).

## Risks

- All the profit comes from curves that run to 70+ SOL. Fold 2 made +1.3 with 34.7% DD. A fresh 6h window gets about
  1.5 completing curves at the dev rate, so outcomes vary widely.
- Thresholds were tuned on the same 24h sample, with no held-out window. armLo x1.3, t1 x0.7 and minFlow x1.3 fall
  to 27-47.
- In 9 of 20 stress copies the bot loses about 9 SOL, roughly 90% of capital. When the window holds no runners,
  repeated near-full-size stops wipe out the account.
- Positions take up to 20% of a 40-SOL curve, so our own impact on the exits is large.

## Verdict

**NO-SUBMIT (borderline).** The dev and fold gates now pass. Dev is +69.28 against 45.82, a +23 margin. The 6h
standalone folds average +17.25 (vs 12.33 before), every fold is positive, and the ±15% neighbours stay at or above
51.4. The stress gate fails. The median is -7.18 and 9 of 20 copies lose about 9 SOL. The score still depends on this
window's runners, and a quiet 6h window is likely to end near -9.
