// Part 28: a premium launch end to end (D-18), on a fork of Elysium testnet with the live contracts and real proofs.
// tCLOAK's queued listing is executed on the fork (its timelock entry is moved to now, so the chain clock stays on
// drand's real time), and the second CloakGloamBids, on launch vault 2, is deployed as deploy-premium-bids.mjs does.
//   - a creator makes a launch on the live premium factory through the SDK (Cloak.createLaunch, premium);
//   - Alice holds 1.5M tCLOAK privately and bids privately as a holder (GloamPrivate.bidPrivately, holder), the proof
//     made for the one-time bid account and sent by the relay; Bob bids publicly a little higher; a wallet outside the
//     gate can't bid as a holder;
//   - the keeper's code opens the bids (drand), settles, and admits the token to launch vault 2 (gloamLoop);
//   - Alice's app finishes the bid: the tokens back as a note in launch vault 2, the refund as HYPE;
//   - she sells half privately through router V5 from launch vault 2, and buys back.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part28-premium-launch.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeAbiParameters, formatEther, http, keccak256, parseAbi, parseEther, zeroAddress } from "viem";
import { Cloak, GloamPrivate, deployments, drandRoundTime } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { ANVIL_KEYS, CIRCUITS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, REPO, assert, chainFor, clients, finalProver, ourArtifact, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const D = deployments[ELYSIUM_TESTNET_ID];
const G = D.gloam;
const V5 = G.v5;
const T = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.json"), "utf8"));
const OWNER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
const TCLOAK = D.cloak.token;
const ONE = 10n ** 18n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timings = {};
const fundsProver = async (input) => {
  const t = performance.now();
  const out = await snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));
  timings.fundsProofMs = Math.round(performance.now() - t);
  return out;
};

const t0 = performance.now();
const anvil = await startAnvil({ port: 8603, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, bob, carol, creatorC, keeper, dep] = [who(1), who(2), who(3), who(4), who(8), who(0)];
const pub = alice.pub;
const mine = () => rpc(rpcUrl, "evm_mine");
const waitChainTime = async (t) => {
  for (;;) {
    if (Number((await pub.getBlock()).timestamp) >= t) return;
    await mine();
    await sleep(1000);
  }
};
const out = {};

try {
  console.log("Part 28 on a fork of Elysium testnet: a premium launch, a private holder bid, launch vault 2, router V5");
  // 1. tCLOAK's listing: its queued entry made due now, then executed through the guard as the main wallet
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
  const owner = createWalletClient({ chain: chainFor(rpcUrl, ELYSIUM_TESTNET_ID), account: OWNER, transport: http(rpcUrl) });
  const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);
  if ((await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [TCLOAK] }))[1] === 0n) {
    const id = keccak256(T.listing.call);
    const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, 1n])); // changeEta, slot 1
    const now = Number((await pub.getBlock()).timestamp);
    await rpc(rpcUrl, "anvil_setStorageAt", [G.gloamVault, slot, "0x" + BigInt(now - 60).toString(16).padStart(64, "0")]);
    await sendAndLog(pub, "execute tCLOAK's listing", owner.writeContract({ address: T.listing.guard, abi: parseAbi(["function executeChange(bytes call)"]), functionName: "executeChange", args: [T.listing.call] }));
  }
  assert((await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [TCLOAK] }))[1] > 0n, "tCLOAK is listed in the test vault, the chain clock still on real time");

  // 2. the second bids contract, on launch vault 2
  const premiumBids = (await sendAndLog(pub, "deploy CloakGloamBids (launch vault 2)", dep.wallet.deployContract({ ...ourArtifact("CloakGloamBids.sol", "CloakGloamBids"), args: [V5.launchVault2, G.gloamVault] }))).contractAddress;

  // 3. the keeper's relay and loop, as render.yaml sets them up
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, extraVaults: [V5.launchVault2, V5.ecosystemVault2], memoBoard: G.memoBoard, escrows: [G.bids, premiumBids, V5.router, G.fundsGate], hourlySpendWei: parseEther("5") });
  const loop = createGloamLoop({ publicClient: pub, account: keeper.account, send: async (call) => (await sendAndLog(pub, call.functionName, keeper.wallet.writeContract(call))).transactionHash, launchVault2: V5.launchVault2, launchVault2Factories: [V5.premiumLaunchFactory] });

  // 4. Alice's private account, as the app opens it
  await sendAndLog(pub, "tCLOAK to Alice", owner.writeContract({ address: TCLOAK, abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [alice.account.address, 1_500_000n * ONE] }));
  let saved = [];
  const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const A = await GloamPrivate.unlock(alice.wallet, {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: G.gloamVault, poolBlock: G.block },
    launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock ?? G.block },
    ecosystemVault: { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock ?? G.block },
    launchVault2: { pool: V5.launchVault2, poolBlock: V5.launchVault2Block },
    ecosystemVault2: { pool: V5.ecosystemVault2, poolBlock: V5.ecosystemVault2Block },
    payMemo: G.memoBoard,
    provers,
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: D.whype,
    router: G.router,
    routerV5: V5.router,
    launchSwapV4: G.launchSwapV4,
    poolManager: D.poolManager,
    launchHooks: [V5.premiumHook],
    bids: G.bids,
    premiumBids,
    receive: G.receive,
    logChunk: 1_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  });
  await A.loadMarkets();
  A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } });
  const core = (v) => A.cores.find((c) => c.config.pool.toLowerCase() === v.toLowerCase());
  const held = async (v, asset) => {
    const c = core(v);
    await c.sync();
    return c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n);
  };
  await A.shieldToken(alice.wallet, TCLOAK, 1_500_000n * ONE);
  await A.shieldHype(alice.wallet, parseEther("1"));
  assert((await held(G.gloamVault, TCLOAK)) === 1_500_000n * ONE, "Alice holds 1.5M tCLOAK privately in the test vault");

  // 5. a premium launch through the SDK, as the create page makes one (D-18)
  const creator = new Cloak(pub, creatorC.wallet, D.factory, undefined, V5.premiumLaunchFactory);
  const now = Number((await pub.getBlock()).timestamp);
  const unit = 10n ** 9n;
  const l = await creator.createLaunch({ premium: true, name: "Premium Test", symbol: "PRMT", saleSupply: 1_000_000n * ONE, minPrice: unit, tickSize: unit, numTicks: 50, commitEnd: now + 150, revealEnd: now + 450, lpBps: 8000 });
  console.log("  launch", l.auction, "token", l.token);
  const terms = await creator.holderTerms(l.auction);
  assert(terms && terms.boostBps === 1500 && terms.threshold === 10n ** 24n && terms.gate.toLowerCase() === G.fundsGate.toLowerCase(), "the launch reads as premium: 15% for 1M tCLOAK, on the live funds gate");
  assert((await creator.listLaunches()).some((x) => x.auction.toLowerCase() === l.auction.toLowerCase()), "the premium launch is listed with the others");

  // 6. a wallet outside the gate can't bid as a holder
  let refused = null;
  try {
    await new Cloak(pub, carol.wallet).bidAsHolder(l.auction, { maxPrice: unit * 20n, quantity: 1000n * ONE });
  } catch (e) {
    refused = e;
  }
  assert(refused && /not a holder/.test(String(refused.shortMessage ?? refused.message)), "a wallet outside the holder gate can't bid as a holder");

  // 7. Alice: 600,000 at 10 units as a holder (ranks as 11.5); Bob: 600,000 at 11 units, public; 1,000,000 for sale
  const r = await A.bidPrivately(l.auction, { maxPrice: unit * 10n, quantity: 600_000n * ONE, holder: true, prover: fundsProver });
  const placed = await pub.getTransaction({ hash: r.fundTx });
  assert(placed.from.toLowerCase() === keeper.account.address.toLowerCase(), "the bid was sent by the relay: Alice's wallet appears nowhere");
  assert(saved.some((x) => x.kind === "bid" && x.bids.toLowerCase() === premiumBids.toLowerCase()), "the bid went through the bids contract on launch vault 2");
  const bid0 = await creator.readBid(l.auction, 0n);
  assert(bid0.holder && bid0.bidder.toLowerCase() === r.bidWallet.toLowerCase(), "bid 0 is a holder bid from the one-time bid account");
  await new Cloak(pub, bob.wallet).bid(l.auction, { maxPrice: unit * 11n, quantity: 600_000n * ONE });

  // 8. the keeper's part: open from drand, then (all open) skip the rest of the reveal window, settle, admit
  const s = await creator.getAuction(l.auction);
  await waitChainTime(s.commitEnd);
  while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(500);
  const opened = await creator.revealAll(l.auction, { fromBlock: l.block });
  assert(opened.revealed === 2, "the keeper opened both bids from the drand beacon");
  assert((await creator.readBid(l.auction, 0n)).holder, "Alice's bid stayed a holder bid once opened (her tCLOAK unspent)");
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [s.revealEnd + 1]);
  await mine();
  await creator.settle(l.auction);
  const t = await loop.tick();
  assert(t.admitted.some((x) => x.token.toLowerCase() === l.token.toLowerCase() && x.vault.toLowerCase() === V5.launchVault2.toLowerCase()), "the keeper loop admitted the token to launch vault 2");
  const routed = await pub.readContract({ address: V5.router, abi: parseAbi(["function vaultFor(address) view returns (address)"]), functionName: "vaultFor", args: [l.token] });
  assert(routed.toLowerCase() === V5.launchVault2.toLowerCase(), "router V5 finds the token in launch vault 2");

  // 9. who won what, and at what price
  const ALLOC = parseAbi(["function allocationOf(uint256) view returns (uint256 tokens, uint256 refund, uint256 penalty)"]);
  const [aliceTokens] = await pub.readContract({ address: l.auction, abi: ALLOC, functionName: "allocationOf", args: [0n] });
  const [bobTokens, bobRefund] = await pub.readContract({ address: l.auction, abi: ALLOC, functionName: "allocationOf", args: [1n] });
  console.log(`  Alice (holder, 10 units) won ${formatEther(aliceTokens)}, Bob (public, 11 units) won ${formatEther(bobTokens)}`);
  assert(aliceTokens === 600_000n * ONE, "the holder bid at 10 units outranked the public bid at 11 and filled in full");
  assert(bobTokens === 400_000n * ONE, "Bob filled the rest");

  // 10. Alice's app finishes the bid: tokens into launch vault 2, refund as HYPE
  await A.loadMarkets();
  const hypeBefore = await held(G.gloamVault, zeroAddress);
  const res = await A.finishPending();
  assert(res.done.length === 1 && res.errors.length === 0, `the app finished the bid: ${res.done[0]?.outcome ?? JSON.stringify(res.errors)}`);
  const won = await held(V5.launchVault2, l.token);
  assert(won === aliceTokens, `${formatEther(won)} PRMT back as a private note in launch vault 2`);
  const refund = (await held(G.gloamVault, zeroAddress)) - hypeBefore;
  assert(refund > 0n, `and ${formatEther(refund)} HYPE of refund back in the test vault`);
  assert((await held(G.gloamVault, TCLOAK)) === 1_500_000n * ONE, "her tCLOAK never moved: the proof only showed it was there");
  // a holder pays the clearing price less 15%: her 600,000 cost under 600,000 x 11 units
  const deposit = r.secret.deposit;
  const paid = deposit - refund;
  console.log(`  Alice paid about ${formatEther(paid)} HYPE (deposit ${formatEther(deposit)}), Bob's refund ${formatEther(bobRefund)}`);

  // 11. trade the new token privately through router V5, from launch vault 2
  const m = A.markets.find((x) => x.token.toLowerCase() === l.token.toLowerCase());
  assert(m?.v4Key && m.v4Key.hooks.toLowerCase() === V5.premiumHook.toLowerCase(), "the app lists the token as a market, through the premium hook's pool");
  const h0 = await held(G.gloamVault, zeroAddress);
  const sell = await A.trade(l.token, D.whype, won / 2n);
  assert((await held(G.gloamVault, zeroAddress)) === h0 + sell.amountOut && sell.amountOut > 0n, `half sold through router V5 for ${formatEther(sell.amountOut)} HYPE`);
  // exact output: the router buys exactly the HYPE asked for, and the input it didn't need comes back at once as a note
  const left = await held(V5.launchVault2, l.token);
  assert(left > won - won / 2n && left < won && saved.length === 0, `${formatEther(won - left)} PRMT left launch vault 2 for it, the unused ${formatEther(left - (won - won / 2n))} back as a note, nothing waiting`);
  const buy = await A.trade(D.whype, l.token, sell.amountOut / 2n);
  assert((await held(V5.launchVault2, l.token)) === left + buy.amountOut && buy.amountOut > 0n, `and bought back ${formatEther(buy.amountOut)} PRMT into launch vault 2`);

  Object.assign(out, { won: formatEther(won), refund: formatEther(refund), sold: formatEther(sell.amountOut), bought: formatEther(buy.amountOut) });
  writeMeasurements("part28-premium-launch", { ...out, ...timings, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 28 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
