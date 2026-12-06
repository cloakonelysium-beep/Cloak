// Part 29: a premium auction of existing NFTs (D-19), on a fork of Elysium testnet with the live contracts and real
// proofs. CloakPremiumEscrowDropFactory is deployed on the fork over the live drops config and the live premium config
// (15% for 1M tCLOAK, the live funds gate); tCLOAK's queued listing is made due on the fork (the chain clock stays on
// drand's real time).
//   - a seller escrows 3 NFTs in a premium auction through the SDK (createEscrow, premium), as the NFT page does;
//   - Alice holds 1.5M tCLOAK privately and bids privately as a holder (GloamPrivate.bidDropPrivately, holder): 2 at
//     0.02 HYPE, ranking as 0.023; Bob bids publicly 2 at 0.022; a wallet outside the gate can't bid as a holder;
//   - the keeper's code opens, settles and claims;
//   - Alice's app sends her 2 NFTs to the wallet she named and brings her refund back as a private note.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part29-premium-escrow.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, encodeAbiParameters, formatEther, http, keccak256, parseAbi, parseEther, zeroAddress } from "viem";
import { CloakDrops, GloamPrivate, deployments, drandRoundTime, premiumDropAbi, walletCoreSubmitter } from "@cloakely/sdk";
import { ANVIL_KEYS, CIRCUITS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, REPO, assert, chainFor, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const D = deployments[ELYSIUM_TESTNET_ID];
const G = D.gloam;
const P = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.input.json"), "utf8"));
const PREMIUM = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.json"), "utf8")).premium;
const T = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.json"), "utf8"));
const OWNER = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6";
const TCLOAK = D.cloak.token;
const ONE = 10n ** 18n;
const v1 = (file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timings = {};
const fundsProver = async (input) => {
  const t = performance.now();
  const out = await snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));
  timings.fundsProofMs = Math.round(performance.now() - t);
  return out;
};

const t0 = performance.now();
const anvil = await startAnvil({ port: 8604, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, bob, carol, seller, relayer, dep] = [who(1), who(2), who(3), who(4), who(7), who(0)];
const fresh = who(9).account.address;
const pub = alice.pub;
const mine = () => rpc(rpcUrl, "evm_mine");
const waitChainTime = async (t) => {
  for (;;) {
    if (Number((await pub.getBlock()).timestamp) >= t) return;
    await mine();
    await sleep(1000);
  }
};
const deploy = async (label, art, args) => (await sendAndLog(pub, `deploy ${label}`, dep.wallet.deployContract({ ...art, args }))).contractAddress;
const sum = (m, a) => m.get(a) ?? 0n;

try {
  console.log("Part 29 on a fork of Elysium testnet: a premium auction of existing NFTs, a private holder bid");
  // 1. tCLOAK listed in the test vault (its queued entry made due, then executed through the guard as the main wallet)
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
  const owner = createWalletClient({ chain: chainFor(rpcUrl, ELYSIUM_TESTNET_ID), account: OWNER, transport: http(rpcUrl) });
  const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);
  if ((await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [TCLOAK] }))[1] === 0n) {
    const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [keccak256(T.listing.call), 1n]));
    const now = Number((await pub.getBlock()).timestamp);
    await rpc(rpcUrl, "anvil_setStorageAt", [G.gloamVault, slot, "0x" + BigInt(now - 60).toString(16).padStart(64, "0")]);
    await sendAndLog(pub, "execute tCLOAK's listing", owner.writeContract({ address: T.listing.guard, abi: parseAbi(["function executeChange(bytes call)"]), functionName: "executeChange", args: [T.listing.call] }));
  }

  // 2. the premium escrow factory, over the live drops config and premium config (as the testnet deploy will be)
  const factory = await deploy("CloakPremiumEscrowDropFactory", v1("CloakEscrowDropPremium.sol", "CloakPremiumEscrowDropFactory"), [P.dropsConfig, PREMIUM]);

  // 3. the seller's existing collection: 3 tokens
  const nftArt = v1("CloakEscrowDrop.t.sol", "Nft");
  const nft = await deploy("a test ERC-721", nftArt, []);
  for (const id of [11n, 22n, 33n]) await sendAndLog(pub, `mint #${id}`, dep.wallet.writeContract({ address: nft, abi: nftArt.abi, functionName: "mint", args: [seller.account.address, id] }));

  // 4. Alice's private account, as the app opens it
  await sendAndLog(pub, "tCLOAK to Alice", owner.writeContract({ address: TCLOAK, abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [alice.account.address, 1_500_000n * ONE] }));
  let saved = [];
  const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const A = await GloamPrivate.unlock(alice.wallet, {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: G.gloamVault, poolBlock: G.block },
    launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock ?? G.block },
    payMemo: G.memoBoard,
    provers,
    submit: walletCoreSubmitter(pub, relayer.wallet),
    whype: D.whype,
    bids: G.bids,
    receive: G.receive,
    logChunk: 1_000_000n,
    records: { load: () => saved, save: (x) => (saved = x) },
  });
  A.addAsset({ symbol: "tCLOAK", token: TCLOAK, decimals: 18 });
  const core = A.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  await core.shield(alice.wallet, TCLOAK, 1_500_000n * ONE);
  await core.shield(alice.wallet, zeroAddress, parseEther("1"));
  await core.sync();
  assert(sum(await core.balances(), TCLOAK) === 1_500_000n * ONE, "Alice holds 1.5M tCLOAK privately");

  // 5. the seller makes a premium auction of the 3 tokens through the SDK, as the NFT page does
  const sellerDrops = new CloakDrops(pub, seller.wallet, D.dropFactory, 0n, D.escrowDropFactory, undefined, factory);
  const { drop } = await sellerDrops.createEscrow({ premium: true, collection: nft, tokenIds: [11n, 22n, 33n], name: "Premium treasury", symbol: "PTRE", floor: parseEther("0.01"), maxPerBid: 2, biddingSecs: 90, revealSecs: 60 });
  console.log("  auction", drop);
  const NFT = parseAbi(["function ownerOf(uint256) view returns (address)"]);
  assert((await Promise.all([11n, 22n, 33n].map((id) => pub.readContract({ address: nft, abi: NFT, functionName: "ownerOf", args: [id] })))).every((o) => o.toLowerCase() === drop.toLowerCase()), "the 3 tokens are in the auction's escrow");
  let s = await sellerDrops.get(drop);
  assert(s.escrow && s.holder && s.holder.boostBps === 1500 && s.holder.threshold === 10n ** 24n, "the auction reads as premium (15% for 1M tCLOAK) and as an escrow of existing NFTs");
  assert((await sellerDrops.list()).some((d) => d.toLowerCase() === drop.toLowerCase()), "it is listed with the other drops");
  await waitChainTime(Number(s.gtdEnd));

  // 6. a wallet outside the gate can't bid as a holder
  let refused = null;
  try {
    await new CloakDrops(pub, carol.wallet, D.dropFactory, 0n, D.escrowDropFactory, undefined, factory).bidAsHolder(drop, { price: parseEther("0.05"), quantity: 1 });
  } catch (e) {
    refused = e;
  }
  assert(refused && /not a holder/.test(String(refused.shortMessage ?? refused.message)), "a wallet outside the holder gate can't bid as a holder");

  // 7. Alice: 2 at 0.02 privately as a holder; Bob: 2 at 0.022, public
  const placed = await A.bidDropPrivately(drop, { price: parseEther("0.02"), quantity: 2, nftTo: fresh, holder: true, prover: fundsProver });
  const gateTx = await pub.getTransaction({ hash: placed.gateTx });
  assert(gateTx.from.toLowerCase() === relayer.account.address.toLowerCase(), "the holding proof was sent by the relay, not by a wallet of Alice's");
  const b0 = await pub.readContract({ address: drop, abi: premiumDropAbi, functionName: "getBid", args: [0n] });
  assert(b0.holder && b0.bidder.toLowerCase() === placed.bidAccount.toLowerCase(), "bid 0 is a holder bid from the one-time bid account");
  await new CloakDrops(pub, bob.wallet, D.dropFactory, 0n, D.escrowDropFactory, undefined, factory).bid(drop, { price: parseEther("0.022"), quantity: 2 });

  // 8. the keeper's part: open from drand, settle (with the tie numbering the escrow needs), claim
  s = await sellerDrops.get(drop);
  await waitChainTime(Number(s.commitEnd));
  while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(500);
  await sellerDrops.revealAll(drop);
  await mine();
  s = await sellerDrops.get(drop);
  if (!s.settled) {
    if (s.phase === "reveal") await waitChainTime(Number(s.revealEnd));
    await mine();
    await sellerDrops.settle(drop);
  }
  const bids = await sellerDrops.bids(drop);
  const [hb, pb] = [bids.find((b) => b.id === 0n), bids.find((b) => b.id === 1n)];
  const holderPrice = await pub.readContract({ address: drop, abi: premiumDropAbi, functionName: "holderUnitPrice" });
  console.log(`  holder won ${hb.nfts} at ${formatEther(holderPrice)} HYPE each, Bob won ${pb.nfts} at ${formatEther(pb.nfts ? pb.paid / BigInt(pb.nfts) : 0n)}`);
  assert(hb.holder === true && hb.nfts === 2, "the holder bid (0.02, ranked as 0.023) won both its tokens ahead of Bob's 0.022");
  assert(pb.nfts === 1, "Bob won the third");
  assert(hb.paid === 2n * holderPrice && holderPrice < parseEther("0.022") && holderPrice >= (parseEther("0.022") * 10_000n) / 11_500n, "the holder pays the clearing price less 15%");
  await sellerDrops.claimAll(drop);

  // 9. Alice's app: NFTs to the wallet she named, refund back as a private note
  await core.sync();
  const hypeBefore = sum(await core.balances(), zeroAddress);
  const fin = await A.finishPending();
  assert(fin.done.length === 1 && fin.errors.length === 0, `the app finished the bid (${fin.done[0]?.outcome ?? JSON.stringify(fin.errors)})`);
  const mineNow = (await Promise.all([11n, 22n, 33n].map((id) => pub.readContract({ address: nft, abi: NFT, functionName: "ownerOf", args: [id] })))).filter((o) => o.toLowerCase() === fresh.toLowerCase());
  assert(mineNow.length === 2, "both NFTs are in the wallet Alice named");
  await core.sync();
  const back = sum(await core.balances(), zeroAddress) - hypeBefore;
  assert(back > 0n, `her refund, ${formatEther(back)} HYPE, is back in her private balance`);
  assert(sum(await core.balances(), TCLOAK) === 1_500_000n * ONE, "her tCLOAK never moved: the proof only showed it was there");

  writeMeasurements("part29-premium-escrow", { holderPrice: formatEther(holderPrice), ...timings, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 29 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
