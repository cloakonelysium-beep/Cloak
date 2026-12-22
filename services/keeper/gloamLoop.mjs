// The keeper's loop for Cloak v2 on Gloam: the follow-ups that need no user secret.
//   - admit every settled Cloak launch to the launch vault (CloakLaunchVault.admitLaunch, anyone may call it), so its
//     token can be deposited the moment its launch settles;
//   - collect the launch vault's HYPE fees for the relay's budget (the relay does it on demand too);
//   - register every settled launch's v4 market with CloakGloamBatcherV4 (register, anyone may call it), so its batch
//     rounds can open;
//   - settle each batch round (CloakGloamBatcher and CloakGloamBatcherV4) once it ends, or cancel it once it is past
//     its refund time;
//   - keep each batch market's reference price current (CloakGloamBatcherV4.checkpoint, anyone may call it), so a round
//     on a quiet token isn't refunded for a price move that happened long before it;
//   - confirm every wallet still eligible in an allocation gate (CloakFundsGate.confirm) once the gate closes, so its
//     owner is free to spend and the creator has a fixed list.
//
// What it can't do: anything that spends or signs for a user. A swap's leftover, a bid's or a batch order's payout all
// need the account's seed, so the app does them on open (finishPending in the SDK).
//
// Every call is simulated first and only sent if it would succeed, so a round that can't settle yet (price moved,
// too much impact) costs nothing and is tried again next time.
import { parseAbi, parseAbiItem } from "viem";
import { logsSplitting, readToHead } from "@cloakely/sdk";

const LV_ABI = parseAbi([
  "function admitLaunch(uint256 launchIndex) returns (address)",
  "function isLaunchToken(address) view returns (bool)",
  "function factory() view returns (address)",
]);
// CloakLaunchVault2 (router V5): admits launches of the factories it was given, named in the call
const LV2_ABI = parseAbi(["function admitLaunch(address factory, uint256 launchIndex) returns (address)", "function isLaunchToken(address) view returns (bool)"]);
const FACTORY_ABI = parseAbi([
  "function launchesCount() view returns (uint256)",
  "function launches(uint256) view returns (address auction, address token, address creator, address launchpad, uint256 creatorAlloc, address vesting)",
]);
const AUCTION_ABI = parseAbi(["function settled() view returns (bool)", "function failed() view returns (bool)", "function pair() view returns (address)"]);
const BATCHER_V4_ABI = parseAbi(["function register(uint256 launchIndex) returns (address)", "function marketOf(address) view returns (address)", "function launchFactory() view returns (address)"]);
const ZERO = "0x0000000000000000000000000000000000000000";
const BATCHER_ABI = parseAbi([
  "function settle(address token, uint64 round)",
  "function cancel(address token, uint64 round)",
  "function roundSecs() view returns (uint256)",
  "function refundAfter() view returns (uint256)",
  "function batches(address, uint64) view returns (uint128 buyHype, uint128 sellTokens, uint128 tokensForBuyers, uint128 hypeForSellers, uint256 spotStart, uint64 settledAt, bool settled, bool cancelled, uint256 cumStart, uint64 tStart)",
  "function settleOpens(address token, uint64 round) view returns (uint256)",
]);
const REFERENCE_ABI = parseAbi(["function referencePrice(address token) view returns (uint256)", "function cpNew(address) view returns (uint256 cum, uint64 t)", "function checkpoint(address token)"]);
const MARKET_ABI = parseAbi(["function reserves() view returns (uint256 rHype, uint256 rToken, uint32 last)"]);
// A round is refunded when its price is over 2% off the reference, which averages from the last checkpoint: past half of
// that, take a new one. A pass a minute, and never over CHECKPOINTS_PER_HOUR in all, so prices pushed around on many
// tokens can't spend the wallet
const REFERENCE_OFF_BPS = 100n;
const REFERENCE_EVERY_MS = 60_000;
const CHECKPOINTS_PER_HOUR = 60;
const GATE_ABI = parseAbi([
  "function gatesCount() view returns (uint256)",
  "function gates(uint256) view returns (address creator, address asset, uint128 threshold, uint64 closesAt, uint32 entered, uint32 confirmed)",
  "function wallets(uint256 gateId, uint256 start, uint256 count) view returns (address[])",
  "function isEligible(uint256 gateId, address wallet) view returns (bool)",
  "function isConfirmed(uint256 gateId, address wallet) view returns (bool)",
  "function confirm(uint256 gateId, address wallet)",
]);
const ORDER_PLACED = parseAbiItem("event OrderPlaced(bytes32 indexed id, address indexed token, uint64 indexed round, bool buy, uint256 size, uint256 net)");

/**
 * @param send (call) => Promise<hash>: sends one contract call ({address, abi, functionName, args}) from the keeper's
 *        wallet, one at a time
 * @param launchVault CloakLaunchVault, or omit it
 * @param launchFactory a factory other than the vault's own (for tests); default: the vault's factory()
 * @param batcher CloakGloamBatcher, or omit it; batcherBlock: where to read its orders from
 * @param batcherV4 CloakGloamBatcherV4, or omit it; batcherV4Block: where to read its orders from
 * @param relay the Gloam relay, for collectLaunchFees(); or omit it
 */
export function createGloamLoop({ publicClient, account, send, launchVault, launchFactory, launchVault2, launchVault2Factories = [], batcher, batcherBlock = 0n, batcherV4, batcherV4Block = 0n, fundsGate, relay, log = () => {} }) {
  let nextLaunch = 0n;
  const nextLaunch2 = new Map(); // factory -> first launch not yet admitted to launch vault 2
  const gatesDone = new Set(); // gates whose entries are all confirmed or dropped
  let nextRegister = 0n;
  const markets = new Map(); // token -> its v4 batch market, filled by registerMarkets
  let referencesAt = -Infinity;
  let checkpoints = []; // when the last hour's were sent
  // per batcher: where to read new orders from
  const batchers = [batcher && { address: batcher, from: batcherBlock }, batcherV4 && { address: batcherV4, from: batcherV4Block }].filter(Boolean);
  const open = new Map(); // `${batcher}:${token}:${round}` -> { batcher, token, round }

  const ok = async (call) => {
    try {
      await publicClient.simulateContract({ ...call, account });
      return true;
    } catch {
      return false;
    }
  };

  async function admitLaunches() {
    if (!launchVault) return [];
    const factory = launchFactory ?? (await publicClient.readContract({ address: launchVault, abi: LV_ABI, functionName: "factory" }));
    const count = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "launchesCount" });
    const admitted = [];
    let firstOpen = null;
    for (let i = nextLaunch; i < count; i++) {
      const [auction, token] = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "launches", args: [i] });
      if (await publicClient.readContract({ address: launchVault, abi: LV_ABI, functionName: "isLaunchToken", args: [token] })) continue;
      if (!(await publicClient.readContract({ address: auction, abi: AUCTION_ABI, functionName: "settled" }))) {
        if (firstOpen === null) firstOpen = i; // come back to it
        continue;
      }
      // a failed launch settled too, but it opened no pool: its token has nothing to trade against, so it isn't admitted
      if (await publicClient.readContract({ address: auction, abi: AUCTION_ABI, functionName: "failed" }).catch(() => false)) continue;
      const call = { address: launchVault, abi: LV_ABI, functionName: "admitLaunch", args: [i] };
      if (!(await ok(call))) continue; // the owner already gave it limits (AlreadyLimited): nothing to do
      const hash = await send(call);
      admitted.push({ index: i, token, hash });
      log(`[gloam loop] admitted launch ${i} (${token}) to the launch vault`);
    }
    nextLaunch = firstOpen ?? count;
    return admitted;
  }

  /**
   * Launch vault 2 (router V5): every settled launch of the factories it serves here (the premium launch factory), so
   * its token can be held and traded privately and its private bids can bring their tokens back. Anyone may call it.
   */
  async function admitLaunches2() {
    if (!launchVault2) return [];
    const admitted = [];
    for (const factory of launchVault2Factories) {
      const k = factory.toLowerCase();
      const count = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "launchesCount" });
      let firstOpen = null;
      for (let i = nextLaunch2.get(k) ?? 0n; i < count; i++) {
        const [auction, token] = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "launches", args: [i] });
        if (await publicClient.readContract({ address: launchVault2, abi: LV2_ABI, functionName: "isLaunchToken", args: [token] })) continue;
        if (!(await publicClient.readContract({ address: auction, abi: AUCTION_ABI, functionName: "settled" }))) {
          if (firstOpen === null) firstOpen = i;
          continue;
        }
        if (await publicClient.readContract({ address: auction, abi: AUCTION_ABI, functionName: "failed" }).catch(() => false)) continue; // no pool
        const call = { address: launchVault2, abi: LV2_ABI, functionName: "admitLaunch", args: [factory, i] };
        if (!(await ok(call))) continue; // a failed launch, admissions paused, or blocked: nothing to do
        const hash = await send(call);
        admitted.push({ index: i, token, hash, vault: launchVault2 });
        log(`[gloam loop] admitted launch ${i} of ${factory} (${token}) to launch vault 2`);
      }
      nextLaunch2.set(k, firstOpen ?? count);
    }
    return admitted;
  }

  async function registerMarkets() {
    if (!batcherV4) return [];
    const factory = launchFactory ?? (await publicClient.readContract({ address: batcherV4, abi: BATCHER_V4_ABI, functionName: "launchFactory" }));
    const count = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "launchesCount" });
    const registered = [];
    let firstOpen = null;
    for (let i = nextRegister; i < count; i++) {
      const [auction, token] = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "launches", args: [i] });
      const known = await publicClient.readContract({ address: batcherV4, abi: BATCHER_V4_ABI, functionName: "marketOf", args: [token] });
      if (known !== ZERO) {
        markets.set(token, known);
        continue;
      }
      if (!(await publicClient.readContract({ address: auction, abi: AUCTION_ABI, functionName: "settled" }))) {
        if (firstOpen === null) firstOpen = i;
        continue;
      }
      const market = await publicClient.readContract({ address: auction, abi: AUCTION_ABI, functionName: "pair" }).catch(() => ZERO);
      if (market === ZERO) continue; // a launch with no market (failed, or from before markets)
      const call = { address: batcherV4, abi: BATCHER_V4_ABI, functionName: "register", args: [i] };
      if (!(await ok(call))) continue;
      registered.push({ index: i, token, market, hash: await send(call) });
      markets.set(token, market);
      log(`[gloam loop] registered launch ${i} (${token}) for v4 batch rounds`);
    }
    nextRegister = firstOpen ?? count;
    return registered;
  }

  /**
   * A checkpoint for every batch market whose price has moved away from its reference. The reference averages from the
   * newest checkpoint at least a round old, and only an order takes one: on a token with no batch orders for a while it
   * still holds the old price, and the next round was refunded (live testnet, Dec 22).
   */
  async function refreshReferences(nowMs = Date.now()) {
    if (!batcherV4 || nowMs - referencesAt < REFERENCE_EVERY_MS) return [];
    referencesAt = nowMs;
    const { timestamp } = await publicClient.getBlock();
    const roundSecs = await publicClient.readContract({ address: batcherV4, abi: BATCHER_ABI, functionName: "roundSecs" });
    const sent = [];
    for (const [token, market] of markets) {
      checkpoints = checkpoints.filter((t) => nowMs - t < 3_600_000);
      if (checkpoints.length >= CHECKPOINTS_PER_HOUR) break;
      const read = (functionName) => publicClient.readContract({ address: batcherV4, abi: REFERENCE_ABI, functionName, args: [token] });
      const [ref, [, last], [rHype, rToken]] = await Promise.all([read("referencePrice"), read("cpNew"), publicClient.readContract({ address: market, abi: MARKET_ABI, functionName: "reserves" })]);
      if (last !== 0n && timestamp < last + roundSecs) continue; // at most one a round: this one is still filling in
      if (ref === 0n || rHype === 0n) continue; // too new to have a reference, or an empty pool
      const spot = (rToken * 10n ** 18n) / rHype;
      if (((spot > ref ? spot - ref : ref - spot) * 10_000n) / ref <= REFERENCE_OFF_BPS) continue;
      const call = { address: batcherV4, abi: REFERENCE_ABI, functionName: "checkpoint", args: [token] };
      if (!(await ok(call))) continue;
      checkpoints.push(nowMs);
      sent.push({ token, hash: await send(call) });
      log(`[gloam loop] refreshed the batch reference price of ${token}`);
    }
    return sent;
  }

  async function settleRounds() {
    if (!batchers.length) return [];
    // up to a fresh head (a cached one would skip new orders for a tick), a few blocks back if a lagging node of the RPC
    // refuses the range (readToHead); the cursor moves only past what was read
    for (const b of batchers) {
      const { to, value: logs } = await readToHead(publicClient, async (to) => (b.from > to ? [] : logsSplitting((x, y) => publicClient.getLogs({ address: b.address, event: ORDER_PLACED, fromBlock: x, toBlock: y }), b.from, to)));
      for (const l of logs) open.set(`${b.address.toLowerCase()}:${l.args.token.toLowerCase()}:${l.args.round}`, { batcher: b.address, token: l.args.token, round: l.args.round });
      if (to + 1n > b.from) b.from = to + 1n;
    }
    if (!open.size) return [];
    const now = (await publicClient.getBlock()).timestamp;
    const timing = new Map();
    const timingOf = async (addr) => {
      if (!timing.has(addr)) {
        const [roundSecs, refundAfter] = await Promise.all([
          publicClient.readContract({ address: addr, abi: BATCHER_ABI, functionName: "roundSecs" }),
          publicClient.readContract({ address: addr, abi: BATCHER_ABI, functionName: "refundAfter" }),
        ]);
        timing.set(addr, { roundSecs, refundAfter });
      }
      return timing.get(addr);
    };
    const done = [];
    for (const [k, { batcher: addr, token, round }] of open) {
      const b = await publicClient.readContract({ address: addr, abi: BATCHER_ABI, functionName: "batches", args: [token, round] });
      if (b[6] || b[7]) {
        open.delete(k);
        continue;
      }
      const { refundAfter } = await timingOf(addr);
      // a round settles once it has ended and its average covers a whole round, within refundAfter of that
      const ends = await publicClient.readContract({ address: addr, abi: BATCHER_ABI, functionName: "settleOpens", args: [token, round] });
      if (now < ends) continue;
      const settle = { address: addr, abi: BATCHER_ABI, functionName: "settle", args: [token, round] };
      if (await ok(settle)) {
        const hash = await send(settle);
        // forgotten only once the chain says so: a settle that reverted (the pool moved in the same block) is tried
        // again next tick, then cancelled in time (review O-07)
        const after = await publicClient.readContract({ address: addr, abi: BATCHER_ABI, functionName: "batches", args: [token, round] });
        if (after[6]) {
          done.push({ batcher: addr, token, round, action: "settled", hash });
          open.delete(k);
          log(`[gloam loop] settled batch round ${round} of ${token}`);
        } else log(`[gloam loop] settle of round ${round} of ${token} didn't take (${hash}), trying again next tick`);
        continue;
      }
      if (now >= ends + refundAfter) {
        const cancel = { address: addr, abi: BATCHER_ABI, functionName: "cancel", args: [token, round] };
        if (await ok(cancel)) {
          const hash = await send(cancel);
          const after = await publicClient.readContract({ address: addr, abi: BATCHER_ABI, functionName: "batches", args: [token, round] });
          if (!after[7]) continue; // didn't take: next tick
          done.push({ batcher: addr, token, round, action: "cancelled", hash });
          open.delete(k);
          log(`[gloam loop] cancelled batch round ${round} of ${token}: it couldn't settle in time, every order is owed its input back`);
        }
      }
    }
    return done;
  }

  async function confirmGates() {
    if (!fundsGate) return [];
    const now = (await publicClient.getBlock()).timestamp;
    const count = await publicClient.readContract({ address: fundsGate, abi: GATE_ABI, functionName: "gatesCount" });
    const out = [];
    for (let id = 0n; id < count; id++) {
      if (gatesDone.has(id)) continue;
      const g = await publicClient.readContract({ address: fundsGate, abi: GATE_ABI, functionName: "gates", args: [id] });
      if (now <= g[3]) continue; // still open
      let open = false;
      for (let start = 0n; ; start += 200n) {
        const ws = await publicClient.readContract({ address: fundsGate, abi: GATE_ABI, functionName: "wallets", args: [id, start, 200n] });
        for (const w of ws) {
          if (await publicClient.readContract({ address: fundsGate, abi: GATE_ABI, functionName: "isConfirmed", args: [id, w] })) continue;
          if (!(await publicClient.readContract({ address: fundsGate, abi: GATE_ABI, functionName: "isEligible", args: [id, w] }))) continue; // dropped out
          const call = { address: fundsGate, abi: GATE_ABI, functionName: "confirm", args: [id, w] };
          if (!(await ok(call))) {
            open = true;
            continue;
          }
          out.push({ gateId: id, wallet: w, hash: await send(call) });
          log(`[gloam loop] confirmed ${w} in gate ${id}`);
        }
        if (ws.length < 200) break;
      }
      if (!open) gatesDone.add(id);
    }
    return out;
  }

  async function tick() {
    const out = { admitted: [], registered: [], rounds: [], references: [], confirmed: [], feesCollected: 0n, errors: [] };
    const step = async (name, fn) => {
      try {
        return await fn();
      } catch (e) {
        out.errors.push(`${name}: ${e.shortMessage ?? e.message}`);
        log(`[gloam loop] ${name} failed: ${e.shortMessage ?? e.message}`);
      }
    };
    out.admitted = [...((await step("admit launches", admitLaunches)) ?? []), ...((await step("admit launches to launch vault 2", admitLaunches2)) ?? [])];
    out.registered = (await step("register v4 markets", registerMarkets)) ?? [];
    out.rounds = (await step("settle rounds", settleRounds)) ?? [];
    out.references = (await step("refresh batch references", () => refreshReferences())) ?? [];
    out.confirmed = (await step("confirm gates", confirmGates)) ?? [];
    if (relay?.collectLaunchFees) out.feesCollected = (await step("collect fees", () => relay.collectLaunchFees())) ?? 0n;
    return out;
  }

  return { tick, admitLaunches, admitLaunches2, registerMarkets, settleRounds, refreshReferences, confirmGates, pendingRounds: () => [...open.values()] };
}
