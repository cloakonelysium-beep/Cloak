// Private sends through Gloam's partner relay (services/keeper/gloamPartner.mjs), on a local copy of Elysium testnet with
// real post-quantum proofs. Gloam's relay doesn't run on Elysium testnet, so a small local server stands in for it: it
// takes the same body and sends it from a wallet of its own, in parts, as theirs does. Nothing here touches a live network.
//   1. a send, to another person's private balance goes out from the stand-in, and the money arrives;
//   2. a payment link is funded through it and claimed;
//   3. it refuses: the keeper sends it;
//   4. it sends but its answer is lost: the app sees it landed, nothing is sent twice;
//   5. no answer and nothing sent: the app says try again, a retry waits, and then the keeper sends it;
//   6. the month's gas is used up: the keeper sends it; and a restarted keeper counts the same month's use again.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/fork-partner-sends.mjs   # PART=1,2 for some of them, FORK_PORT to run two at once
import { createServer } from "node:http";
import { encodeFunctionData, formatEther, parseAbi, parseEther } from "viem";
import { GloamPrivate, deployments, gloamPqProvers, gloamRelaySubmitter, linkV2Base, linkV2Keys, linkV2Notes, linkV2State, newLinkSeed, privateConfigFor, walletCoreSubmitter } from "../packages/sdk/dist/index.js";
import { createGloamPartner, createSendBudget } from "../services/keeper/gloamPartner.mjs";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, assert, clients, startAnvil } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const G = D.gloam;
const B = G.baseline;
const HYPE = "0x0000000000000000000000000000000000000000";
const TRANSFER = parseAbi(["function transfer(bytes proof, bytes32 root, bytes32 nullifier, bytes32[2] newCommitments)"]);
const KEY = "gloam_test_standin0000000000000";
const t0 = performance.now();
const servers = [];
const listen = (handler) =>
  new Promise((done) => {
    const s = createServer(async (req, res) => {
      let body = "";
      for await (const c of req) body += c;
      const [status, json] = await handler(req, body ? JSON.parse(body) : null);
      if (status === 0) return req.socket.destroy(); // the answer is lost
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    }).listen(0, "127.0.0.1", () => (servers.push(s), done(`http://127.0.0.1:${s.address().port}`)));
  });

const anvil = await startAnvil({ port: Number(process.env.FORK_PORT ?? 8615), forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
try {
  const who = (i) => clients(anvil.rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
  const [alice, bob, standIn, keeper] = [who(1), who(2), who(7), who(8)];
  const pub = alice.pub;

  // ── the stand-in for Gloam's relay ──
  let mode = "ok";
  let asked = 0;
  const record = [];
  const submitStandIn = walletCoreSubmitter(pub, standIn.wallet, { chainId: ELYSIUM_TESTNET_ID });
  const gloamUrl = await listen(async (req, b) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return [401, { ok: false, error: { code: "missing_key" } }];
    if (req.method === "GET") return [200, { ok: true, data: { recent: [...record].reverse() } }];
    asked++;
    if (b.action !== "transfer" || b.chainId !== ELYSIUM_TESTNET_ID || b.pool.toLowerCase() !== G.gloamVault.toLowerCase()) return [422, { ok: false, error: { code: "bad" } }];
    if (mode === "refuse") return [429, { ok: false, error: { code: "rate_limited" } }];
    if (mode === "dead") return [0];
    const hash = await submitStandIn({ kind: "transfer", to: b.pool, data: encodeFunctionData({ abi: TRANSFER, functionName: "transfer", args: [b.proof, b.root, b.nullifier, b.commitments] }) });
    record.push({ kind: "private_payment", chainId: b.chainId, txHash: hash, ts: Date.now() });
    return mode === "lost" ? [0] : [200, { ok: true, data: { hash } }];
  });

  // ── the keeper, started afresh by each call ──
  const vault = { apiKey: KEY, vault: G.gloamVault, chainId: ELYSIUM_TESTNET_ID };
  let relay, budget;
  async function startKeeper(cap) {
    budget = createSendBudget({ ...vault, publicClient: pub, capWei: parseEther(cap), url: gloamUrl });
    await budget.refresh();
    relay = createGloamRelay({
      publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, memoBoard: G.memoBoard,
      escrows: [B.router, G.bids, G.receive, G.fundsGate], gloamEscrows: [B.moveRouter, B.proofStage], hourlySpendWei: parseEther("5"), unclearSendMs: 3000,
      partner: createGloamPartner({ ...vault, url: gloamUrl, sendBudget: budget }),
    });
  }
  await startKeeper("1");
  const relayUrl = await listen((req, b) => relay({ kind: b.kind, to: b.to, data: b.data }).then((txHash) => [200, { txHash }], (e) => [e.status ?? 502, { error: e.message }]));

  const cfg = { ...privateConfigFor(D), publicClient: pub, chainId: ELYSIUM_TESTNET_ID, provers: gloamPqProvers([`file://${GLOAM}/app/public/circuits`]), submit: gloamRelaySubmitter(relayUrl), logChunk: 1_000_000n };
  const open = async (c) => (await GloamPrivate.unlock(c.wallet, cfg, { checkStable: false, search: false })).cores.find((x) => x.config.pool.toLowerCase() === G.gloamVault.toLowerCase());
  const [A, R] = [await open(alice), await open(bob)];
  const tag = GloamPrivate.tagOf(await (await GloamPrivate.unlock(bob.wallet, cfg, { checkStable: false, search: false })).address());
  const held = async (core) => (await core.sync(), core.ownNotes(HYPE).reduce((a, n) => a + n.amount, 0n));
  const PIECE = parseEther("0.01");
  const sendersOf = async (hashes) => Promise.all(hashes.map(async (h) => ((await pub.getTransaction({ hash: h })).from.toLowerCase())));
  const theirs = standIn.account.address.toLowerCase();
  const ours = keeper.account.address.toLowerCase();

  await A.shield(alice.wallet, HYPE, parseEther("0.2"));
  const count = (h) => (h === theirs ? "Gloam's" : h === ours ? "the keeper's" : h);
  /** One send by Alice: who sent the note's own transaction (the memo after it is always the keeper's). */
  const send = async () => (await sendersOf([(await A.send(HYPE, tag, PIECE)).txHashes[0]]))[0];
  const all = !process.env.PART;
  const on = (n) => all || process.env.PART.split(",").includes(String(n));

  if (on(1)) {
    const from = await send();
    assert(asked === 1 && from === theirs, `a private send went out from ${count(from)} wallet`);
    assert((await held(R)) === PIECE, `the other person holds ${formatEther(PIECE)} HYPE privately`);
    // taking the payment into a note of their own is a private send too
    assert(asked === 2 && record.length === 2, "so did the move that makes it theirs");
    await budget.refresh();
    const used = budget.status().usedWei;
    assert(used > 0n && used < parseEther("0.1"), `both count toward the month's gas (${formatEther(used)} HYPE at the copy's gas price)`);
  }

  if (on(2)) {
    const n0 = asked;
    const base = await linkV2Base(newLinkSeed(), "Elysium");
    const [share] = await linkV2Notes(base, 1, PIECE, HYPE);
    await A.payToSecret(HYPE, PIECE, share.secret);
    assert(asked === n0 + 1 && (await linkV2State(pub, G.gloamVault, [share]))[0] === "waiting", "a payment link is funded through it");
    const L = new GloamPrivate({ publicClient: pub, chainId: ELYSIUM_TESTNET_ID, gloamVault: { pool: G.gloamVault, poolBlock: G.block, pq: true }, payMemo: G.memoBoard, provers: cfg.provers, submit: cfg.submit, whype: G.whype, spendReceived: true, logChunk: 1_000_000n }, linkV2Keys(base));
    const before = await held(R);
    await L.cores[0].spendBearer(share, tag);
    assert((await held(R)) === before + PIECE && (await linkV2State(pub, G.gloamVault, [share]))[0] === "spent", "and claimed into a private balance");
  }

  if (on(3)) {
    mode = "refuse";
    const n0 = asked;
    const from = await send();
    assert(asked === n0 + 1 && from === ours, `it refuses: the send went out from ${count(from)} wallet`);
  }

  if (on(4)) {
    mode = "lost";
    await startKeeper("1");
    const [n0, before] = [record.length, await held(A)];
    const { txHashes } = await A.send(HYPE, tag, PIECE);
    assert(record.length === n0 + 1 && (await held(A)) === before - PIECE, "it sends and its answer is lost: the app sees it landed, paid once");
    assert((await sendersOf(txHashes)).length === 1, "and the memo for the payee still goes out");
  }

  if (on(5)) {
    mode = "dead";
    await startKeeper("1");
    const [n0, before] = [asked, await held(A)];
    const why = await A.send(HYPE, tag, PIECE).then(() => null, (e) => e.message);
    assert(/try again in a few minutes/.test(why ?? "") && (await held(A)) === before, `no answer and nothing sent: "${why}"`);
    const from = await send(); // proving takes longer than the 3 s wait set above
    assert(asked === n0 + 1 && from === ours, `tried again after the wait: it went out from ${count(from)} wallet, and Gloam wasn't asked again`);
  }

  if (on(6)) {
    mode = "ok";
    await startKeeper("1");
    const price = await pub.getGasPrice();
    await send();
    await budget.refresh();
    const used = budget.status().usedWei;
    // room for less than one more
    await startKeeper(formatEther(used + 26_000_000n * price));
    assert(budget.status().usedWei === used, "a restarted keeper counts the same month's use again from the record");
    const n0 = asked;
    const from = await send();
    assert(asked === n0 && from === ours, `the month's gas is used up: the send went out from ${count(from)} wallet, and Gloam wasn't asked`);
  }
  console.log(`\nfork-partner-sends passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
  for (const s of servers) s.close();
}
process.exit(0);
