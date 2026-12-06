// Part 25: $CLOAK as a private asset, on a fork of Elysium testnet with the live contracts. Executes tCLOAK's queued
// listing in Cloak's test vault (3 days on, as the main wallet: anvil impersonates it, no key), then runs what the app
// does once it sees the listing: hold tCLOAK privately, send it to a cloak: address, pay a CLOAK request link, send and
// claim a CLOAK claim link to a wallet, and buy tCLOAK privately with HYPE through the live router and tCLOAK's plain
// HYPE pool.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part25-cloak-asset.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { GloamPrivate, buildRequestLink, deployments, gloamLinkAddress, gloamLinkKeys, newLinkSecret, parseRequestLink, walletCoreSubmitter } from "@cloakely/sdk";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, REPO, assert, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const G = D.gloam;
const T = JSON.parse(readFileSync(join(REPO, "deployments/elysium-testnet-token.json"), "utf8"));
const TCLOAK = D.cloak.token;
const OWNER = T.listing ? "0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6" : null;
const ERC20 = parseAbi(["function transfer(address to, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);
const GUARD = parseAbi(["function executeChange(bytes call)"]);
const ONE = 10n ** 18n;

const t0 = performance.now();
const anvil = await startAnvil({ port: 8599, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [alice, bob, carol, relayer] = [who(1), who(2), who(3), who(7)];
const pub = alice.pub;
const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
const submit = walletCoreSubmitter(pub, relayer.wallet);
const block = G.block;
const cfgFor = (records) => ({
  publicClient: pub,
  chainId: ELYSIUM_TESTNET_ID,
  gloamVault: { pool: G.gloamVault, poolBlock: block },
  launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock ?? block },
  ecosystemVault: G.ecosystemVault ? { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock ?? block } : undefined,
  payMemo: G.memoBoard,
  provers,
  submit,
  whype: D.whype,
  router: G.router,
  poolManager: D.poolManager,
  receive: G.receive,
  logChunk: 1_000_000n,
  ...(records ? { records } : {}),
});
// what the app adds once cloakAssetReady() sees the listing (apps/web/src/cloakAsset.ts)
const cloakAsset = { symbol: "tCLOAK", token: TCLOAK, decimals: 18, pool: { fee: D.cloak.pool.fee, tickSpacing: D.cloak.pool.tickSpacing } };
const out = {};

try {
  console.log("Part 25 on a fork of Elysium testnet: tCLOAK listed, then held, sent, paid by link and bought privately");
  const [, before] = await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [TCLOAK] });
  if (before === 0n) {
    // 1. the listing, as the main wallet will execute it after Dec 6
    await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
    await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
    const now = Number((await pub.getBlock()).timestamp);
    if (now <= T.listing.executableAfter) {
      await rpc(rpcUrl, "evm_increaseTime", [T.listing.executableAfter - now + 1]);
      await rpc(rpcUrl, "evm_mine");
    }
    await sendAndLog(pub, "execute tCLOAK's listing", alice.wallet.writeContract({ address: T.listing.guard, abi: GUARD, functionName: "executeChange", args: [T.listing.call], account: OWNER }));
  } else console.log("  tCLOAK is already listed on testnet: skipping the listing step");
  const [per, total] = await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [TCLOAK] });
  assert(total > 0n, `tCLOAK is listed in the test vault (${formatEther(per)} per deposit, ${formatEther(total)} in all): the app's check turns it on`);

  // 2. Alice gets 3M tCLOAK and shields 2.5M (one deposit at the cap), with some HYPE
  await rpc(rpcUrl, "anvil_impersonateAccount", [OWNER]);
  await rpc(rpcUrl, "anvil_setBalance", [OWNER, "0x" + parseEther("100").toString(16)]);
  await sendAndLog(pub, "tCLOAK to Alice", alice.wallet.writeContract({ address: TCLOAK, abi: ERC20, functionName: "transfer", args: [alice.account.address, 3_000_000n * ONE], account: OWNER }));
  let saved = [];
  const A = await GloamPrivate.unlock(alice.wallet, cfgFor({ load: () => saved, save: (x) => (saved = x) }));
  await A.loadMarkets();
  const m = A.addAsset(cloakAsset);
  assert(!!m.hypeKey, "the app lists tCLOAK as a private market with its plain HYPE pool");
  const gCore = A.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  const held = async (c, asset) => (await c.sync(), c.ownNotes(asset).reduce((a, n) => a + n.amount, 0n));
  await A.shieldHype(alice.wallet, parseEther("2"));
  await A.shieldToken(alice.wallet, TCLOAK, per);
  assert((await held(gCore, TCLOAK)) === per, `Alice holds ${formatEther(per)} tCLOAK privately in the test vault`);

  // 3. a private send to Bob's cloak: address
  const B = await GloamPrivate.unlock(bob.wallet, cfgFor());
  B.addAsset(cloakAsset);
  const bobAddr = await B.address();
  await A.send(TCLOAK, bobAddr, 1000n * ONE);
  const bCore = B.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  assert((await held(bCore, TCLOAK)) === 1000n * ONE, "Bob received 1,000 tCLOAK at his cloak: address");

  // 4. a CLOAK request link from Bob, paid by Alice from her private balance
  const req = parseRequestLink(buildRequestLink({ to: bobAddr, token: "CLOAK", amount: "500", note: "Invoice 7" }));
  assert(req.token === "CLOAK" && req.amount === "500", "a CLOAK request link round-trips");
  await A.send(TCLOAK, req.to, 500n * ONE);
  assert((await held(bCore, TCLOAK)) === 1500n * ONE, "Bob's request was paid: 1,500 tCLOAK now");

  // 5. a CLOAK claim link: Alice funds the link's account, Carol claims it to her wallet
  const secret = newLinkSecret();
  const keys = await gloamLinkKeys(secret);
  await A.send(TCLOAK, gloamLinkAddress(keys), 2000n * ONE);
  const link = new GloamPrivate({ ...cfgFor(), spendReceived: true }, keys);
  await link.loadMarkets();
  link.addAsset(cloakAsset);
  const r = await link.sweep(TCLOAK, carol.account.address);
  await pub.waitForTransactionReceipt({ hash: r.txHash });
  const carolGot = await pub.readContract({ address: TCLOAK, abi: ERC20, functionName: "balanceOf", args: [carol.account.address] });
  assert(carolGot >= 1990n * ONE && carolGot <= 2000n * ONE, `Carol claimed the link to her wallet: ${formatEther(carolGot)} tCLOAK (2,000 less the vault's fee)`);
  out.linkClaimed = formatEther(carolGot);

  // 6. buy tCLOAK privately with HYPE through the live router and tCLOAK's HYPE pool
  const c0 = await held(gCore, TCLOAK);
  const q = await A.quoteTrade(D.whype, TCLOAK, parseEther("0.0995"));
  const t = await A.trade(D.whype, TCLOAK, parseEther("0.1"));
  const c1 = await held(gCore, TCLOAK);
  assert(c1 - c0 === t.amountOut && t.amountOut > 0n, `0.1 HYPE bought ${formatEther(t.amountOut)} tCLOAK privately (quoted ${formatEther(q)})`);
  // and back
  const h0 = await held(gCore, zeroAddress);
  const s = await A.trade(TCLOAK, D.whype, t.amountOut / 2n);
  assert((await held(gCore, zeroAddress)) === h0 + s.amountOut && s.amountOut > 0n, `half of it sold back for ${formatEther(s.amountOut)} HYPE`);
  out.bought = formatEther(t.amountOut);
  out.soldBack = formatEther(s.amountOut);

  writeMeasurements("part25-cloak-asset", { ...out, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 25 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
