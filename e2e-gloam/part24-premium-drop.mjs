// Part 24: a premium NFT drop end to end, on a local fork of Elysium testnet. CloakPremiumConfig and the premium drop
// factory (the code live on testnet) over the live drops config and the real tCLOAK; a local Gloam stack with tCLOAK
// listed, and a CloakFundsGate on Gloam's final funds key. Alice holds 1.5M tCLOAK privately and bids as a holder from
// a one-time bid account (the holding proven for that account only); Bob bids publicly from his wallet, a little
// higher. The holder bid ranks 15% higher and pays 15% less, the keeper's code opens and settles it, and Alice's refund
// comes back as a private note.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part24-premium-drop.mjs
//
// Build first: forge build in contracts and contracts-gloam, and pnpm --filter @cloakely/sdk build.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAbi, parseEther, zeroAddress } from "viem";
import { CloakDrops, GloamPrivate, deployments, drandRoundTime, premiumDropAbi, walletCoreSubmitter } from "@cloakely/sdk";
import { ANVIL_KEYS, CIRCUITS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, REPO, assert, clients, finalProver, localGloam, ourArtifact, rpc, sendAndLog, writeMeasurements } from "./lib.mjs";

const snarkjs = await import("snarkjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = performance.now();
const P = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-premium.input.json"), "utf8"));
const TCLOAK = deployments[99801].cloak.token;
const TREASURY = "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6"; // holds tCLOAK's supply on testnet
const v1 = (file, name) => {
  const j = JSON.parse(readFileSync(join(REPO, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
};
const ERC20 = parseAbi(["function transfer(address to, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const timings = {};
const fundsProver = async (input) => {
  const t = performance.now();
  const out = await snarkjs.groth16.fullProve(input, join(CIRCUITS, "funds.wasm"), join(CIRCUITS, "final/funds_final.zkey"));
  timings.fundsProofMs = Math.round(performance.now() - t);
  return out;
};

const L = await localGloam({
  port: 8598,
  forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC,
  extraAssets: [{ address: TCLOAK, perDeposit: 2_000_000n * 10n ** 18n, total: 10n ** 27n }],
});
const { rpcUrl, stack, poolBlock } = L;
const pub = L.dep.pub;
const dep = L.dep.wallet;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [creatorC, alice, bob, relayer, carol] = [who(4), who(1), who(2), who(7), who(5)];
const fresh = who(9).account.address;
const mine = () => rpc(rpcUrl, "evm_mine");
const submit = walletCoreSubmitter(pub, relayer.wallet);
const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
const cfg = { publicClient: pub, chainId: ELYSIUM_TESTNET_ID, pool: stack.pool, poolBlock, payMemo: stack.payMemo, provers, submit };
const sum = (m, a) => m.get(a) ?? 0n;
const waitChainTime = async (t) => {
  for (;;) {
    if (Number((await pub.getBlock()).timestamp) >= t) return;
    await mine();
    await sleep(1000);
  }
};
const deploy = async (label, art, args) => (await sendAndLog(pub, `deploy ${label}`, dep.deployContract({ ...art, args }))).contractAddress;

try {
  console.log("Part 24 on a fork of Elysium testnet: a premium drop, a private $CLOAK holder bid against a public one");
  // the premium stack, as deploy-premium.mjs puts it on testnet, with a funds gate on this local vault
  const fv = await deploy("GloamFundsVerifierFinal", ourArtifact("GloamFundsVerifierFinal.sol", "GloamFundsVerifierFinal"), []);
  const gate = await deploy("CloakFundsGate", ourArtifact("CloakFundsGate.sol", "CloakFundsGate"), [fv, stack.pool, deployments[99801].gloam.gloamVault]);
  const premium = await deploy("CloakPremiumConfig", v1("CloakPremiumConfig.sol", "CloakPremiumConfig"), [TCLOAK, gate, L.dep.account.address, P.boostBps, BigInt(P.threshold)]);
  const premiumFactory = await deploy("CloakPremiumDropFactory", v1("CloakDropPremium.sol", "CloakPremiumDropFactory"), [P.dropsConfig, premium, P.defaultBaseURI]);
  const BIDS = await deploy("CloakGloamBids", ourArtifact("CloakGloamBids.sol", "CloakGloamBids"), [stack.pool, zeroAddress]);

  // Alice gets 1.5M tCLOAK from the treasury (impersonated on the fork) and holds it privately, with some HYPE
  await rpc(rpcUrl, "anvil_impersonateAccount", [TREASURY]);
  await rpc(rpcUrl, "anvil_setBalance", [TREASURY, "0x" + parseEther("10").toString(16)]);
  const treasury = clients(rpcUrl, ANVIL_KEYS[0], ELYSIUM_TESTNET_ID).wallet;
  await sendAndLog(pub, "tCLOAK to Alice", treasury.writeContract({ address: TCLOAK, abi: ERC20, functionName: "transfer", args: [alice.account.address, 1_500_000n * 10n ** 18n], account: TREASURY }));
  // Alice's private account as the app opens it: this local vault as the launch vault, the bids contract on it
  const records = [];
  const priv = await GloamPrivate.unlock(alice.wallet, { ...cfg, launchVault: { pool: stack.pool, poolBlock }, whype: deployments[99801].whype, bids: BIDS, records: { load: () => records.slice(), save: (r) => records.splice(0, records.length, ...r) } });
  const A = priv.cores[0];
  await A.shield(alice.wallet, TCLOAK, 1_500_000n * 10n ** 18n);
  await A.shield(alice.wallet, zeroAddress, parseEther("1"));
  await A.sync();
  assert(sum(await A.balances(), TCLOAK) === 1_500_000n * 10n ** 18n, "Alice holds 1.5M tCLOAK privately");

  // the creator makes a premium drop through the SDK: 3 NFTs, floor 0.01 HYPE
  const creator = new CloakDrops(pub, creatorC.wallet, deployments[99801].dropFactory, 0n, undefined, premiumFactory);
  const { drop } = await creator.create({ premium: true, name: "Premium Drop", symbol: "PDROP", baseURI: "ipfs://premium-test/", supply: 3, floor: parseEther("0.01"), biddingSecs: 90, revealSecs: 60 });
  console.log("  drop", drop);
  let s = await creator.get(drop);
  assert(s.holder && s.holder.boostBps === 1500 && s.holder.threshold === 10n ** 24n && s.holder.gate.toLowerCase() === gate.toLowerCase(), "the drop reads as premium: 15% for 1M tCLOAK, on the funds gate");
  assert((await creator.list()).some((d) => d.toLowerCase() === drop.toLowerCase()), "the premium drop is listed with the others");
  await waitChainTime(Number(s.gtdEnd));

  // Carol holds nothing: a holder bid from her wallet is refused
  const carolDrops = new CloakDrops(pub, carol.wallet, deployments[99801].dropFactory, 0n, undefined, premiumFactory);
  let refused = null;
  try {
    await carolDrops.bidAsHolder(drop, { price: parseEther("0.05"), quantity: 1 });
  } catch (e) {
    refused = e;
  }
  assert(refused && /not a holder/.test(String(refused.shortMessage ?? refused.message)), "a wallet outside the holder gate can't place a holder bid");

  // Alice: 2 at 0.02 HYPE as a holder, from a one-time bid account that proves her holding for itself only
  const price = parseEther("0.02");
  const hypeBefore = sum(await A.balances(), zeroAddress);
  const placed = await priv.bidDropPrivately(drop, { price, quantity: 2, nftTo: fresh, holder: true, prover: fundsProver });
  const gateTx = await pub.getTransaction({ hash: placed.gateTx });
  assert(gateTx.from.toLowerCase() === relayer.account.address.toLowerCase(), "the holding proof was sent by the relay, not by a wallet of Alice's");
  const b0 = await pub.readContract({ address: drop, abi: premiumDropAbi, functionName: "getBid", args: [0n] });
  assert(b0.holder && b0.bidder.toLowerCase() === placed.bidAccount.toLowerCase(), "the drop's bid 0 is a holder bid from the one-time bid account");
  assert(priv.dropBids(drop).length === 1, "the bid is kept on this device to finish later");
  assert((await priv.finishPending()).done.length === 0, "nothing to finish while bidding is open");

  // Bob: 2 at 0.022 HYPE, public, from his wallet
  const bobDrops = new CloakDrops(pub, bob.wallet, deployments[99801].dropFactory, 0n, undefined, premiumFactory);
  await bobDrops.bid(drop, { price: parseEther("0.022"), quantity: 2 });

  // the keeper's part: open, settle
  s = await creator.get(drop);
  await waitChainTime(Number(s.commitEnd));
  while (Date.now() / 1000 < drandRoundTime(s.tlockRound) + 1) await sleep(500);
  const opened = await creator.revealAll(drop);
  console.log("  opened", opened);
  await mine();
  s = await creator.get(drop);
  if (!s.settled) {
    if (s.phase === "reveal") await waitChainTime(Number(s.revealEnd));
    await mine();
    await creator.settle(drop);
  }
  s = await creator.get(drop);
  const bids = await creator.bids(drop);
  const [hb, pb] = [bids.find((b) => b.id === 0n), bids.find((b) => b.id === 1n)];
  assert(hb.holder === true && !pb.holder, "the holder's bid stayed a holder bid once opened (her notes unspent), Bob's is public");
  const holderPrice = await pub.readContract({ address: drop, abi: premiumDropAbi, functionName: "holderUnitPrice" });
  console.log(`  a holder pays ${Number(holderPrice) / 1e18} HYPE per NFT, a public bid ${Number(pb.paid) / pb.nfts / 1e18}`);
  assert(hb.nfts === 2, `the holder bid (0.02, ranked as 0.023) wins both its NFTs ahead of Bob's 0.022 (got ${hb.nfts})`);
  assert(pb.nfts === 1, `Bob's public bid fills the last one (got ${pb.nfts})`);
  assert(hb.paid === 2n * holderPrice && holderPrice < parseEther("0.022") && holderPrice >= (parseEther("0.022") * 10_000n) / 11_500n, "the holder pays the clearing price less 15% per NFT");
  assert(s.holder.price === holderPrice, "CloakDrops.get() shows the holder price once settled");

  // Bob claims his own; Alice's app finishes hers on its next open: claim, NFTs to her wallet, refund back as a note
  await bobDrops.claim(drop, 1n);
  const fin = await priv.finishPending();
  assert(fin.done.length === 1 && fin.errors.length === 0, `the app finished the drop bid (${fin.done[0]?.outcome ?? JSON.stringify(fin.errors)})`);
  const owned = await pub.readContract({ address: drop, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [fresh] });
  assert(owned === 2n, "both NFTs are in the wallet Alice named");
  await A.sync();
  const bal = await A.balances();
  const spent = hypeBefore - sum(bal, zeroAddress);
  console.log(`  Alice's private HYPE went down by ${Number(spent) / 1e18} (2 NFTs at ${Number(holderPrice) / 1e18} plus the vault's fee on the deposit)`);
  assert(spent > 2n * holderPrice && spent < 2n * holderPrice + parseEther("0.001"), "the refund is back in her private balance: she paid the holder price and the vault's fee, nothing more");
  assert(sum(bal, TCLOAK) === 1_500_000n * 10n ** 18n, "her tCLOAK never moved: the proof only showed it was there");
  assert(records.length === 0 && (await priv.finishPending()).done.length === 0, "the record is gone, and a second open does nothing");

  writeMeasurements("part24-premium-drop", { drop: "CloakDropPremium from CloakPremiumDropFactory (on a fork of testnet)", ...timings, wallMs: Math.round(performance.now() - t0) });
  console.log(`\nPart 24 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  L.stop();
}
process.exit(0);
