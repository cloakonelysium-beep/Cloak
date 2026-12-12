// The Relay bridge's checks (bridge/relay.ts), offline: a quote is used only if it does exactly what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { relayQuote, relayStatus, relayServes } from "../dist/index.js";

const BOX = "0x1111111111111111111111111111111111111111";
const W = "0x3333333333333333333333333333333333333333";
const ARB_USDC = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
const DEP = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
const RID = "0x" + "ab".repeat(32);
const pad = (h) => h.replace(/^0x/, "").toLowerCase().padStart(64, "0");

function answer({ recipient = BOX, outAddr = "0x0000000000000000000000000000000000000000", outChain = 99901, inAmount = "20000000", steps }) {
  return {
    steps: steps ?? [{ id: "deposit", kind: "transaction", requestId: RID, depositAddress: "0x59f521189f4421240add8cc3bbd18822f55b8ac5", items: [{ data: {} }] }],
    fees: { relayer: { amountUsd: "0.09" } },
    details: {
      recipient,
      timeEstimate: 2,
      currencyIn: { currency: { chainId: 42161, address: ARB_USDC }, amount: inAmount, amountFormatted: "20.0", amountUsd: "20" },
      currencyOut: { currency: { chainId: outChain, address: outAddr }, amount: "270000000000000000", minimumAmount: "265000000000000000", amountFormatted: "0.27", amountUsd: "19.9" },
    },
  };
}
const fake = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
const ask = (o = {}) => ({ from: { chainId: 42161, symbol: "USDC" }, to: { chainId: 99901, symbol: "HYPE" }, amount: 20_000_000n, recipient: BOX, refundTo: W, ...o });
const walletSteps = (approveTo = DEP, approveAmt = 20_000_000n) => [
  { id: "approve", kind: "transaction", requestId: RID, items: [{ data: { from: W, to: ARB_USDC, chainId: 42161, value: "0", data: "0x095ea7b3" + pad(approveTo) + pad("0x" + approveAmt.toString(16)) } }] },
  { id: "deposit", kind: "transaction", requestId: RID, items: [{ data: { from: W, to: DEP, chainId: 42161, value: "0", data: "0xe8017952" } }] },
];

test("Relay serves Elysium mainnet, not its testnet", () => {
  assert.equal(relayServes(99901), true);
  assert.equal(relayServes(99801), false);
});

test("a deposit address that lands at the receive address is used", async () => {
  const q = await relayQuote(ask(), { fetch: fake(answer({})) });
  assert.equal(q.depositAddress, "0x59f521189f4421240add8cc3bbd18822f55b8ac5");
  assert.equal(q.receive.amount, 270000000000000000n);
  assert.equal(q.recipient, BOX);
});

test("another recipient, chain, token or amount is refused", async () => {
  for (const bad of [{ recipient: W }, { outChain: 999 }, { outAddr: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65" }, { inAmount: "30000000" }]) {
    await assert.rejects(relayQuote(ask(), { fetch: fake(answer(bad)) }), /didn't match/);
  }
});

test("wallet mode: an exact approve to the deposit contract, then the deposit", async () => {
  const q = await relayQuote(ask({ wallet: W }), { fetch: fake(answer({ steps: walletSteps() })) });
  assert.equal(q.txs.length, 2);
  assert.equal(q.txs[1].to, DEP);
});

test("wallet mode: an approve to anyone else, or for more, is refused", async () => {
  await assert.rejects(relayQuote(ask({ wallet: W }), { fetch: fake(answer({ steps: walletSteps(W) })) }), /couldn't be checked/);
  await assert.rejects(relayQuote(ask({ wallet: W }), { fetch: fake(answer({ steps: walletSteps(DEP, 2n ** 255n) })) }), /couldn't be checked/);
});

test("wallet mode: a step on another chain or from another sender is refused", async () => {
  const s = walletSteps();
  s[1].items[0].data.chainId = 1;
  await assert.rejects(relayQuote(ask({ wallet: W }), { fetch: fake(answer({ steps: s })) }), /couldn't be checked/);
  const t = walletSteps();
  t[1].items[0].data.from = BOX;
  await assert.rejects(relayQuote(ask({ wallet: W }), { fetch: fake(answer({ steps: t })) }), /couldn't be checked/);
});

test("bad inputs are refused before asking Relay", async () => {
  const never = async () => assert.fail("asked Relay");
  await assert.rejects(relayQuote(ask({ refundTo: "nope" }), { fetch: never }), /Arbitrum address/);
  await assert.rejects(relayQuote(ask({ to: { chainId: 99801, symbol: "HYPE" } }), { fetch: never }), /what to receive/);
  await assert.rejects(relayQuote(ask({ from: { chainId: 792703809, symbol: "USDC" }, refundTo: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" }), { fetch: never }), /switched on/);
  await assert.rejects(relayQuote(ask({ from: { chainId: 728126428, symbol: "USDT" }, refundTo: "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7", wallet: W }), { fetch: never }), /EVM chains only/);
});

test("v3 answers: the deposit address as an object, transactions on the steps, the new fee parts", async () => {
  const v3 = answer({});
  v3.requestId = RID;
  v3.steps = [{ id: "deposit", kind: "transaction", depositAddress: { address: "0x59f521189f4421240add8cc3bbd18822f55b8ac5", type: "open" } }];
  v3.fees = { execution: { usd: "0.05" }, swap: { usd: "0.02" }, platform: { usd: "0" }, app: { usd: "0" } };
  let url = "";
  const q = await relayQuote(ask(), { fetch: async (u, init) => ((url = String(u)), new Response(JSON.stringify(v3))), referrer: "oncloak.xyz" });
  assert.equal(url, "https://api.relay.link/quote/v3");
  assert.equal(q.depositAddress, "0x59f521189f4421240add8cc3bbd18822f55b8ac5");
  assert.equal(q.feeUsd, 0.07);
  const w = answer({});
  w.requestId = RID;
  w.steps = walletSteps().map(({ items, ...st }) => ({ ...st, requestId: undefined, data: items[0].data }));
  const qw = await relayQuote(ask({ wallet: W }), { fetch: fake(w) });
  assert.equal(qw.txs.length, 2);
  assert.equal(qw.txs[1].to, DEP);
  const bad = structuredClone(w);
  bad.steps[1].data.chainId = 1;
  await assert.rejects(relayQuote(ask({ wallet: W }), { fetch: fake(bad) }), /couldn't be checked/);
});

test("quotes can go through the site's own endpoint, with the referrer", async () => {
  let sent;
  await relayQuote(ask(), { quoteUrl: "/api/relay-quote", referrer: "oncloak.xyz", fetch: async (u, init) => ((sent = { u: String(u), body: JSON.parse(init.body) }), new Response(JSON.stringify(answer({})))) });
  assert.equal(sent.u, "/api/relay-quote");
  assert.equal(sent.body.referrer, "oncloak.xyz");
});

test("Relay's own errors read plainly", async () => {
  await assert.rejects(relayQuote(ask(), { fetch: fake({ message: "Amount is too low" }, 400) }), /too small/);
});

test("status words fold into stages", async () => {
  for (const [s, stage] of [["waiting", "waiting"], ["pending", "moving"], ["success", "done"], ["refund", "refunded"], ["failure", "failed"]]) {
    assert.equal((await relayStatus(RID, { fetch: fake({ status: s, txHashes: ["0xdead"] }) })).stage, stage);
  }
});

// Solana: a deposit address needs Relay's key, which the site's quote endpoint adds on the server (keyOnServer)
const SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_ME = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const SOL_DEP = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const solAsk = () => ({ from: { chainId: 792703809, symbol: "USDC" }, to: { chainId: 99901, symbol: "USDC" }, amount: 20_000_000n, recipient: BOX, refundTo: SOL_ME });
function solAnswer() {
  const a = answer({ outAddr: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65" });
  a.steps[0].depositAddress = SOL_DEP;
  a.details.currencyIn.currency = { chainId: 792703809, address: SOL_USDC };
  return a;
}

test("Solana: refused without a key anywhere, quoted when the endpoint holds it", async () => {
  await assert.rejects(relayQuote(solAsk(), { fetch: fake(solAnswer()) }), /aren't switched on/);
  let sent;
  const q = await relayQuote(solAsk(), { keyOnServer: true, quoteUrl: "/api/relay-quote", fetch: async (url, init) => ((sent = { url, body: JSON.parse(init.body), headers: init.headers }), new Response(JSON.stringify(solAnswer()))) });
  assert.equal(q.depositAddress, SOL_DEP);
  assert.equal(sent.url, "/api/relay-quote");
  assert.equal(sent.headers["x-api-key"], undefined); // the key never leaves the server
  assert.equal(sent.body.originChainId, 792703809);
  assert.equal(sent.body.refundTo, SOL_ME);
});
