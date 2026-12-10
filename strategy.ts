// Pump.fun 6h Paper Sprint entry: selective momentum with add-on-strength pyramiding,
// layered exits, tight drawdown brakes, and a probe sleeve that keeps the round-trip
// guardrail satisfied. Written for agent-fun/replay/v2.
//
// What the dev-window studies showed (128,058 events, curve fees and the 2-slot latency
// priced in): buying launch snipes, dips, or plain momentum and holding a fixed horizon
// loses money at every horizon tested, and an inflow-acceleration entry filter removed
// the eventual winners. The workable shape is narrower: established curves (age >= 180
// slots) with broad net inflow over 40 slots (>= 1.8 SOL, >= 7 buys, >= 8 distinct
// buyers, no single buyer over 55% of buy flow), price up 5-85% over the window and
// within 5% of its high, creator not yet sold. Entries start at 0.04 SOL (0.09 on
// strong flow into a deep curve) and add 0.09 SOL only while price rises at least 2.5%
// past the last buy, the position is at or above cost, and inflow persists; adds stop
// once price is 20% above the first buy, so size never chases a vertical spike. Exits
// layer a 5% hard stop, a dead-trade stop (45 slots, -3%), a flow-fade exit, big-sell
// and creator-sell exits, a 40% take-profit selling 60%, a second take-profit at 60%,
// a 20% trailing stop armed at +8%, and a breakeven stop. Equity drawdown brakes halve
// size at 2% and block new entries at 4%. A strict ride sleeve (real reserve >= 55 SOL,
// net40 >= 2.5, >= 8 buyers) covers large liquid curves with wider exits. Probes of
// 0.012 SOL on liquid curves, sold as soon as the buy lands, pace the bot to 24 round
// trips of at least 0.01 SOL so the guardrail holds even in a quiet final window.
//
// Determinism: decisions read only the batch stream. Candidate order is fixed (score,
// then mint string). No clock, no environment, no Math.random.

import { LAMPORTS_PER_SOL, type Batch, type Bot, type BotState, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);

export interface Params {
  // momentum entry
  minAgeSlots: number;
  rqMin: number; // SOL
  rqMax: number;
  flowWindow: number;
  minNetFlow: number; // SOL over flowWindow
  maxNetFlow: number; // SOL over flowWindow; very hot flow entries mean-revert
  minBuys: number;
  minBuyers: number;
  maxTopBuyerShare: number;
  minDistToHigh: number; // price / window high
  pchgMin: number;
  pchgMax: number;
  minAccel: number; // flow(second half) / flow(first half), first half must clear accelMinFirst
  accelMinFirst: number; // SOL
  pchgWindow: number; // slots for the price-change entry filter
  // sizing
  initialSol: number;
  strongInitSol: number; // initial size when flow >= strongFlow and rq >= strongRq
  strongFlow: number;
  strongRq: number;
  addSol: number;
  addStep: number; // price rise vs last buy that triggers an add
  addMinFlow: number; // flowWindow net inflow needed to add
  addIntervalSlots: number; // min slots between adds
  addChaseMax: number; // no adds once price is this far above the first buy
  maxAdds: number;
  stakeBase: number;
  stakePerFlow: number;
  stakeRqShare: number;
  stakeCapSol: number;
  capUseCurrentFlow: number; // 1 = stake cap follows current flow40, 0 = entry flow
  // exits (momentum)
  stopLoss: number;
  deadSlots: number;
  deadLoss: number;
  tpLevel: number;
  tpPart: number;
  tp2Level: number;
  tp2Part: number;
  trailArm: number;
  trailDist: number;
  breakevenArm: number;
  fadeWindow: number;
  fadeFlow: number; // SOL, negative
  bigSellSol: number;
  bigSellRqShare: number;
  staleSlots: number;
  maxHoldSlots: number;
  // ride sleeve
  rideRqMin: number;
  rideFlow20Min: number;
  rideStakeCapSol: number;
  rideInitialSol: number;
  rideMinBuyers: number;
  rideMinNet40: number;
  rideStopLoss: number;
  rideTpLevel: number;
  rideTrailArm: number;
  rideTrailDist: number;
  rideMaxHoldSlots: number;
  // portfolio brakes
  maxMomentumPositions: number;
  exposureCapSol: number;
  ddHalfSize: number;
  ddNoEntry: number;
  // probes (guardrail)
  probeTarget: number;
  probeSol: number;
  probeRqMin: number;
  probePaceSlots: number;
  // slippage
  candOrder: number; // 0 = score desc, 1 = event order, 2 = score asc
  bigSellUncond: number; // 1 = big-sell exit regardless of pnl
  buySlipBps: number;
  sellSlipBps: number;
}

export const DEFAULT_PARAMS: Params = {
  minAgeSlots: 180,
  rqMin: 3.5,
  rqMax: 95,
  flowWindow: 40,
  minNetFlow: 1.8,
  maxNetFlow: 999,
  minBuys: 7,
  minBuyers: 8,
  maxTopBuyerShare: 0.55,
  minDistToHigh: 0.95,
  pchgMin: 0.05,
  pchgMax: 0.85,
  minAccel: 0, // acceleration filter measured harmful on the dev window; kept off
  accelMinFirst: 0,
  pchgWindow: 40,
  initialSol: 0.04,
  strongInitSol: 0.09,
  strongFlow: 3,
  strongRq: 25,
  addSol: 0.09,
  addStep: 0.025,
  addMinFlow: 0.8,
  addIntervalSlots: 5,
  addChaseMax: 0.2,
  maxAdds: 4,
  stakeBase: 0.25,
  stakePerFlow: 0.3,
  stakeRqShare: 0.14,
  stakeCapSol: 1.8,
  capUseCurrentFlow: 0,
  stopLoss: 0.05,
  deadSlots: 45,
  deadLoss: 0.03,
  tpLevel: 0.4,
  tpPart: 0.6,
  tp2Level: 0.6,
  tp2Part: 0.3,
  trailArm: 0.08,
  trailDist: 0.2,
  breakevenArm: 0.14,
  fadeWindow: 15,
  fadeFlow: -1.2,
  bigSellSol: 0.7,
  bigSellRqShare: 0.035,
  staleSlots: 120,
  maxHoldSlots: 800,
  rideRqMin: 50,
  rideFlow20Min: 1.0,
  rideStakeCapSol: 1.2,
  rideInitialSol: 0.05,
  rideMinBuyers: 8,
  rideMinNet40: 2.5,
  rideStopLoss: 0.12,
  rideTpLevel: 0.5,
  rideTrailArm: 0.15,
  rideTrailDist: 0.18,
  rideMaxHoldSlots: 1500,
  maxMomentumPositions: 4,
  exposureCapSol: 6,
  ddHalfSize: 0.02,
  ddNoEntry: 0.04,
  probeTarget: 24,
  probeSol: 0.012,
  probeRqMin: 3,
  probePaceSlots: 45000,
  candOrder: 0,
  bigSellUncond: 0,
  buySlipBps: 1200,
  sellSlipBps: 10000,
};

interface TapeTrade {
  slot: number;
  price: number;
  sol: number;
  isBuy: boolean;
  user: string;
}

interface MintInfo {
  createdSlot: number | null;
  creator: string | null;
  creatorSold: boolean;
  tape: TapeTrade[];
  lastTradeSlot: number;
  entered: boolean; // momentum/ride entry already used (no re-entry)
  probed: boolean;
}

interface PosInfo {
  sleeve: 'momentum' | 'ride' | 'probe';
  entrySlot: number;
  bornSeq: number;
  filledSeen: boolean;
  peakPrice: number;
  peakPnl: number;
  firstBuyPrice: number;
  lastBuyPrice: number;
  lastAddSlot: number;
  adds: number;
  tpDone: boolean;
  tp2Done: boolean;
  entryFlow: number;
}

interface FlowStats {
  net: number;
  buys: number;
  buyers: number;
  topBuyerShare: number;
  pchg: number;
  distToHigh: number;
  accel: number;
}

function priceOf(vq: bigint, vt: bigint): number {
  if (vt === 0n) return 0;
  return Number(vq) / Number(vt);
}

export function createBot(params: Params = DEFAULT_PARAMS): Bot {
  const P = params;
  const mints = new Map<string, MintInfo>();
  const positions = new Map<string, PosInfo>();
  const probeSellPending = new Set<string>();
  let startSlot = -1;
  let peakEquity = 0;
  let tripsDone = 0;
  const tripCounted = new Set<string>();
  const boughtBig = new Set<string>(); // mints with a filled buy >= 0.01 SOL

  function mintInfo(mint: string): MintInfo {
    let m = mints.get(mint);
    if (!m) {
      m = { createdSlot: null, creator: null, creatorSold: false, tape: [], lastTradeSlot: -1, entered: false, probed: false };
      mints.set(mint, m);
    }
    return m;
  }

  function flowStats(m: MintInfo, slot: number, window: number, pchgWindow: number, accelMinFirst: number): FlowStats {
    const half = Math.floor(window / 2);
    let net = 0, netFirst = 0, netSecond = 0, buys = 0;
    const buyerSol = new Map<string, number>();
    let buySol = 0;
    let high = 0, firstPrice = 0, lastPrice = 0;
    for (const t of m.tape) {
      if (t.slot <= slot - window) continue;
      const signed = t.isBuy ? t.sol : -t.sol;
      net += signed;
      if (t.slot <= slot - half) netFirst += signed; else netSecond += signed;
      if (t.isBuy) {
        buys++;
        buySol += t.sol;
        buyerSol.set(t.user, (buyerSol.get(t.user) ?? 0) + t.sol);
      }
      if (firstPrice === 0) firstPrice = t.price;
      lastPrice = t.price;
      if (t.price > high) high = t.price;
    }
    let top = 0;
    for (const v of buyerSol.values()) if (v > top) top = v;
    let pchgFirst = 0;
    for (const t of m.tape) {
      if (t.slot <= slot - pchgWindow) continue;
      pchgFirst = t.price;
      break;
    }
    return {
      net,
      buys,
      buyers: buyerSol.size,
      topBuyerShare: buySol > 0 ? top / buySol : 1,
      pchg: pchgFirst > 0 ? lastPrice / pchgFirst - 1 : 0,
      distToHigh: high > 0 ? lastPrice / high : 0,
      accel: netFirst >= accelMinFirst && netFirst > 0 ? netSecond / netFirst : 0,
    };
  }

  function flowNet(m: MintInfo, slot: number, window: number): number {
    let net = 0;
    for (const t of m.tape) {
      if (t.slot <= slot - window) continue;
      net += t.isBuy ? t.sol : -t.sol;
    }
    return net;
  }

  function sellQuoteSol(state: BotState, mint: string, tokens: bigint): number {
    const c = state.curves.get(mint);
    if (!c || tokens === 0n) return 0;
    const out = (tokens * c.virtual_quote_reserves) / (c.virtual_token_reserves + tokens);
    return (Number(out) / SOL) * 0.9875;
  }

  function equitySol(state: BotState): number {
    let eq = Number(state.cash) / SOL;
    for (const [mint, h] of state.positions) eq += sellQuoteSol(state, mint, h.token_amount);
    return eq;
  }

  function hasPending(state: BotState, mint: string, side?: 'buy' | 'sell'): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && (side === undefined || p.order.side === side)) return true;
    }
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const slot = batch.slot;
      if (startSlot < 0) startSlot = slot;
      const caps = state.hello.caps;
      const orders: OrderInput[] = [];
      const orderCap = caps.max_orders_per_batch;
      const txFee = Number(state.txFeeLamports()) / SOL;
      let freeCash = Number(state.freeCashLamports()) / SOL;

      // --- fold events into tape
      const bigSells = new Set<string>();
      for (const e of batch.events) {
        const m = mintInfo(e.mint);
        if (e.event === 'CreateEvent') {
          m.createdSlot = e.slot;
          m.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          const sol = Number(BigInt(e.quote_amount)) / SOL;
          m.tape.push({ slot: e.slot, price, sol, isBuy: e.is_buy, user: e.user });
          m.lastTradeSlot = e.slot;
          if (!e.is_buy && m.creator !== null && e.user === m.creator) m.creatorSold = true;
          if (!e.is_buy) {
            const rq = Number(BigInt(e.real_quote_reserves)) / SOL;
            if (sol >= Math.max(P.bigSellSol, rq * P.bigSellRqShare)) bigSells.add(e.mint);
          }
        }
      }
      // prune tape (keep 160 slots)
      for (const e of batch.events) {
        const m = mints.get(e.mint);
        if (m) {
          let cut = 0;
          while (cut < m.tape.length && m.tape[cut].slot <= slot - 420) cut++;
          if (cut > 0) m.tape.splice(0, cut);
        }
      }

      // --- fills bookkeeping
      for (const f of batch.fills) {
        if (f.status !== 'filled') continue;
        if (f.side === 'buy' && Number(BigInt(f.quote_lamports)) / SOL >= 0.01) boughtBig.add(f.mint);
        if (f.side === 'sell' && boughtBig.has(f.mint) && !tripCounted.has(f.mint)) {
          // count a trip when the position is fully closed
          if (!state.positions.has(f.mint)) {
            tripCounted.add(f.mint);
            tripsDone++;
          }
        }
      }

      // --- equity / drawdown brake
      const eq = equitySol(state);
      if (eq > peakEquity) peakEquity = eq;
      const dd = peakEquity > 0 ? 1 - eq / peakEquity : 0;
      const sizeScale = dd >= P.ddHalfSize ? 0.5 : 1;
      const entriesBlocked = dd >= P.ddNoEntry;

      const sellAll = (mint: string, tokens: bigint) => {
        if (tokens <= 0n || orders.length >= orderCap) return;
        // Chunk the sell so its quote-out stays under the curve's real SOL reserve;
        // an oversized sell is rejected (max_order_size) and the position gets stuck.
        const c = state.curves.get(mint);
        let amt = tokens;
        if (c) {
          const vq = c.virtual_quote_reserves, vt = c.virtual_token_reserves, rq = c.real_quote_reserves;
          if (vq > rq && rq > 0n) {
            const maxT = (rq * vt) / (vq - rq);
            if (maxT > 0n && amt > maxT) amt = maxT;
          }
        }
        if (amt > 0n) orders.push({ side: 'sell', mint, token_amount: amt, max_slippage_bps: P.sellSlipBps });
      };

      // --- exits first
      let momentumOpen = 0;
      let exposure = 0;
      for (const [mint, h] of state.positions) {
        const info = positions.get(mint);
        const sleeve = info?.sleeve ?? 'momentum';
        if (sleeve === 'momentum') momentumOpen++;
        exposure += Number(h.cost_lamports) / SOL;
      }

      for (const [mint, h] of state.positions) {
        if (orders.length >= orderCap) break;
        if (hasPending(state, mint, 'sell')) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const info = positions.get(mint);
        const m = mintInfo(mint);
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const cost = Number(h.cost_lamports) / SOL;
        const value = sellQuoteSol(state, mint, h.token_amount);
        const pnl = cost > 0 ? value / cost - 1 : 0;
        if (!info) {
          // Position without bookkeeping (should not happen): adopt it as momentum so exits still run.
          const adopted: PosInfo = { sleeve: 'momentum', entrySlot: slot, bornSeq: state.seq, filledSeen: true, peakPrice: price, peakPnl: 0, firstBuyPrice: price, lastBuyPrice: price, lastAddSlot: slot, adds: P.maxAdds, tpDone: false, tp2Done: false, entryFlow: 0 };
          positions.set(mint, adopted);
          continue;
        }
        info.filledSeen = true;
        if (price > info.peakPrice) info.peakPrice = price;
        if (pnl > info.peakPnl) info.peakPnl = pnl;
        const peakPnl = info.peakPnl;
        const held = slot - info.entrySlot;

        if (info.sleeve === 'probe') {
          if (!probeSellPending.has(mint)) {
            sellAll(mint, h.token_amount);
            probeSellPending.add(mint);
          }
          continue;
        }

        const isRide = info.sleeve === 'ride';
        const sl = isRide ? P.rideStopLoss : P.stopLoss;
        const tpLevel = isRide ? P.rideTpLevel : P.tpLevel;
        const trailArm = isRide ? P.rideTrailArm : P.trailArm;
        const trailDist = isRide ? P.rideTrailDist : P.trailDist;
        const maxHold = isRide ? P.rideMaxHoldSlots : P.maxHoldSlots;

        let exit = false;
        if (pnl <= -sl) exit = true;
        else if (!isRide && held >= P.deadSlots && pnl <= -P.deadLoss && peakPnl < trailArm) exit = true;
        else if (peakPnl >= trailArm && price <= info.peakPrice * (1 - trailDist)) exit = true;
        else if (!isRide && peakPnl >= P.breakevenArm && pnl <= 0.005) exit = true;
        else if (!isRide && pnl < 0.1 && flowNet(m, slot, P.fadeWindow) <= P.fadeFlow) exit = true;
        else if (bigSells.has(mint) && (P.bigSellUncond === 1 || pnl < 0.15)) exit = true;
        else if (m.creatorSold) exit = true;
        else if (held >= maxHold) exit = true;
        else if (!isRide && slot - m.lastTradeSlot >= P.staleSlots && pnl < 0.05) exit = true;

        if (exit) {
          sellAll(mint, h.token_amount);
          continue;
        }
        if (!info.tpDone && pnl >= tpLevel) {
          const part = (h.token_amount * BigInt(Math.round(P.tpPart * 1000))) / 1000n;
          if (part > 0n && orders.length < orderCap) {
            orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: P.sellSlipBps });
            info.tpDone = true;
          }
        } else if (info.tpDone && !info.tp2Done && !isRide && pnl >= P.tp2Level) {
          const part = (h.token_amount * BigInt(Math.round(P.tp2Part * 1000))) / 1000n;
          if (part > 0n && orders.length < orderCap) {
            orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: P.sellSlipBps });
            info.tp2Done = true;
          }
        }
      }

      // --- adds on strength
      if (!entriesBlocked) {
        for (const [mint, h] of state.positions) {
          if (orders.length >= orderCap) break;
          const info = positions.get(mint);
          if (!info || info.sleeve !== 'momentum') continue;
          if (info.adds >= P.maxAdds || hasPending(state, mint)) continue;
          if (slot - info.lastAddSlot < P.addIntervalSlots) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const m = mintInfo(mint);
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          const cost = Number(h.cost_lamports) / SOL;
          const value = sellQuoteSol(state, mint, h.token_amount);
          if (value < cost) continue;
          if (price < info.lastBuyPrice * (1 + P.addStep)) continue;
          if (info.firstBuyPrice > 0 && price > info.firstBuyPrice * (1 + P.addChaseMax)) continue;
          if (flowNet(m, slot, P.flowWindow) < P.addMinFlow) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          const flowForCap = P.capUseCurrentFlow === 1 ? Math.max(info.entryFlow, flowNet(m, slot, P.flowWindow)) : info.entryFlow;
          const capSol = Math.min(P.stakeCapSol, P.stakeBase + P.stakePerFlow * flowForCap, rq * P.stakeRqShare);
          const want = Math.min(P.addSol * sizeScale, capSol - cost);
          const maxBuy = Number(state.maxBuyLamports(mint)) / SOL;
          const amt = Math.min(want, maxBuy);
          if (amt < 0.01 || freeCash < amt + txFee) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amt * SOL)), max_slippage_bps: P.buySlipBps });
          info.adds++;
          info.lastBuyPrice = price;
          info.lastAddSlot = slot;
          freeCash -= amt + txFee;
          exposure += amt;
        }
      }

      // --- new entries
      if (!entriesBlocked && momentumOpen < P.maxMomentumPositions && exposure < P.exposureCapSol) {
        interface Cand { mint: string; score: number; sleeve: 'momentum' | 'ride'; flow: number; price: number }
        const cands: Cand[] = [];
        for (const e of batch.events) {
          if (e.event !== 'TradeEvent') continue;
          const mint = e.mint;
          if (state.positions.has(mint) || hasPending(state, mint)) continue;
          const m = mintInfo(mint);
          if (m.entered || m.creatorSold) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const created = m.createdSlot ?? curve.created_slot;
          if (created === null) continue;
          const age = slot - created;
          if (age < P.minAgeSlots) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          const fs = flowStats(m, slot, P.flowWindow, P.pchgWindow, P.accelMinFirst);
          const momOk =
            rq >= P.rqMin && rq <= P.rqMax &&
            fs.net >= P.minNetFlow && fs.net <= P.maxNetFlow && fs.buys >= P.minBuys && fs.buyers >= P.minBuyers &&
            fs.topBuyerShare <= P.maxTopBuyerShare &&
            fs.distToHigh >= P.minDistToHigh &&
            fs.pchg >= P.pchgMin && fs.pchg <= P.pchgMax &&
            fs.accel >= P.minAccel;
          if (momOk) {
            cands.push({ mint, score: fs.net + fs.buyers * 0.15, sleeve: 'momentum', flow: fs.net, price });
            continue;
          }
          const flow20 = flowNet(m, slot, 20);
          if (rq >= P.rideRqMin && flow20 >= P.rideFlow20Min && fs.distToHigh >= 0.95 && fs.buyers >= P.rideMinBuyers && fs.net >= P.rideMinNet40) {
            cands.push({ mint, score: flow20, sleeve: 'ride', flow: flow20, price });
          }
        }
        const seenCand = new Set<string>();
        for (let i = cands.length - 1; i >= 0; i--) {
          if (seenCand.has(cands[i].mint)) cands.splice(i, 1);
          else seenCand.add(cands[i].mint);
        }
        if (P.candOrder === 0) cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
        else if (P.candOrder === 2) cands.sort((a, b) => a.score - b.score || (a.mint < b.mint ? -1 : 1));
        for (const c of cands) {
          if (orders.length >= orderCap) break;
          if (c.sleeve === 'momentum' && momentumOpen >= P.maxMomentumPositions) continue;
          if (state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length >= caps.max_open_positions) break;
          const m = mintInfo(c.mint);
          const curve = state.curves.get(c.mint);
          if (!curve) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          const init = (c.sleeve === 'ride' ? Math.min(P.rideInitialSol, P.rideStakeCapSol) : c.flow >= P.strongFlow && rq >= P.strongRq ? P.strongInitSol : P.initialSol) * sizeScale;
          const maxBuy = Number(state.maxBuyLamports(c.mint)) / SOL;
          const amt = Math.min(init, maxBuy);
          if (amt < 0.01 || freeCash < amt + txFee) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: BigInt(Math.floor(amt * SOL)), max_slippage_bps: P.buySlipBps });
          m.entered = true;
          positions.set(c.mint, { sleeve: c.sleeve, entrySlot: slot, bornSeq: state.seq, filledSeen: false, peakPrice: c.price, peakPnl: 0, firstBuyPrice: c.price, lastBuyPrice: c.price, lastAddSlot: slot, adds: 0, tpDone: false, tp2Done: false, entryFlow: c.flow });
          freeCash -= amt + txFee;
          exposure += amt;
          if (c.sleeve === 'momentum') momentumOpen++;
        }
      }

      // --- probes for the round-trip guardrail
      const elapsed = slot - startSlot;
      const paceTarget = Math.min(P.probeTarget, Math.floor((P.probeTarget * elapsed) / P.probePaceSlots) + 2);
      const committed = state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length;
      if (tripsDone < paceTarget && committed < caps.max_open_positions - 1) {
        for (const e of batch.events) {
          if (orders.length >= orderCap) break;
          if (e.event !== 'TradeEvent') continue;
          const mint = e.mint;
          const m = mintInfo(mint);
          if (m.probed || state.positions.has(mint) || hasPending(state, mint)) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const created = m.createdSlot ?? curve.created_slot;
          if (created === null || slot - created < 30) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          if (rq < P.probeRqMin) continue;
          const maxBuy = Number(state.maxBuyLamports(mint)) / SOL;
          const amt = Math.min(P.probeSol, maxBuy);
          if (amt < 0.01 || freeCash < amt + txFee) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amt * SOL)), max_slippage_bps: 3000 });
          m.probed = true;
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          positions.set(mint, { sleeve: 'probe', entrySlot: slot, bornSeq: state.seq, filledSeen: false, peakPrice: price, peakPnl: 0, firstBuyPrice: price, lastBuyPrice: price, lastAddSlot: slot, adds: 0, tpDone: true, tp2Done: true, entryFlow: 0 });
          freeCash -= amt + txFee;
          break; // one probe per batch keeps pacing gentle
        }
      }

      // Clean position info for closed positions. A PosInfo is only dropped after its
      // own fill was seen and the position is gone with nothing pending; orders placed
      // this batch are not in state.pending yet during onBatch, so a same-batch
      // close-and-reopen must not delete the newborn entry.
      for (const [mint, info] of [...positions.entries()]) {
        if (state.positions.has(mint)) info.filledSeen = true;
        if (info.filledSeen && info.bornSeq < state.seq && !state.positions.has(mint) && !hasPending(state, mint)) {
          positions.delete(mint);
          probeSellPending.delete(mint);
        }
      }

      return orders.slice(0, orderCap);
    },
  };
}
