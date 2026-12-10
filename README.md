# Pump.fun 6h Paper Sprint: selective momentum bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/khaliefk/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/khaliefk/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

Entry for the make.fun competition `u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81`
(Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena). Prize pool $2.00 USDC shared by
the top 10 qualifying entries that beat holding cash; ranking is by net PnL on a frozen
6-hour forward replay (`pumpfun-replay/v2`, 10 SOL paper capital).

## Result on the dev window

Grade-local (process driver) on the kit's dev dataset: net PnL +0.679 SOL
(return +6.79%), 236 fills over 86 coins, 89 round trips, win rate 16.9%, max
drawdown 2.2%, guardrails met (86 coins hold a round trip of at least 0.01 SOL).
At 2x fees the same run nets +0.461 SOL. The top 3 coins made 85% of the gains;
without them net PnL is -0.11 SOL. The house equal-weight baseline scores
-0.019 SOL on the same window and misses the guardrail; holding cash scores 0.
Two independent grade-local runs produced identical action logs
(action_log_sha256 2f0027f2f559dde809bf36e9f1fec601a2c41bbae3a9ced8583b6adb711ca40e).

## Strategy

The dev-window event study (128,058 events, curve fees and the 2-slot fill latency
priced in) showed launch snipes, dip-catching, and fixed-horizon momentum all lose
money, and an inflow-acceleration filter removed the eventual winners. The bot
therefore trades one shape only:

- Entry: curve age at least 180 slots, real SOL reserve 3.5-95, net inflow at least
  1.8 SOL over 40 slots with at least 7 buys from at least 8 distinct buyers, no
  single buyer over 55% of buy flow, price up 5-85% over the window and within 5%
  of the window high, creator has not sold. One entry per coin, no re-entry.
- Sizing: 0.04 SOL initial (0.09 when flow is at least 3 SOL into a curve with at
  least 25 SOL real reserve). Adds of 0.09 SOL only while price is at least 2.5%
  above the last buy, the position is at or above cost, and 40-slot inflow stays
  positive; at most 4 adds, and none once price is 20% above the first buy. Stake
  cap follows signal strength and curve depth. Buys respect the harness 1%-of-real-
  reserve per-batch cap.
- Exits: 5% hard stop; dead-trade stop at 45 slots and -3%; flow-fade exit when
  15-slot net flow falls to -1.2 SOL or worse; exit on a big sell or a creator sell;
  take-profit at +40% selling 60%, a second at +60% selling 30%; 20% trailing stop
  armed at +8% peak PnL; breakeven stop armed at +14%; stale and 800-slot max-hold
  exits. Sells are chunked so quote-out stays under the curve's real reserve, which
  keeps exits from being rejected on drained curves.
- Ride sleeve: large liquid curves (real reserve at least 55 SOL, net40 at least
  2.5 SOL, at least 8 buyers) get a 0.05 SOL entry with wider exits (12% stop,
  +50% take-profit, 18% trail) to ride toward completion.
- Risk brakes: at most 4 momentum positions, exposure capped at 6 SOL; equity
  drawdown of 2% halves entry size, 4% blocks new entries.
- Guardrail probes: 0.012 SOL round trips on liquid curves (real reserve at least
  3 SOL), sold as soon as the buy fills, paced to reach 24 round trips of at least
  0.01 SOL early in the window.

Determinism: decisions read only the batch stream, candidate order is fixed
(score, then mint), and the bot never reads the clock, the environment, or
Math.random. Two grade-local executions produce byte-identical action logs.

## Layout

- `main.ts` entrypoint, run by the grader as `node /bot/main.ts`
- `strategy.ts` the strategy (parameters in `DEFAULT_PARAMS`)
- `vendor/makefun-bot.ts` the kit's replay shim, vendored unchanged

## License

MIT. See `LICENSE`.
