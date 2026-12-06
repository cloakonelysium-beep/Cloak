// Part 33: payment links v2 (docs/specs/PAYMENT-LINKS-V2.md): the link names its notes, so opening it is one read of
// the vault per share (isSpent, commitmentSeen) instead of a search, and claiming reads only the vault's tree.
// Anvil (chain 99801), Gloam's final keys, through the relay.
//   1. A locked red envelope: 3 shares of 0.2 HYPE, each share's note secret worked out from the link's seed and passcode.
//   2. Opened: a wrong answer refused on the device, the right one in another spelling; every share "waiting", read in
//      one round, timed.
//   3. One share to a wallet that never held gas, one into Bob's private balance, raced (the second claim of a share
//      fails, nothing moves twice), the sender takes the last one back. The link then reads "spent" everywhere.
//   4. A link nobody has paid yet reads "unfunded"; paying a share twice is refused by the vault.
//
//   node e2e-gloam/part33-links-v2.mjs
import { parseEther } from "viem";
import { GloamPrivate, WrongPasscodeError, buildClaimLinkV2, linkV2Base, linkV2Check, linkV2Keys, linkV2Notes, linkV2State, newLinkSeed, openLinkV2, parseClaimLink } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createGloamLoop } from "../services/keeper/gloamLoop.mjs";
import { deployCloakGloam } from "./stack.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, assert, clients, finalProver, rejects, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const t0 = performance.now();
const anvil = await startAnvil({ port: 8563 });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const [dep, alice, bob, keeper] = [who(0), who(1), who(2), who(8)];
const pub = dep.pub;
const timings = {};
try {
  console.log("Part 33 on anvil (chain 99801): payment links v2");
  const warp = async (s) => (await rpc(rpcUrl, "evm_increaseTime", [s]), await rpc(rpcUrl, "evm_mine"));
  const { contracts: c, block } = await deployCloakGloam({ me: dep, rpcUrl, pk: ANVIL_KEYS[0], warp });
  const relay = createGloamRelay({ publicClient: pub, walletClient: keeper.wallet, vault: c.gloamVault, launchVault: c.launchVault, memoBoard: c.memoBoard, hourlySpendWei: parseEther("1") });
  await createGloamLoop({ publicClient: pub, account: keeper.account, send: async (x) => (await sendAndLog(pub, x.functionName, keeper.wallet.writeContract(x))).transactionHash, launchVault: c.launchVault }).tick();
  const provers = { shield: await finalProver("shield"), transfer: await finalProver("transfer"), unshield: await finalProver("unshield") };
  const cfg = {
    publicClient: pub,
    chainId: ELYSIUM_TESTNET_ID,
    gloamVault: { pool: c.gloamVault, poolBlock: block },
    launchVault: { pool: c.launchVault, poolBlock: block },
    payMemo: c.memoBoard,
    provers,
    submit: (call) => relay({ kind: call.kind, to: call.to, data: call.data }),
    whype: c.whypeStandIn,
  };
  const A = await GloamPrivate.unlock(alice.wallet, cfg);
  const B = await GloamPrivate.unlock(bob.wallet, cfg);
  await A.loadMarkets();
  await B.loadMarkets();
  const H = A.hypeMarket.pool;
  const asset = A.assetOf(H);
  await A.shieldHype(alice.wallet, parseEther("2"));
  // the vault that took the HYPE: Gloam's on the site; on this local stack Gloam's vault doesn't list HYPE, so the
  // launch vault. A v2 link's code takes the vault as a setting, so the test runs on whichever holds it
  let V;
  for (const x of A.cores) if ((await x.sync(), x.ownNotes(asset).length)) V = x.config.pool;
  const coreOf = (p) => p.cores.find((x) => x.config.pool.toLowerCase() === V.toLowerCase());
  console.log(`  the link's vault on this stack: ${V}`);

  // ── 1. the Links page: a locked red envelope, 3 shares of 0.2 HYPE ─────────────────────────────────────────
  const seed = newLinkSeed();
  const code = "Elysium";
  const base = await linkV2Base(seed, code);
  const each = parseEther("0.2");
  const notes = await linkV2Notes(base, 3, each, asset);
  for (const n of notes) await coreOf(A).payToSecret(asset, each, n.secret);
  const url = buildClaimLinkV2({ secret: seed, block: await pub.getBlockNumber(), token: "HYPE", each, shares: 3, locked: true, hint: "Where does Cloak live?", check: linkV2Check(base), message: "Red envelope" }, "https://cloak.example");
  assert(/#v[0-9A-Za-z]+$/.test(url), `a v2 link, letters and digits only (${url.length - url.indexOf("#") - 1} characters after the #)`);

  // ── 2. the Claim page: open it ─────────────────────────────────────────────────────────────────────────────
  const link = parseClaimLink(url);
  let wrong = null;
  await openLinkV2(link, "mars").catch((e) => (wrong = e));
  assert(wrong instanceof WrongPasscodeError, "a wrong answer is refused on the claimer's device");
  const t = performance.now();
  const opened = await linkV2Notes(await openLinkV2(link, "  ELYSIUM "), link.shares, link.each, asset);
  const state = await linkV2State(pub, V, opened);
  timings.openMs = Math.round(performance.now() - t);
  assert(state.every((s) => s === "waiting"), `opened with the answer in another spelling: 3 shares waiting, read in ${timings.openMs} ms (a passcode's scrypt included)`);

  // ── 3. claims ─────────────────────────────────────────────────────────────────────────────────────────────
  // the claimer's throwaway account: no history is read, it only spends the shares it's given
  const L = coreOf(new GloamPrivate({ gloamVault: { pool: V, poolBlock: block }, publicClient: pub, chainId: cfg.chainId, payMemo: cfg.payMemo, provers, submit: cfg.submit, whype: cfg.whype, spendReceived: true }, linkV2Keys(base)));
  const fresh = who(9).account.address;
  const before = await pub.getBalance({ address: fresh });
  let tc = performance.now();
  await L.spendBearer(opened[0], fresh);
  timings.claimToWalletMs = Math.round(performance.now() - tc);
  assert((await pub.getBalance({ address: fresh })) - before === parseEther("0.199"), `one share to a wallet that never held gas: 0.199 HYPE (0.2 less the vault's 0.5%), in ${timings.claimToWalletMs} ms`);
  await rejects(L.spendBearer(opened[0], fresh), "the same share claimed again: refused, nothing moves twice");
  tc = performance.now();
  await L.spendBearer(opened[1], GloamPrivate.tagOf(await B.address()));
  timings.claimToPrivateMs = Math.round(performance.now() - tc);
  assert((await B.balance(H)) === each, `the second share into Bob's private balance, in ${timings.claimToPrivateMs} ms`);
  assert((await linkV2State(pub, V, opened)).join() === "spent,spent,waiting", "the link now reads: 2 of 3 claimed, 1 waiting");
  // the sender takes the last share back into her own balance
  const a0 = await A.balance(H);
  await coreOf(A).spendBearer(notes[2], GloamPrivate.tagOf(await A.address()));
  assert((await A.balance(H)) - a0 === each, "the sender took the last share back");
  assert((await linkV2State(pub, V, opened)).every((s) => s === "spent"), "every share now reads spent: \"already claimed\" in one read");

  // ── 4. a link nobody has paid, and a share paid twice ───────────────────────────────────────────────────────
  const unpaid = await linkV2Notes(await linkV2Base(newLinkSeed()), 2, each, asset);
  assert((await linkV2State(pub, V, unpaid)).every((s) => s === "unfunded"), "a link nobody has paid yet reads unfunded");
  const once = await linkV2Notes(await linkV2Base(newLinkSeed()), 1, each, asset);
  await coreOf(A).payToSecret(asset, each, once[0].secret);
  await rejects(coreOf(A).payToSecret(asset, each, once[0].secret), "paying the same share twice is refused by the vault (it has seen that commitment)");

  writeMeasurements("part33-links-v2", { ...timings, seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 33 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
