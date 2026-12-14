// Run rider for pump.fun bonding curves. Every decision uses only what the harness has streamed so far:
// TradeEvents, marks, fills and the account. No mint lists, no clock, no randomness.
import type { BotState, Batch, OrderInput } from './vendor/makefun-bot.ts';

export interface Params {
  armLo: number; // start building a position once real SOL reserve reaches this
  armHi: number; // never start above this
  addMax: number; // stop adding above this
  winSlots: number; // lookback for flow / velocity / fresh buyers
  minBuyers: number; // distinct buyers so far
  minFlow: number; // buy share of SOL volume in the lookback
  minVel: number; // reserve gained over the lookback (SOL)
  maxTop1: number; // largest single wallet net buy / reserve
  bundleRq: number; // reserve reached within 2 slots of creation that marks a bundled launch
  sizeFrac: number; // target position as a share of equity
  sizeCap: number; // SOL
  t1: number; // reserve to take the first slice
  t1Frac: number; // share of tokens sold at t1
  t2: number; // reserve to sell the rest
  stopFrac: number; // exit when reserve falls this share below the entry reserve
  trailFrac: number; // exit when reserve falls this share below its peak since entry (after t1)
  preTrail: number; // the same before t1
  dumpSol: number; // exit when reserve fell this much since the previous batch
  staleSlots: number; // exit a position that has not reached t1 after this long
  scoutTarget: number; // guardrail round trips to complete
  reenter: boolean; // allow a fresh entry on a curve we already rode, when it qualifies again
  stallSlots: number; // exit a position (before t1) whose reserve has made no new high for this long
  t2Frac: number; // share of the remaining tokens sold at t2; the rest rides the trailing stop or completion
}

export const DEFAULT_PARAMS: Params = {
  armLo: 30, armHi: 40, addMax: 46, winSlots: 90, minBuyers: 20, minFlow: 0.55, minVel: 15, maxTop1: 0.25, bundleRq: 20,
  sizeFrac: 0.8, sizeCap: 10, t1: 70, t1Frac: 0.5, t2: 78, stopFrac: 0.15, trailFrac: 0.3, preTrail: 1, dumpSol: 12,
  staleSlots: 300, scoutTarget: 26, reenter: true, stallSlots: 180, t2Frac: 0.5,
};

const LAMPORTS = 1e9;
const SCOUT_SOL = 0.012;
const SCOUT_HOLD = 20;
const RING_SLOTS = 400;

interface Tick { slot: number; buy: boolean; sol: number; rq: number }
interface Feat { created: number | null; early: number; rq: number; buyers: Set<string>; net: Map<string, number>; ring: Tick[] }
interface Pos {
  kind: 'run' | 'scout'; target: number; sent: number; entryRq: number; peak: number; start: number;
  bought: number; inFlight: number; t1Done: boolean; exit: boolean; lastRq: number;
  peakSlot: number | null; // slot of the latest reserve high, set on the first look after entry
  t2Done: boolean;
}
const lam = (sol: number) => BigInt(Math.max(0, Math.floor(sol * LAMPORTS)));
const sol = (l: bigint) => Number(l) / LAMPORTS;

function observe(feats: Map<string, Feat>, batch: Batch): void {
  for (const e of batch.events as any[]) {
    if (e.event === 'CreateEvent') {
      feats.set(e.mint, { created: e.slot, early: 0, rq: 0, buyers: new Set(), net: new Map(), ring: [] });
      continue;
    }
    if (e.event !== 'TradeEvent') continue;
    let f = feats.get(e.mint);
    if (f === undefined) {
      f = { created: null, early: 0, rq: 0, buyers: new Set(), net: new Map(), ring: [] };
      feats.set(e.mint, f);
    }
    const amt = Number(e.sol_amount ?? e.quote_amount) / LAMPORTS;
    f.rq = Number(e.real_quote_reserves ?? e.real_sol_reserves) / LAMPORTS;
    if (f.created !== null && e.slot - f.created <= 2 && f.rq > f.early) f.early = f.rq;
    if (e.is_buy) f.buyers.add(e.user);
    f.net.set(e.user, (f.net.get(e.user) ?? 0) + (e.is_buy ? amt : -amt));
    f.ring.push({ slot: e.slot, buy: e.is_buy, sol: amt, rq: f.rq });
    if (f.ring.length > 64 && f.ring[1]!.slot < e.slot - RING_SLOTS) {
      const cut = f.ring.findIndex((t) => t.slot >= e.slot - RING_SLOTS);
      f.ring = f.ring.slice(Math.max(0, cut - 1)); // keep one older tick as the reserve baseline
    }
  }
}

/** Does this curve look like an organic run worth riding right now? */
function qualifies(f: Feat, rq: number, slot: number, p: Params): boolean {
  if (f.created === null || rq < p.armLo || rq > p.armHi) return false;
  if (f.early >= p.bundleRq) return false;
  if (f.buyers.size < p.minBuyers) return false;
  let bs = 0, ss = 0;
  for (const t of f.ring) if (t.slot > slot - p.winSlots) t.buy ? (bs += t.sol) : (ss += t.sol);
  if (bs / (bs + ss + 1e-9) < p.minFlow) return false;
  let base = 0; // reserve winSlots ago (0 when the curve is younger than that)
  for (const t of f.ring) { if (t.slot > slot - p.winSlots) break; base = t.rq; }
  if (rq - base < p.minVel) return false;
  let top = 0;
  for (const v of f.net.values()) if (v > top) top = v;
  return top / rq <= p.maxTop1;
}
export function createStrategy(params: Partial<Params> = {}) {
  const p: Params = { ...DEFAULT_PARAMS, ...params };
  const feats = new Map<string, Feat>();
  const book = new Map<string, Pos>();
  const sent = new Map<string, { mint: string; side: 'buy' | 'sell'; sol: number }>();
  const used = new Set<string>(); // mints we will not enter again
  let roundTrips = 0;
  let idn = 0;
  const id = () => `k${++idn}`;

  /** Fold fills into the book; drop entries that hold nothing and wait on nothing. */
  function settle(state: BotState, batch: Batch): void {
    for (const f of batch.fills) {
      const s = sent.get(f.client_id);
      if (s === undefined) continue;
      sent.delete(f.client_id);
      const ps = book.get(s.mint);
      if (ps === undefined) continue;
      ps.inFlight--;
      if (s.side === 'buy') {
        if (f.status === 'filled') ps.bought += sol(BigInt(f.quote_lamports));
        else ps.sent -= s.sol;
      }
    }
    for (const [mint, ps] of book) {
      if (ps.inFlight > 0 || state.positions.has(mint)) continue;
      if (ps.bought >= 0.01) roundTrips++;
      if (ps.bought > 0 && (ps.kind === 'scout' || !p.reenter)) used.add(mint);
      book.delete(mint);
    }
  }
  function place(out: OrderInput[], mint: string, side: 'buy' | 'sell', amount: bigint, slip: number, solAmt: number): void {
    const client_id = id();
    out.push(side === 'buy'
      ? { side, mint, quote_lamports: amount, max_slippage_bps: slip, client_id }
      : { side, mint, token_amount: amount, max_slippage_bps: slip, client_id });
    sent.set(client_id, { mint, side, sol: solAmt });
    book.get(mint)!.inFlight++;
  }

  /** Reserves including our own paper impact: this batch's mark when there is one, else the shim's curve. */
  let marks = new Map<string, { vq: bigint; vt: bigint; rq: bigint }>();
  function view(state: BotState, mint: string) {
    const c = state.curves.get(mint);
    if (c === undefined || c.complete) return undefined;
    return marks.get(mint) ?? { vq: c.virtual_quote_reserves, vt: c.virtual_token_reserves, rq: c.real_quote_reserves };
  }

  /** Mark-to-close value of a holding, ignoring fees: enough for sizing. */
  function value(state: BotState, mint: string): number {
    const c = view(state, mint), h = state.positions.get(mint);
    if (c === undefined || h === undefined) return 0;
    const q = (h.token_amount * c.vq) / (c.vt + h.token_amount);
    return sol(q < c.rq ? q : c.rq);
  }

  function exits(state: BotState, out: OrderInput[], slot: number): void {
    for (const [mint, ps] of book) {
      const h = state.positions.get(mint), c = view(state, mint);
      if (h === undefined || c === undefined || out.length >= 15) continue;
      const rq = feats.get(mint)?.rq ?? sol(c.rq); // market reserve, without our own paper impact
      const drop = ps.lastRq - rq;
      ps.lastRq = rq;
      if (rq > ps.peak || ps.peakSlot === null) {
        if (rq > ps.peak) ps.peak = rq;
        ps.peakSlot = slot;
      }
      if (ps.inFlight > 0 && ps.exit) continue;
      if (ps.kind === 'scout') {
        if (slot - ps.start >= SCOUT_HOLD) ps.exit = true;
      } else {
        if (rq >= p.t2 && !ps.t2Done && p.t2Frac < 1 && ps.inFlight === 0) {
          ps.t2Done = true;
          ps.t1Done = true;
          const t = (h.token_amount * BigInt(Math.round(p.t2Frac * 1000))) / 1000n;
          if (t > 0n) place(out, mint, 'sell', t, 10_000, 0);
          continue;
        }
        if (rq >= p.t2 && p.t2Frac >= 1) ps.exit = true;
        else if (rq <= ps.entryRq * (1 - p.stopFrac)) ps.exit = true;
        else if (ps.t1Done && rq <= ps.peak * (1 - p.trailFrac)) ps.exit = true;
        else if (!ps.t1Done && rq <= ps.peak * (1 - p.preTrail)) ps.exit = true;
        else if (drop >= p.dumpSol) ps.exit = true;
        else if (!ps.t1Done && slot - ps.start >= p.staleSlots) ps.exit = true;
        else if (!ps.t1Done && slot - ps.peakSlot! >= p.stallSlots) ps.exit = true;
        else if (!ps.t1Done && rq >= p.t1 && ps.inFlight === 0) {
          ps.t1Done = true;
          const t = (h.token_amount * BigInt(Math.round(p.t1Frac * 1000))) / 1000n;
          if (t > 0n) place(out, mint, 'sell', t, 10_000, 0);
          continue;
        }
      }
      if (ps.exit && ps.inFlight === 0) place(out, mint, 'sell', h.token_amount, 10_000, 0);
    }
  }
  function entries(state: BotState, batch: Batch, out: OrderInput[], slot: number): void {
    const tx = sol(state.txFeeLamports());
    let free = sol(state.freeCashLamports()) - 4 * tx;
    let equity = sol(state.cash);
    for (const mint of state.positions.keys()) equity += value(state, mint);
    // Keep adding to positions still being built.
    for (const [mint, ps] of book) {
      const c = view(state, mint);
      if (ps.kind !== 'run' || ps.exit || ps.t1Done || c === undefined || out.length >= 15) continue;
      const rq = feats.get(mint)?.rq ?? sol(c.rq);
      const want = Math.min(ps.target - ps.sent, sol(state.maxBuyLamports(mint)), free);
      if (rq > p.addMax || rq < ps.entryRq * (1 - p.stopFrac / 2) || want < 0.05) continue;
      ps.sent += want; free -= want + tx;
      place(out, mint, 'buy', lam(want), 1500, want);
    }
    let committed = state.committedPositionCount();
    let scouts = 0;
    for (const ps of book.values()) if (ps.kind === 'scout') scouts++;
    const seen = new Set<string>();
    for (const e of batch.events as any[]) {
      if (e.event !== 'TradeEvent' || seen.has(e.mint) || book.has(e.mint) || used.has(e.mint)) continue;
      seen.add(e.mint);
      const c = state.curves.get(e.mint), f = feats.get(e.mint);
      if (c === undefined || c.complete || f === undefined || out.length >= 15 || committed >= 5) continue;
      const rq = sol(c.real_quote_reserves);
      const cap = sol(state.maxBuyLamports(e.mint));
      if (qualifies(f, rq, slot, p) && free >= 1) {
        const target = Math.min(p.sizeFrac * equity, p.sizeCap);
        const first = Math.min(cap, target, free);
        book.set(e.mint, { kind: 'run', target, sent: first, entryRq: rq, peak: rq, start: slot, bought: 0, inFlight: 0, t1Done: false, exit: false, lastRq: rq, peakSlot: null, t2Done: false });
        free -= first + tx; committed++;
        place(out, e.mint, 'buy', lam(first), 1500, first);
      } else if (roundTrips + scouts < p.scoutTarget && scouts < 2 && committed <= 2 && free >= 1 &&
        f.created !== null && rq >= 2 && rq <= 20 && f.buyers.size >= 5 && cap >= SCOUT_SOL) {
        book.set(e.mint, { kind: 'scout', target: SCOUT_SOL, sent: SCOUT_SOL, entryRq: rq, peak: rq, start: slot, bought: 0, inFlight: 0, t1Done: false, exit: false, lastRq: rq, peakSlot: null, t2Done: false });
        free -= SCOUT_SOL + tx; committed++; scouts++;
        place(out, e.mint, 'buy', lam(SCOUT_SOL), 3000, SCOUT_SOL);
      }
    }
  }

  return {
    params: p,
    roundTrips: () => roundTrips,
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      observe(feats, batch);
      marks = new Map(batch.marks.map((m) => [m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves), rq: BigInt(m.real_quote_reserves) }]));
      settle(state, batch);
      const out: OrderInput[] = [];
      exits(state, out, batch.slot);
      entries(state, batch, out, batch.slot);
      return out;
    },
  };
}
