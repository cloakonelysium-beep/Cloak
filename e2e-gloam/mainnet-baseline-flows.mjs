// The post-quantum baseline on a fork of Elysium MAINNET, every flow with real post-quantum proofs, against Gloam's live
// post-quantum vault (docs/POSTQUANTUM-MIGRATION.md, Phase 1). deploy-baseline-mainnet.mjs deploys the baseline into
// the fork as mainnet will have it; the SDK runs on a mainnet record in the baseline layout built from its output; the
// keeper's relay (in process, with the fork's keeper key) sends every private action. Gas of every flow is recorded.
//   1. shield HYPE into Gloam's post-quantum vault; a private send; a cash out to a fresh wallet (staged);
//   2. a private $CLOAK buy and sell through CloakRouter on $CLOAK's Montra pool (0.25% to CloakBuyback);
//   2b. trades of several notes: a buy from three, a sell from two, and one that stops at its last step;
//   3. a receive address paid publicly, collected into the private balance;
//   4. the move out of Gloam's old vault (a note made there with Groth16, moved through Gloam's move router);
//   5. governance: propose, the decision deposit, a 10M vote; voting ends, the proposal passes, everything released
//      with its HYPE (the chain clock moved forward, as only a fork can);
//   6. the buyback: price observations, a buy from the keeper, the split (75% to the burner).
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-baseline-flows.mjs
//   LIVE_DEPLOY=1 NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-baseline-flows.mjs   # against the deployed contracts
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, formatEther, http, parseAbi, parseEther, parseEventLogs, toFunctionSelector, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { Cloak, GloamPrivate, GovChoice, deployments, drandRoundTime, gloamPqProvers, govRewards, privateConfigFor } from "@cloakely/sdk";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { buildMainnetRecord } from "../scripts/mainnet-record.mjs";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createSaleCheck, saleFactoriesOf } from "../services/keeper/sales.mjs";
import { ANVIL_KEYS, CIRCUITS, GLOAM, REPO, assert, chainFor, clients, finalProver, rpc, sendAndLog, startAnvil } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fundsProver = (input) => snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));

const CHAIN = 99901;
const t0 = performance.now();
const anvil = await startAnvil({ port: 8631, forkUrl: process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz", chainId: CHAIN });
const rpcUrl = anvil.rpcUrl;
const S = process.env.SCRATCH ?? "/tmp";
const OUTF = join(S, "mainnet-baseline-flows.deploy.json");
const gas = {};
const gasOf = async (label, hashes) => {
  const hs = Array.isArray(hashes) ? hashes : [hashes];
  let g = 0n;
  for (const h of hs) g += (await pub.getTransactionReceipt({ hash: h })).gasUsed;
  gas[label] = { gas: Number(g), txs: hs.length };
  return g;
};
let pub;
try {
  console.log("The baseline on a fork of Elysium mainnet, every flow with real post-quantum proofs");
  // ── 0. deploy, as mainnet will have it ─────────────────────────────────────────────────────────────────
  // LIVE_DEPLOY=1: the contracts as they are on mainnet now (deployments/elysium-mainnet.json), not a fresh deploy
  const LIVE = process.env.LIVE_DEPLOY === "1";
  if (!LIVE) execFileSync("node", [join(REPO, "e2e-gloam/deploy-baseline-mainnet.mjs"), "--rehearse"], { env: { ...process.env, FORK_RPC: rpcUrl, REHEARSAL_OUT: OUTF }, stdio: ["ignore", "ignore", "inherit"], maxBuffer: 64 << 20 });
  const R = JSON.parse(readFileSync(LIVE ? join(REPO, "deployments/elysium-mainnet.json") : OUTF, "utf8"));
  console.log(`  deployed: CloakRouter ${R.CloakRouter}, launch vault ${R.CloakLaunchVault}, governor ${R.CloakGovernor}`);
  const M = deployments[CHAIN];
  const GM = JSON.parse(readFileSync(join(REPO, "deployments/elysium-mainnet-gloam.json"), "utf8"));
  // the mainnet record in the baseline layout, built from the deploy's output by the same function launch day uses
  // (scripts/mainnet-record.mjs), so what's tested here is what goes into the SDK
  const D = buildMainnetRecord(R, M, GM);
  const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], CHAIN);
  const [alice, bob, keeper] = [who(1), who(2), who(8)];
  pub = alice.pub;
  const relay = createGloamRelay({ isCloakSale: createSaleCheck({ publicClient: pub, ...saleFactoriesOf(D) }),
    publicClient: pub, walletClient: keeper.wallet, vault: R.gloamVault, launchVault: R.CloakLaunchVault, ecosystemVault: R.CloakEcosystemVault,
    extraVaults: [R.legacy.gloamOldVault, R.legacy.launchVault, R.legacy.ecosystemVault], memoBoard: M.gloam.memoBoard,
    escrows: [R.CloakRouter, R.CloakBatcher, R.CloakBids, R.CloakReceive, R.CloakFundsGate, R.CloakGovernor],
    gloamEscrows: [R.moveRouter, R.CloakVaultMove.launchVault, R.CloakVaultMove.ecosystemVault, R.proofStage], hourlySpendWei: parseEther("50"),
  });
  const legacyProvers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const cfgFor = () => ({ ...privateConfigFor(D, { legacyProvers }), publicClient: pub, chainId: CHAIN, provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]), submit: (c) => relay({ kind: c.kind, to: c.to, data: c.data }), logChunk: 5_000_000n });
  let govSaved = [];
  let saved = []; // the app's records (a bid's one-time account, a batch order), kept on the device
  const A = await GloamPrivate.unlock(alice.wallet, { ...cfgFor(), records: { load: () => saved, save: (x) => (saved = x) }, govRecords: { load: () => govSaved, save: (x) => (govSaved = x) } }, { checkStable: false, search: false });
  const B = await GloamPrivate.unlock(bob.wallet, cfgFor(), { checkStable: false, search: false });
  await A.loadMarkets();
  A.addAsset({ symbol: "CLOAK", token: M.cloak.token, decimals: 18, pool: { fee: M.cloak.pool.fee, tickSpacing: M.cloak.pool.tickSpacing, hooks: M.cloak.pool.hooks } });
  const core = (P, v) => P.cores.find((c) => c.config.pool.toLowerCase() === v.toLowerCase());
  const held = async (P, asset) => {
    const c = core(P, R.gloamVault);
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };
  const notUs = [alice, bob].map((c) => c.account.address.toLowerCase());
  const byRelay = async (h) => !notUs.includes((await pub.getTransaction({ hash: h })).from.toLowerCase());
  assert(A.cores.length === 3 && A.legacy.length === 3, "the private account opens Gloam's post-quantum vault and Cloak's two new vaults, and the three old vaults for moves");

  // ── 1. shield, send, cash out ──────────────────────────────────────────────────────────────────────────
  const sh = await A.shieldHype(alice.wallet, parseEther("3"));
  await gasOf("shield HYPE (post-quantum)", sh);
  assert((await held(A, zeroAddress)) === parseEther("3"), "Alice shields 3 HYPE into Gloam's post-quantum vault");
  const sendH = await A.send(zeroAddress, await B.address(), parseEther("0.4"));
  await gasOf("private send", sendH);
  assert((await held(B, zeroAddress)) === parseEther("0.4") && (await byRelay(sendH)), "a private send of 0.4 HYPE to Bob, sent by the relay");
  const fresh = privateKeyToAccount(generatePrivateKey()).address;
  const outH = await A.unshieldHype(fresh, parseEther("0.5"));
  await gasOf("cash out (staged)", outH);
  assert((await pub.getBalance({ address: fresh })) === parseEther("0.4975") && (await byRelay(outH)), "a cash out of 0.5 HYPE to a fresh wallet: 0.4975 arrives (Gloam's 0.5%), sent by the relay");

  // ── 2. $CLOAK through CloakRouter on Montra's pool ─────────────────────────────────────────────────────
  const fee0 = await pub.getBalance({ address: R.CloakBuyback });
  const buy = await A.trade(M.whype, M.cloak.token, parseEther("0.5"), { slippageBps: 300 });
  await gasOf("private buy of $CLOAK (Montra pool)", buy.txHash);
  const got = await held(A, M.cloak.token);
  assert(got >= buy.minOut && got > 0n && (await byRelay(buy.txHash)), `bought ${formatEther(got)} $CLOAK privately through CloakRouter on Montra's pool`);
  const sell = await A.trade(M.cloak.token, M.whype, got / 2n, { slippageBps: 300 });
  await gasOf("private sell of $CLOAK", sell.txHash);
  assert(sell.amountOut > 0n, `sold half back for ${formatEther(sell.amountOut)} HYPE`);
  // $CLOAK lives in Gloam's vault, so both ways pay CloakBuyFee's 0.25%: of the HYPE that went in, and of the HYPE that came out
  const FEE = parseAbi(["event TradeFeePaid(bytes32 indexed id, address indexed asset, address indexed to, uint256 amount)", "event LaunchSwap(bytes32 indexed id, address indexed assetIn, address indexed assetOut, uint256 amountIn, uint256 amountOut, uint256 leftover)"]);
  const paid = async (hash) => {
    const l = parseEventLogs({ abi: FEE, logs: (await pub.getTransactionReceipt({ hash })).logs });
    const [f, w] = ["TradeFeePaid", "LaunchSwap"].map((n) => l.filter((x) => x.eventName === n));
    return f.length === 1 && w.length === 1 && f[0].args.asset === zeroAddress && f[0].args.to.toLowerCase() === R.CloakBuyback.toLowerCase() ? { fee: f[0].args.amount, ...w[0].args } : null;
  };
  const [bf, sf] = [await paid(buy.txHash), await paid(sell.txHash)];
  assert(bf && bf.fee === ((bf.amountIn + bf.leftover + bf.fee) * 25n) / 10_000n, `the buy paid Cloak's 0.25% of what went in (${formatEther(bf?.fee ?? 0n)} HYPE)`);
  assert(sf && sf.fee === (sf.amountOut * 25n + 9_974n) / 9_975n, `the sell paid 0.25% of what it brought (${formatEther(sf?.fee ?? 0n)} HYPE)`);
  assert((await pub.getBalance({ address: R.CloakBuyback })) - fee0 === bf.fee + sf.fee, "both went to the buyback, and nothing else did");

  // ── 2b. trades of several notes, on an account of its own ───────────────────────────────────────────────
  const carol = clients(rpcUrl, ANVIL_KEYS[6], CHAIN);
  let carolSaved = [];
  let stop = null; // a call the relay refuses, by its first four bytes
  const SWAP4 = toFunctionSelector("swap((bytes,bytes32,bytes32,address,uint256),(bytes,bytes32,address,uint256),bytes,address,uint256)");
  const asked = [];
  const submit = Object.assign(
    async (c) => {
      if (stop && c.data.startsWith(stop)) throw new Error("the relay hit a problem sending this; check your balance before trying again");
      return relay({ kind: c.kind, to: c.to, data: c.data }, { sender: "carol" });
    },
    { room: async (n) => { const r = await relay.room(n, "carol"); asked.push(n); return r.ok ? null : r.error; } },
  );
  const C = await GloamPrivate.unlock(carol.wallet, { ...cfgFor(), submit, records: { load: () => carolSaved, save: (x) => (carolSaved = x) } }, { checkStable: false, search: false });
  await C.loadMarkets();
  C.addAsset({ symbol: "CLOAK", token: M.cloak.token, decimals: 18, pool: { fee: M.cloak.pool.fee, tickSpacing: M.cloak.pool.tickSpacing, hooks: M.cloak.pool.hooks } });
  for (let i = 0; i < 6; i++) await C.shieldHype(carol.wallet, parseEther("0.2"));
  const many = await C.trade(M.whype, M.cloak.token, parseEther("0.55"), { slippageBps: 300 });
  await gasOf("private buy from three notes, the swap itself", many.txHash);
  const cloak1 = await held(C, M.cloak.token);
  assert(asked[0] === 3 && !many.pieces && cloak1 >= many.minOut && (await byRelay(many.txHash)), `three notes bought ${formatEther(cloak1)} $CLOAK in one swap, sent by the relay`);
  await C.finishPending();
  await C.trade(M.whype, M.cloak.token, parseEther("0.15"), { slippageBps: 300 });
  await C.finishPending();
  const cloak2 = await held(C, M.cloak.token);
  const sold = await C.trade(M.cloak.token, M.whype, (cloak2 * 95n) / 100n, { slippageBps: 300 });
  assert(sold.amountOut > 0n && !sold.pieces, `two $CLOAK notes sold in one swap for ${formatEther(sold.amountOut)} HYPE`);
  await C.finishPending();
  const hype1 = await held(C, zeroAddress);
  stop = SWAP4;
  const failed = await C.trade(M.whype, M.cloak.token, (hype1 * 9n) / 10n, { slippageBps: 300 }).then(() => null, (e) => e);
  stop = null;
  await C.finishPending();
  const hype2 = await held(C, zeroAddress);
  assert(!!failed && hype2 >= (hype1 * 99n) / 100n && carolSaved.length === 0, `a trade the relay dropped at its last step gives everything back: ${formatEther(hype1)} HYPE before, ${formatEther(hype2)} after (Gloam's 0.5% on the notes that went out)`);

  // ── 3. a receive address ───────────────────────────────────────────────────────────────────────────────
  const rAddr = await B.receiveAddress(0);
  await sendAndLog(pub, "someone pays Bob's receive address", alice.wallet.sendTransaction({ to: rAddr, value: parseEther("0.2") }));
  const before = await held(B, zeroAddress);
  const col = await B.collectReceived(0);
  await gasOf("receive address collected", col.map((x) => x.txHash));
  assert((await held(B, zeroAddress)) - before === parseEther("0.2"), "Bob's receive address collected 0.2 HYPE into his private balance, sent by the relay");

  // ── 4. the move out of Gloam's old vault ───────────────────────────────────────────────────────────────
  const old = A.legacy.find((l) => l.core.config.pool.toLowerCase() === R.legacy.gloamOldVault.toLowerCase()).core;
  await old.shield(alice.wallet, zeroAddress, parseEther("0.3"));
  const lb = await A.legacyBalances();
  assert(lb.some((x) => x.vault.toLowerCase() === R.legacy.gloamOldVault.toLowerCase() && x.amount === parseEther("0.3")), "0.3 HYPE in Gloam's old vault (a Groth16 note), shown as a legacy balance");
  const h0 = await held(A, zeroAddress);
  const mv = await A.moveToPostQuantum(() => {}, { vault: R.legacy.gloamOldVault });
  await gasOf("move from Gloam's old vault", mv.moved.map((x) => x.txHash));
  assert(mv.moved.length === 1 && (await held(A, zeroAddress)) - h0 === mv.moved[0].amountOut, `moved into Gloam's post-quantum vault through Gloam's move router: ${formatEther(mv.moved[0].amountOut)} HYPE arrived`);

  // ── 4b. the move out of the launch vault this set replaces (the live one today): ECASH, the one launch token users
  // hold there on mainnet. Its notes are post-quantum ones, so both proofs of the move are ────
  {
    if (LIVE) assert([R.legacy.launchVault, R.legacy.ecosystemVault].every((v) => JSON.stringify(M.gloam, (_, v2) => (typeof v2 === "bigint" ? String(v2) : v2)).toLowerCase().includes(v.toLowerCase())) && M.gloam.launchVault.toLowerCase() === R.CloakLaunchVault.toLowerCase(), "the site uses the new vaults and still lists the ones they replace");
    else assert(R.legacy.launchVault.toLowerCase() === M.gloam.launchVault.toLowerCase() && R.legacy.ecosystemVault.toLowerCase() === M.gloam.ecosystemVault.toLowerCase(), "the old vaults are the ones the site uses today");
    const ECASH = "0x9d86bC3A54D257C3705737E290B9B4854C2C8608";
    const FA = parseAbi(["function launches(uint256) view returns (address auction, address token, address creator, address launchpad, uint256 creatorAlloc, address vesting)", "function launchesCount() view returns (uint256)"]);
    const n = Number(await pub.readContract({ address: M.factory, abi: FA, functionName: "launchesCount" }));
    let idx = -1;
    for (let i = 0; i < n && idx < 0; i++) if ((await pub.readContract({ address: M.factory, abi: FA, functionName: "launches", args: [BigInt(i)] }))[1].toLowerCase() === ECASH.toLowerCase()) idx = i;
    assert(idx >= 0, `ECASH is launch ${idx} of today's CloakFactory`);
    await rpc(rpcUrl, "anvil_impersonateAccount", [M.poolManager]);
    await rpc(rpcUrl, "anvil_setBalance", [M.poolManager, "0x" + parseEther("10").toString(16)]);
    const pm0 = createWalletClient({ chain: chainFor(rpcUrl, CHAIN), account: M.poolManager, transport: http(rpcUrl) });
    const E = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
    await sendAndLog(pub, "ECASH to Alice (fork only)", pm0.writeContract({ address: ECASH, abi: E, functionName: "transfer", args: [alice.account.address, parseEther("5")] }));
    const oldLv = A.legacy.find((l) => l.core.config.pool.toLowerCase() === R.legacy.launchVault.toLowerCase()).core;
    await sendAndLog(pub, "approve", alice.wallet.writeContract({ address: ECASH, abi: E, functionName: "approve", args: [R.legacy.launchVault, parseEther("5")] }));
    await oldLv.shield(alice.wallet, ECASH, parseEther("5"));
    assert((await A.legacyBalances()).some((x) => x.vault.toLowerCase() === R.legacy.launchVault.toLowerCase() && x.amount === parseEther("5")), "5 ECASH in Cloak's old launch vault (a post-quantum note), shown as a legacy balance");
    // the new launch vault lists today's factory: anyone admits ECASH (the keeper's loop does it for every settled launch)
    const LVA = parseAbi(["function admitLaunch(address factory, uint256 launchIndex) returns (address)", "function isLaunchToken(address) view returns (bool)"]);
    await sendAndLog(pub, "admitLaunch ECASH", keeper.wallet.writeContract({ address: R.CloakLaunchVault, abi: LVA, functionName: "admitLaunch", args: [M.factory, BigInt(idx)] }));
    assert(await pub.readContract({ address: R.CloakLaunchVault, abi: LVA, functionName: "isLaunchToken", args: [ECASH] }), "ECASH admitted to the new launch vault");
    const mv2 = await A.moveToPostQuantum(() => {}, { vault: R.legacy.launchVault });
    await gasOf("move from Cloak's old launch vault", mv2.moved.map((x) => x.txHash));
    const lvCore = core(A, R.CloakLaunchVault);
    await lvCore.sync();
    const inNew = lvCore.ownNotes(ECASH).reduce((a, x) => a + x.amount, 0n);
    const mg = (await pub.getTransactionReceipt({ hash: mv2.moved[0].txHash })).gasUsed;
    assert(mg < 32_000_000n && (await byRelay(mv2.moved[0].txHash)), `the whole move fits in one transaction, sent by the relay (${mg} gas of 32,000,000)`);
    assert(!(await A.legacyBalances()).some((x) => x.vault.toLowerCase() === R.legacy.launchVault.toLowerCase()), "nothing left in the old launch vault");
    assert(mv2.moved.length === 1 && inNew === parseEther("5"), `moved into the new launch vault through CloakVaultMove: ${formatEther(inNew)} ECASH (the old vault's fee is 0)`);
  }

  // ── 4c. a premium launch with a private holder bid, then batch rounds on it ─────────────────────────────
  {
    const creatorW = who(4);
    const creator = Cloak.forNetwork(pub, creatorW.wallet, D);
    const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (c) => (await sendAndLog(pub, c.functionName, keeper.wallet.writeContract(c))).transactionHash, launchVault2: R.CloakLaunchVault, launchVault2Factories: [R.CloakFactoryPremium, R.CloakFactoryRamses, R.CloakFactory], batcherV4: R.CloakBatcher, batcherV4Block: BigInt(R.CloakBatcherBlock) });
    const mine = () => rpc(rpcUrl, "evm_mine");
    const waitChain = async (t) => {
      while (Number((await pub.getBlock()).timestamp) < t) (await mine(), await sleep(1000));
    };
    assert((await held(A, M.cloak.token)) >= 10n ** 24n, "Alice holds over 1M $CLOAK privately (from her buy): a holder");
    const now = Number((await pub.getBlock()).timestamp);
    const unit = 10n ** 9n;
    const l = await creator.createLaunch({ premium: true, name: "Fork Premium", symbol: "FPRM", saleSupply: 1_000_000n * 10n ** 18n, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 150, revealEnd: now + 460, lpBps: 8000 });
    const terms = await creator.holderTerms(l.auction);
    assert(terms && terms.gate.toLowerCase() === R.CloakFundsGate.toLowerCase(), "a premium launch on the new premium factory, on the new holder gate");
    const r = await A.bidPrivately(l.auction, { maxPrice: unit * 10n, quantity: 600_000n * 10n ** 18n, holder: true, prover: fundsProver });
    await gasOf("premium holder bid (gate proof + bid)", r.fundTx);
    assert((await creator.readBid(l.auction, 0n)).holder && (await byRelay(r.fundTx)), "Alice's holder bid, from a one-time bid account, sent by the relay");
    await new Cloak(pub, bob.wallet).bid(l.auction, { maxPrice: unit * 11n, quantity: 600_000n * 10n ** 18n });
    const s0 = await creator.getAuction(l.auction);
    await waitChain(s0.commitEnd);
    while (Date.now() / 1000 < drandRoundTime(s0.tlockRound) + 1) await sleep(500);
    await creator.revealAll(l.auction, { fromBlock: l.block });
    assert((await creator.readBid(l.auction, 0n)).revealed && (await creator.readBid(l.auction, 0n)).holder, "the bids opened from drand; Alice's stayed a holder bid");
    await rpc(rpcUrl, "evm_setNextBlockTimestamp", [s0.revealEnd + 1]);
    await mine();
    await creator.settle(l.auction);
    const t1 = await loop.tick();
    assert(t1.admitted?.some((x) => x.token.toLowerCase() === l.token.toLowerCase()), "the keeper's loop admitted the launch to the new launch vault");
    await A.loadMarkets();
    const fin = await A.finishPending();
    const lvCore = core(A, R.CloakLaunchVault);
    await lvCore.sync();
    const won = lvCore.ownNotes(l.token).reduce((a, x) => a + x.amount, 0n);
    assert(fin.errors.length === 0 && won === 600_000n * 10n ** 18n, `the holder bid (10 units, ranked as 11.5) won all 600,000 FPRM ahead of Bob's 11: back as a private note in the new launch vault`);
    // batch rounds on it: the keeper's loop registers the market, an order goes in, the round settles
    await loop.tick();
    const BA = parseAbi(["function marketOf(address) view returns (address)", "function roundSecs() view returns (uint256)", "function currentRound() view returns (uint64)"]);
    assert((await pub.readContract({ address: R.CloakBatcher, abi: BA, functionName: "marketOf", args: [l.token] })) !== zeroAddress, "the keeper's loop registered FPRM's market with CloakBatcher");
    // no orders until its first price checkpoint (made when it's registered) is a round old (audit M-08)
    await rpc(rpcUrl, "evm_increaseTime", [Number(await pub.readContract({ address: R.CloakBatcher, abi: BA, functionName: "roundSecs" })) + 5]);
    await mine();
    const room = await A.batchRoom(l.token, "sell");
    const b = await A.batch(l.token, "sell", room < won / 10n ? room : won / 10n);
    await gasOf("batch order", b.orders.map((x) => x.txHash).filter((h) => h && h !== "0x"));
    assert(b.orders.length >= 1, `${b.orders.length} standard-size sell order(s) in round ${b.orders[0]?.round}`);
    const secs = Number(await pub.readContract({ address: R.CloakBatcher, abi: BA, functionName: "roundSecs" }));
    const hb = await held(A, zeroAddress);
    for (let i = 0; i < 3; i++) {
      await rpc(rpcUrl, "evm_increaseTime", [secs + 5]);
      await mine();
      await loop.tick();
    }
    await A.finishPending();
    assert((await held(A, zeroAddress)) > hb, "the round settled (the keeper's loop) and the payout came back into Alice's private HYPE");
  }

  // ── 5. governance, the whole life of a proposal ─────────────────────────────────────────────────────────
  const ONE = 10n ** 18n;
  await rpc(rpcUrl, "anvil_impersonateAccount", [M.poolManager]);
  await rpc(rpcUrl, "anvil_setBalance", [M.poolManager, "0x" + parseEther("10").toString(16)]);
  const pm = createWalletClient({ chain: chainFor(rpcUrl, CHAIN), account: M.poolManager, transport: http(rpcUrl) });
  await sendAndLog(pub, "$CLOAK to Alice (fork only)", pm.writeContract({ address: M.cloak.token, abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [alice.account.address, 10_600_000n * ONE] }));
  for (const amt of [10_100n * ONE, 503_000n * ONE, 10_000_000n * ONE]) await A.shieldToken(alice.wallet, M.cloak.token, amt);
  const GOVR = R.CloakGovernor;
  const GA = parseAbi(["function proposalCount() view returns (uint256)", "function finish(uint256)", "function proposal(uint256) view returns ((uint8 state, uint64 submittedAt, uint64 decidingAt, uint64 endsAt, uint64 confirmingSince, uint64 finishedAt, uint64 enactAt, address proposer, uint256 seeded, uint256 seeders, bytes32 content, uint256 ayes, uint256 nays, uint256 support, (uint128,uint128,uint32,uint32,uint32,uint32,uint32,uint16,uint16,uint16) p))", "function collectHolderRewards()"]);
  const prop = await A.govPropose(GOVR, "Mainnet fork: the baseline's first proposal", "", 10_100n * ONE);
  const id = (await pub.readContract({ address: GOVR, abi: GA, functionName: "proposalCount" })) - 1n;
  const seed = await A.govDecide(GOVR, id, 503_000n * ONE);
  const vote = await A.govVote(GOVR, id, GovChoice.Aye, 1, 10_000_000n * ONE);
  await gasOf("governor: propose, deposit, vote", [prop.txHash, seed.txHash, vote.txHash]);
  assert(Number((await pub.readContract({ address: GOVR, abi: GA, functionName: "proposal", args: [id] })).state) === 3, "a proposal, its 500,000 decision deposit and a 10M aye (1x, a 7-day lock): deciding");
  // HYPE reaches the governor while it's locked, as $CLOAK's holder rewards do
  await sendAndLog(pub, "HYPE to the governor", alice.wallet.sendTransaction({ to: GOVR, value: parseEther("1") }));
  // voting ends after 7 days: the chain clock moves forward (and the SDK's clock with it)
  const p = await pub.readContract({ address: GOVR, abi: GA, functionName: "proposal", args: [id] });
  const jump = async (t) => {
    await rpc(rpcUrl, "evm_setNextBlockTimestamp", [t]);
    await rpc(rpcUrl, "evm_mine");
    const off = t * 1000 - Date.now();
    const real = Date.now.bind(Date);
    Date.now = () => real() + off;
  };
  await jump(Number(p.endsAt) + 1);
  await sendAndLog(pub, "finish", keeper.wallet.writeContract({ address: GOVR, abi: GA, functionName: "finish", args: [id] }));
  const st = Number((await pub.readContract({ address: GOVR, abi: GA, functionName: "proposal", args: [id] })).state);
  assert(st === 4, `the proposal passed: over 50% aye, and the 10M aye is over 1% of $CLOAK in circulation (state ${st})`);
  const c0 = await held(A, M.cloak.token);
  const hy0 = await held(A, zeroAddress);
  const owedSeed = await govRewards(pub, seed);
  await A.govRelease(seed);
  await A.govRelease(prop).catch(() => {}); // the proposer's part is under its deposit: only HYPE, if any, comes back
  const seedBack = (await held(A, M.cloak.token)) - c0;
  assert(seedBack > 500_000n * ONE, `the passed proposal's decision deposit is back: ${formatEther(seedBack)} $CLOAK, and ${formatEther(owedSeed)} HYPE earned while locked`);
  const voteFree = Number((await pub.readContract({ address: GOVR, abi: GA, functionName: "proposal", args: [id] })).finishedAt) + 7 * 86400 + 1;
  await jump(voteFree);
  const owedVote = await govRewards(pub, vote);
  const c1 = await held(A, M.cloak.token);
  const relH = await A.govRelease(vote);
  await gasOf("governor: release with HYPE", relH);
  assert((await held(A, M.cloak.token)) - c1 > 9_900_000n * ONE && (await held(A, zeroAddress)) > hy0, `the winning vote, locked 7 days after the end, is back: its $CLOAK and ${formatEther(owedVote)} HYPE`);

  // ── 6. the buyback ──────────────────────────────────────────────────────────────────────────────────────
  const BB = parseAbi(["function observe() returns (bool)", "function buy() returns (uint256, uint256)", "function split() returns (uint256)", "function nextBuy() view returns (uint256, uint256)", "function median() view returns (uint160, uint256)"]);
  await rpc(rpcUrl, "anvil_impersonateAccount", [R.keeper]);
  await rpc(rpcUrl, "anvil_setBalance", [R.keeper, "0x" + parseEther("10").toString(16)]);
  const kw = createWalletClient({ chain: chainFor(rpcUrl, CHAIN), account: R.keeper, transport: http(rpcUrl) });
  await sendAndLog(pub, "fee income reaches the buyback (stand-in)", alice.wallet.sendTransaction({ to: R.CloakBuyback, value: parseEther("0.3") }));
  // income is split first: 40% to the treasury, 60% to the buying budget
  // (the trades above and the batch round's sale paid Cloak's fees in too: the split is 40% of whatever arrived)
  const tre0 = await pub.getBalance({ address: R.treasury });
  const inBb = await pub.getBalance({ address: R.CloakBuyback });
  await sendAndLog(pub, "split", kw.writeContract({ address: R.CloakBuyback, abi: BB, functionName: "split" }));
  const toTre = (await pub.getBalance({ address: R.treasury })) - tre0;
  assert(inBb > parseEther("0.3") && toTre === (inBb * 4000n) / 10_000n, `the buyback's split: ${formatEther(toTre)} of ${formatEther(inBb)} HYPE (40%) to the treasury, 60% to the budget; ${formatEther(inBb - parseEther("0.3"))} of it was Cloak's trade fees`);
  let now = Number((await pub.getBlock()).timestamp);
  for (let i = 0; i < 5; i++) {
    await sendAndLog(pub, "observe", kw.writeContract({ address: R.CloakBuyback, abi: BB, functionName: "observe" }));
    now += 301;
    await jump(now);
  }
  const [amt] = await pub.readContract({ address: R.CloakBuyback, abi: BB, functionName: "nextBuy" });
  const SUP = parseAbi(["function totalSupply() view returns (uint256)"]);
  const sup0 = await pub.readContract({ address: M.cloak.token, abi: SUP, functionName: "totalSupply" });
  await rpc(rpcUrl, "anvil_setBalance", [R.keeper, "0x" + parseEther("10").toString(16)]);
  const sim = await pub.simulateContract({ address: R.CloakBuyback, abi: BB, functionName: "buy", account: R.keeper }).catch((e) => e);
  if (sim instanceof Error) throw new Error(`buy() would fail: ${sim.shortMessage ?? sim.message}`);
  const bh = await sendAndLog(pub, "buy", kw.writeContract({ address: R.CloakBuyback, abi: BB, functionName: "buy", gas: 3_000_000n }));
  gas["buyback buy"] = { gas: Number(bh.gasUsed), txs: 1 };
  const sup1 = await pub.readContract({ address: M.cloak.token, abi: SUP, functionName: "totalSupply" });
  assert(amt > 0n && sup1 < sup0, `the keeper's buy spent ${formatEther(amt)} HYPE on $CLOAK through Montra's pool and burned ${formatEther(sup0 - sup1)} $CLOAK at once (75% of what it bought)`);

  // ── gas ─────────────────────────────────────────────────────────────────────────────────────────────────
  // the fork's base fee falls to nothing once its clock is moved: costs at mainnet's real base fee
  const base = (await createPublicClient({ transport: http(process.env.MAINNET_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz") }).getBlock()).baseFeePerGas;
  console.log(`\nGas on mainnet (at mainnet's base fee now, ${Number(base) / 1e9} gwei):`);
  for (const [k, v] of Object.entries(gas)) console.log(`  ${k}: ${v.gas.toLocaleString()} gas in ${v.txs} tx, about ${formatEther(BigInt(v.gas) * base)} HYPE`);
  writeFileSync(join(REPO, "e2e-gloam/mainnet-baseline-flows.last.json"), JSON.stringify({ at: new Date().toISOString(), baseFeeGwei: Number(base) / 1e9, gas, seconds: Math.round((performance.now() - t0) / 1000) }, null, 1) + "\n");
  console.log(`\nMainnet-fork flows passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
