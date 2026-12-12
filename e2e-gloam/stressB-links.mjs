// Run B, part 1 (Dec 6): payment links v2 under load, on a local fork of live Elysium testnet: Cloak's real test vault,
// its real tree and keys, real proofs, the keeper's relay run locally against the fork. Nothing is sent to a live chain.
//   - N senders at once, each a red envelope of SHARES shares (HYPE, some in tCLOAK), half of them locked;
//   - wrong passcodes refused on the device, right ones in another spelling accepted;
//   - two claimers race over every link's shares, and the sender races them to take the last one back;
//   - every share pays out exactly once, and every balance reconciles to the wei;
//   - links nobody paid read "unfunded"; a share paid twice is refused.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/stressB-links.mjs
import { formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { GloamPrivate, WrongPasscodeError, buildClaimLinkV2, linkV2Base, linkV2Check, linkV2Keys, linkV2Notes, linkV2State, newLinkSeed, openLinkV2, parseClaimLink } from "@cloakely/sdk";
import { ELYSIUM_TESTNET_ID } from "./lib.mjs";
import { G, TCLOAK, same, app, check, getProvers, giveTcloak, ms, person, relayFor, results, startFork } from "./stressB-common.mjs";

const N = Number(process.env.SENDERS ?? 10);
const SHARES = 3;
const t0 = performance.now();
const fork = await startFork(Number(process.env.STRESS_PORT ?? 8750));
const { rpcUrl } = fork;
const timings = {};
try {
  console.log(`Run B links: ${N} senders, ${SHARES} shares each, on a fork of Elysium testnet`);
  const { keeper, relay } = relayFor(rpcUrl);
  const pub = keeper.pub;
  const V = G.gloamVault; // the test vault lists HYPE, USDC and tCLOAK: every link lives there
  const senders = await Promise.all(Array.from({ length: N }, (_, i) => person(rpcUrl, `sender-${i}`)));
  // a third of the senders use tCLOAK, the rest HYPE
  const plan = senders.map((s, i) => ({ s, i, token: i % 3 === 2 ? TCLOAK : zeroAddress, each: i % 3 === 2 ? parseEther("1000") : parseEther("0.1") + BigInt(i) * 10n ** 15n, locked: i % 2 === 1, code: `Elysium ${i}` }));
  for (const p of plan) if (p.token === TCLOAK) await giveTcloak(rpcUrl, pub, p.s.account.address, p.each * BigInt(SHARES) * 2n);
  let t = performance.now();
  const apps = [];
  for (const p of plan) apps.push(await app(pub, p.s.wallet, relay)); // one at a time: each reads the vault's history once
  timings.unlockAndHistoryMs = ms(t);
  console.log(`  ${N} accounts ready in ${Math.round(timings.unlockAndHistoryMs / 1000)} s`);

  // 1. everyone shields at once
  t = performance.now();
  await Promise.all(plan.map((p, k) => (p.token === zeroAddress ? apps[k].shieldHype(p.s.wallet, parseEther("1")) : apps[k].shieldToken(p.s.wallet, TCLOAK, p.each * BigInt(SHARES) * 2n))));
  timings.shieldsMs = ms(t);
  const core = (A) => A.cores.find((c) => c.config.pool.toLowerCase() === V.toLowerCase());
  for (const [k, p] of plan.entries()) await core(apps[k]).sync();
  check(`${N} shields at once`, true, `${Math.round(timings.shieldsMs / 1000)} s`);

  // 2. everyone makes a red envelope at once (each sender's shares one after another: one note pays each share)
  t = performance.now();
  const links = await Promise.all(
    plan.map(async (p, k) => {
      const seed = newLinkSeed();
      const base = await linkV2Base(seed, p.locked ? p.code : undefined);
      const asset = apps[k].assetOf(p.token === zeroAddress ? apps[k].hypeMarket.pool : p.token);
      const notes = await linkV2Notes(base, SHARES, p.each, asset);
      for (const n of notes) await core(apps[k]).payToSecret(asset, p.each, n.secret);
      const url = buildClaimLinkV2({ secret: seed, block: await pub.getBlockNumber(), token: p.token === zeroAddress ? "HYPE" : "CLOAK", each: p.each, shares: SHARES, locked: p.locked, hint: p.locked ? "Where?" : undefined, check: p.locked ? linkV2Check(base) : undefined, message: `envelope ${p.i}` }, "https://testnet.oncloak.xyz");
      return { ...p, k, url, notes, asset };
    }),
  );
  timings.fundMs = ms(t);
  check(`${N * SHARES} shares funded by ${N} senders at once`, true, `${Math.round(timings.fundMs / 1000)} s`);

  // 3. open every link: wrong codes refused on the device, right ones in another spelling accepted, all shares waiting
  t = performance.now();
  let wrongRefused = 0;
  const opened = await Promise.all(
    links.map(async (l) => {
      const link = parseClaimLink(l.url);
      if (l.locked) {
        const e = await openLinkV2(link, "mars").catch((x) => x);
        if (e instanceof WrongPasscodeError) wrongRefused++;
      }
      const base = await openLinkV2(link, l.locked ? `  ${l.code.toUpperCase()} ` : undefined);
      const notes = await linkV2Notes(base, link.shares, link.each, l.asset);
      return { l, base, notes, state: await linkV2State(pub, V, notes) };
    }),
  );
  timings.openAllMs = ms(t);
  const lockedCount = links.filter((l) => l.locked).length;
  check("wrong passcodes refused on the device", wrongRefused === lockedCount, `${wrongRefused}/${lockedCount}`);
  check("every link opens with its code in another spelling, every share waiting", opened.every((o) => o.state.every((s) => s === "waiting")), `${N} links read in ${timings.openAllMs} ms together`);

  // 4. the race: two claimers per link over every share, and the sender taking the last share back at the same moment
  const claimers = await Promise.all([person(rpcUrl, "claimer-wallet", "0"), person(rpcUrl, "claimer-private")]);
  const B = await app(pub, claimers[1].wallet, relay);
  const bTag = GloamPrivate.tagOf(await B.address());
  const walletBefore = { hype: await pub.getBalance({ address: claimers[0].account.address }), cloak: await pub.readContract({ address: TCLOAK, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }], functionName: "balanceOf", args: [claimers[0].account.address] }) };
  const bBefore = { hype: await B.balance(B.hypeMarket.pool), cloak: await B.balance(TCLOAK) };
  const sendersBefore = await Promise.all(links.map(async (l) => (await core(apps[l.k]).sync(), core(apps[l.k]).ownNotes(l.asset).reduce((a, n) => a + n.amount, 0n))));
  const raceFrom = await pub.getBlockNumber();
  const wins = []; // { link, share, who }: what each person's app reported
  let lost = 0;
  const why = new Map();
  const note = (e) => { const m = String(e?.shortMessage ?? e?.message ?? e).replace(/0x[0-9a-f]{8,}/gi, "0x…").slice(0, 90); why.set(m, (why.get(m) ?? 0) + 1); };
  t = performance.now();
  const claimAll = async (o, who, to) => {
    const L = new GloamPrivate({ gloamVault: { pool: V, poolBlock: G.block }, publicClient: pub, chainId: ELYSIUM_TESTNET_ID, payMemo: G.memoBoard, provers: await getProvers(), submit: (c) => relay({ kind: c.kind, to: c.to, data: c.data }), whype: (await import("@cloakely/sdk")).deployments[ELYSIUM_TESTNET_ID].whype, spendReceived: true, logChunk: 2_000_000n }, linkV2Keys(o.base));
    const lc = L.cores[0];
    const order = who === "wallet" ? [0, 1, 2] : [2, 1, 0];
    for (const i of order) {
      try {
        await lc.spendBearer(o.notes[i], to);
        wins.push({ link: o.l.i, share: i, who });
      } catch (e) {
        lost++;
        note(e);
      }
    }
  };
  const takeBack = async (o) => {
    try {
      await core(apps[o.l.k]).spendBearer(o.l.notes[SHARES - 1], GloamPrivate.tagOf(await apps[o.l.k].address()));
      wins.push({ link: o.l.i, share: SHARES - 1, who: "sender" });
    } catch (e) {
      lost++;
      note(e);
    }
  };
  await Promise.all(opened.flatMap((o) => [claimAll(o, "wallet", claimers[0].account.address), claimAll(o, "private", bTag), takeBack(o)]));
  timings.raceMs = ms(t);
  // what really happened, from the vault's own events per share: exactly one spend each
  const EV = parseAbi(["event Transferred(bytes32 indexed nullifier, bytes32[2] newCommitments)", "event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);
  const hex = (x) => "0x" + x.toString(16).padStart(64, "0");
  const truth = [];
  let spendsPerShareOk = true;
  for (const o of opened) {
    for (const [i, n] of o.notes.entries()) {
      const [tr, un] = await Promise.all([
        pub.getContractEvents({ address: V, abi: EV, eventName: "Transferred", args: { nullifier: hex(n.nullifier) }, fromBlock: raceFrom }),
        pub.getContractEvents({ address: V, abi: EV, eventName: "Unshielded", args: { nullifier: hex(n.nullifier) }, fromBlock: raceFrom }),
      ]);
      if (tr.length + un.length !== 1) spendsPerShareOk = false;
      truth.push({ link: o.l.i, share: i, kind: un.length ? "wallet" : "transfer", to: un[0]?.args.to });
    }
  }
  const reported = new Map();
  for (const w of wins) reported.set(`${w.link}/${w.share}`, (reported.get(`${w.link}/${w.share}`) ?? 0) + 1);
  const falseWins = wins.length - truth.length;
  check(`every share spent exactly once on chain (${N * SHARES} shares, one Transferred or Unshielded each)`, spendsPerShareOk && truth.length === N * SHARES, `${Math.round(timings.raceMs / 1000)} s for the race`);
  check("a claimer who lost the race is told so (not \"claimed\")", falseWins === 0, `${wins.length} reported claims for ${N * SHARES} shares: ${falseWins} reported success but lost; ${lost} refused`);
  const states = await Promise.all(opened.map((o) => linkV2State(pub, V, o.notes)));
  check("every share now reads spent", states.every((s) => s.every((x) => x === "spent")));

  // 5. reconcile to the wei, from what landed: the wallet got each unshielded share less the vault's 0.5%; the shares
  // moved privately went in full to the private claimer or back to their sender, and nowhere else
  const fee = (x) => x - (x * 995n) / 1000n;
  const each = (t) => links[t.link].each;
  const isH = (t) => links[t.link].token === zeroAddress;
  const unsh = truth.filter((t) => t.kind === "wallet");
  check("every withdrawal went to the claimer's wallet", unsh.every((t) => same(t.to, claimers[0].account.address)));
  const walletHype = unsh.filter(isH).reduce((a, t) => a + each(t) - fee(each(t)), 0n);
  const walletCloak = unsh.filter((t) => !isH(t)).reduce((a, t) => a + each(t) - fee(each(t)), 0n);
  const bal = (a) => pub.readContract({ address: TCLOAK, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [a] });
  const gotHype = (await pub.getBalance({ address: claimers[0].account.address })) - walletBefore.hype;
  const gotCloak = (await bal(claimers[0].account.address)) - walletBefore.cloak;
  check("the gas-less wallet got exactly its shares less 0.5%, to the wei", gotHype === walletHype && gotCloak === walletCloak, `${unsh.length} shares: ${formatEther(gotHype)} HYPE, ${formatEther(gotCloak)} tCLOAK`);
  await B.syncAll();
  const bHype = (await B.balance(B.hypeMarket.pool)) - bBefore.hype;
  const bCloak = (await B.balance(TCLOAK)) - bBefore.cloak;
  let sHype = 0n, sCloak = 0n;
  for (const [j, l] of links.entries()) {
    await core(apps[l.k]).sync();
    const d = core(apps[l.k]).ownNotes(l.asset).reduce((a, n) => a + n.amount, 0n) - sendersBefore[j];
    if (l.token === zeroAddress) sHype += d; else sCloak += d;
  }
  const moved = truth.filter((t) => t.kind === "transfer");
  const movedHype = moved.filter(isH).reduce((a, t) => a + each(t), 0n);
  const movedCloak = moved.filter((t) => !isH(t)).reduce((a, t) => a + each(t), 0n);
  check("the shares moved privately add up to the wei: private claimer + senders' take-backs", bHype + sHype === movedHype && bCloak + sCloak === movedCloak, `claimer ${formatEther(bHype)} HYPE + ${formatEther(bCloak)} tCLOAK, senders back ${formatEther(sHype)} HYPE + ${formatEther(sCloak)} tCLOAK`);
  // 6. unfunded links, and a share paid twice
  const unpaid = await linkV2Notes(await linkV2Base(newLinkSeed()), 3, parseEther("0.1"), links[0].asset);
  check("a link nobody paid reads unfunded", (await linkV2State(pub, V, unpaid)).every((s) => s === "unfunded"));
  const once = await linkV2Notes(await linkV2Base(newLinkSeed()), 1, parseEther("0.05"), links[0].asset);
  await core(apps[0]).payToSecret(links[0].asset, parseEther("0.05"), once[0].secret);
  const twice = await core(apps[0]).payToSecret(links[0].asset, parseEther("0.05"), once[0].secret).then(() => false, () => true);
  check("paying the same share twice is refused by the vault", twice);

  timings.seconds = Math.round((performance.now() - t0) / 1000);
  console.log(JSON.stringify({ timings, wins: wins.length, lost, why: Object.fromEntries(why) }, null, 1));
} catch (e) {
  check("run finished", false, String(e?.shortMessage ?? e?.message ?? e).slice(0, 300));
} finally {
  fork.stop();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nRun B links: ${results.length - failed} of ${results.length} passed in ${Math.round((performance.now() - t0) / 1000)} s`);
  process.exit(failed ? 1 : 0);
}
