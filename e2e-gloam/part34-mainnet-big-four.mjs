// Part 34: $CLOAK and KNTQ as private assets on a fork of Elysium MAINNET, with Gloam's real vault (which lists both),
// Gloam's final keys and the app's own code paths (docs/specs/BIG-FOUR.md). Nothing is sent to mainnet: anvil forks it,
// and holders' tokens are moved by impersonation on the fork only.
//   For each of $CLOAK and KNTQ: shield within the vault's caps (read from the chain), a private send to a cloak:
//   address, a request link paid privately, and a claim link claimed to a fresh wallet. KNTQ also trades privately
//   through its plain HYPE pool. $CLOAK isn't swapped: its pool is behind Montra's hook (router V5, not on mainnet).
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part34-mainnet-big-four.mjs
//   CLAIMS=8 repeats each claim link 8 times; TRACE=1 prints a reverted claim's trace (cast run)
import { formatEther, parseAbi, parseAbiItem, parseEther, zeroAddress } from "viem";
import { GloamPrivate, LINK_TOKENS, buildRequestLink, deployments, gloamLinkAddress, gloamLinkKeys, newLinkSecret, parseRequestLink, walletCoreSubmitter } from "@cloakely/sdk";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ANVIL_KEYS, assert, clients, finalProver, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const MAINNET = 99901;
const RPC = process.env.RPC_URL ?? "https://rpc.elysium.kinetiq.xyz";
const D = deployments[MAINNET];
const G = D.gloam;
const CLOAK = D.cloak.token;
const KNTQ = D.assets.find((a) => a.symbol === "KNTQ");
const ERC20 = parseAbi(["function transfer(address to, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const LIMIT = parseAbi(["function depositLimit(address) view returns (uint128 perDeposit, uint128 total)"]);
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const ONE = 10n ** 18n;

const t0 = performance.now();
const anvil = await startAnvil({ port: 8731, forkUrl: RPC, chainId: MAINNET });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], MAINNET);
const [alice, bob, carol, relayer] = [who(1), who(2), who(3), who(7)];
const pub = alice.pub;
const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
const submit = walletCoreSubmitter(pub, relayer.wallet);
const cfg = (extra = {}) => ({
  publicClient: pub,
  chainId: MAINNET,
  gloamVault: { pool: G.gloamVault, poolBlock: G.block },
  launchVault: { pool: G.launchVault, poolBlock: G.launchVaultBlock ?? G.block },
  ecosystemVault: G.ecosystemVault ? { pool: G.ecosystemVault, poolBlock: G.ecosystemVaultBlock ?? G.block } : undefined,
  payMemo: G.memoBoard,
  provers,
  submit,
  whype: D.whype,
  router: G.router,
  poolManager: D.poolManager,
  receive: G.receive,
  logChunk: 50_000n,
  ...extra,
});
// what the app adds: $CLOAK with no swap route (hooked pool, apps/web/src/cloakAsset.ts); KNTQ from the record
const cloakAsset = { symbol: "CLOAK", token: CLOAK, decimals: 18 };
const out = {};

/** A wallet on the fork that holds at least `min` of `token`: a recent recipient, impersonated (fork only). */
async function holderOf(token, min) {
  const head = await pub.getBlockNumber();
  for (let to = head; to > head - 2_000_000n; to -= 50_000n) {
    const logs = await pub.getLogs({ address: token, event: TRANSFER, fromBlock: to - 49_999n, toBlock: to }).catch(() => []);
    for (const l of logs.reverse()) {
      const a = l.args.to;
      if (a.toLowerCase() === G.gloamVault.toLowerCase() || ((await pub.getCode({ address: a })) ?? "0x") !== "0x") continue;
      if ((await pub.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [a] })) >= min) return a;
    }
  }
  throw new Error(`no holder of ${token} with enough found`);
}
async function fund(token, amount, to) {
  const h = await holderOf(token, amount);
  await rpc(rpcUrl, "anvil_impersonateAccount", [h]);
  await rpc(rpcUrl, "anvil_setBalance", [h, "0x" + parseEther("10").toString(16)]);
  await sendAndLog(pub, `move ${formatEther(amount)} to the test wallet (fork only)`, alice.wallet.writeContract({ address: token, abi: ERC20, functionName: "transfer", args: [to, amount], account: h }));
}

try {
  console.log("Part 34 on a fork of Elysium mainnet: $CLOAK and KNTQ in Gloam's vault");
  assert(LINK_TOKENS.includes("CLOAK") && LINK_TOKENS.includes("KNTQ"), "the SDK's link tokens include $CLOAK and KNTQ");
  const A = await GloamPrivate.unlock(alice.wallet, cfg());
  await A.loadMarkets();
  // what the app does at startup: every asset in the record (USDC, KNTQ with its plain HYPE pool), then $CLOAK
  for (const a of D.assets) A.addAsset(a);
  A.addAsset(cloakAsset);
  const B = await GloamPrivate.unlock(bob.wallet, cfg());
  await B.loadMarkets();
  for (const a of D.assets) B.addAsset(a);
  B.addAsset(cloakAsset);
  const gOf = (p) => p.cores.find((c) => c.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  const once = async (p, asset) => (await gOf(p).sync(), gOf(p).ownNotes(asset).reduce((a, n) => a + n.amount, 0n));
  // a fresh read of the vault's history can trail the fork's head by a moment: read until it settles
  const held = async (p, asset, want) => {
    let v = await once(p, asset);
    for (let i = 0; want !== undefined && v !== want && i < 5; i++) v = (await new Promise((r) => setTimeout(r, 2000)), await once(p, asset));
    return v;
  };
  const bobAddr = await B.address();
  await A.shieldHype(alice.wallet, parseEther("1"));

  for (const [sym, token, unit] of [["CLOAK", CLOAK, 1000n * ONE], ["KNTQ", KNTQ.token, ONE]]) {
    const [per, total] = await pub.readContract({ address: G.gloamVault, abi: LIMIT, functionName: "depositLimit", args: [token] });
    assert(total > 0n, `${sym} is listed in Gloam's vault on mainnet (${formatEther(per)} per deposit, ${formatEther(total)} in all)`);
    const caps = await A.depositCaps(token);
    assert(caps.perDeposit === per && caps.left > 0n && caps.left <= total, `the shield form's cap line reads ${formatEther(caps.perDeposit)} per deposit, room for ${formatEther(caps.left)}`);
    const amt = (4n + 2n * BigInt(process.env.CLAIMS ?? 1)) * unit + 4n * unit;
    await fund(token, amt, alice.account.address);
    await A.shieldToken(alice.wallet, token, amt);
    assert((await held(A, token, amt)) === amt, `Alice holds ${formatEther(amt)} ${sym} privately`);

    // a private send to Bob's cloak: address
    await A.send(token, bobAddr, unit);
    assert((await held(B, token, unit)) === unit, `Bob received ${formatEther(unit)} ${sym} at his cloak: address`);

    // a request link from Bob, paid privately
    const req = parseRequestLink(buildRequestLink({ to: bobAddr, token: sym, amount: formatEther(unit), note: "Invoice" }));
    assert(req.token === sym, `a ${sym} request link round-trips`);
    await A.send(token, req.to, unit);
    assert((await held(B, token, 2n * unit)) === 2n * unit, `Bob's ${sym} request was paid`);

    // a claim link, claimed to a fresh wallet (CLAIMS=n repeats it, to catch a rare failure)
    for (let k = 0; k < Number(process.env.CLAIMS ?? 1); k++) {
    const carol = { account: privateKeyToAccount(generatePrivateKey()) };
    const keys = await gloamLinkKeys(newLinkSecret());
    await A.send(token, gloamLinkAddress(keys), 2n * unit);
    const link = new GloamPrivate({ ...cfg(), spendReceived: true }, keys);
    await link.loadMarkets();
    for (const a of D.assets) link.addAsset(a);
    link.addAsset(cloakAsset);
    const r = await link.sweep(token, carol.account.address).catch(async (e) => {
      const h = /0x[0-9a-f]{64}/.exec(String(e.message))?.[0];
      if (h && process.env.TRACE) {
        const { execSync } = await import("node:child_process");
        console.log(execSync(`cast run ${h} --rpc-url ${rpcUrl} 2>&1 | tail -25`).toString());
      }
      throw e;
    });
    await pub.waitForTransactionReceipt({ hash: r.txHash });
    const got = await pub.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [carol.account.address] });
    assert(got > 0n && got <= 2n * unit && got >= (2n * unit * 99n) / 100n, `a fresh wallet claimed a ${sym} link: ${formatEther(got)} (less the vault's fee)`);
    }

  }

  // KNTQ trades privately through its plain HYPE pool; $CLOAK's pool is hooked (router V5), so it has no route yet
  const k0 = await held(A, KNTQ.token);
  const t = await A.trade(A.hypeMarket.token, KNTQ.token, parseEther("0.05"));
  assert(t.amountOut > 0n && (await held(A, KNTQ.token, k0 + t.amountOut)) === k0 + t.amountOut, `0.05 HYPE bought ${formatEther(t.amountOut)} KNTQ privately`);
  let refused = false;
  await A.quoteTrade(A.hypeMarket.token, CLOAK, parseEther("0.01")).catch(() => (refused = true));
  assert(refused, "a private $CLOAK swap has no route on mainnet yet (Montra's hook needs router V5), so the app doesn't offer one");
  out.kntqBought = formatEther(t.amountOut);

  writeMeasurements("part34-mainnet-big-four", { ...out, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 34 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
