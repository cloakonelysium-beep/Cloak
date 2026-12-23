// Buying a Gloam @name from Cloak, in HYPE, from a private balance (docs/specs/NAMES.md). Names live in Gloam's registry
// on Robinhood Chain and cost $GLOAM a year, and anyone may buy one for somebody else. So this wallet, which holds some
// $GLOAM and a little ETH there, buys it: the person never needs either, or that chain.
//
//   1. quote: a price in HYPE and a pay address made for that one order. The order carries this relay's seal, so its terms
//      can't be changed, and nothing about it is stored here.
//   2. the person's app cashes out that much HYPE from their private balance to the pay address.
//   3. claim: with the money there, the name is registered to this wallet with the person's keys, its post-quantum half is
//      added (only a holder may), and the name is handed to the holder address the order names, which only the person's
//      account can sign for. Then the HYPE is swept here.
//
// Every step is read from the two chains, so a claim can be sent again at any time, after a restart too: it goes on from
// where it stopped. If somebody else took the name first, the HYPE goes back to the refund address in the order, all but
// that transfer's gas. A name bought for an order that is never handed on already pays that order's address.
//
// The log never says which name, address or caller.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createPublicClient, createWalletClient, defineChain, encodeAbiParameters, formatEther, http, isAddress, keccak256, parseAbi, parseEther, toHex, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { GLOAM_NAMES, GLOAM_NAMES_CHAIN_ID, GLOAM_NAMES_PQ, GLOAM_NAMES_RPCS, gloamNameOf, namePartsOf } from "@cloakely/sdk";
import { makeQueue } from "./sendQueue.mjs";

const NAMES = parseAbi([
  "function token() view returns (address)",
  "function available(string name, address account) view returns (bool)",
  "function priceOf(string name, uint256 years_) view returns (uint256)",
  "function resolve(string name) view returns (address holder, bytes32 keyX, bytes32 keyY, uint64 expires)",
  "function register(string name, bytes32 keyX, bytes32 keyY, address holder, uint256 years_) returns (uint64)",
  "function transferName(string name, address to)",
]);
const PQ = parseAbi(["function pqKey(string name) view returns (bytes)", "function setPQKey(string name, bytes mlkemKey) returns (address)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);

export const MAX_YEARS = 5;
/** A quote's price holds this long. Money that arrives later still buys the name, or goes back, for a day after that. */
const QUOTE_SECS = 30 * 60;
const LATE_SECS = 86_400;
/** What approve, register, setPQKey and transferName use together, measured on a copy of the chain (fork-names.mjs). */
const NAME_GAS = 1_300_000n;
const fail = (status, message) => Object.assign(new Error(message), { status });

export const robinhood = defineChain({ id: GLOAM_NAMES_CHAIN_ID, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: GLOAM_NAMES_RPCS } } });
export function nameClients(account, url = GLOAM_NAMES_RPCS[0]) {
  const transport = http(url, { timeout: 15_000, retryCount: 1 });
  return { publicClient: createPublicClient({ chain: robinhood, transport }), walletClient: createWalletClient({ account, chain: robinhood, transport }) };
}

/** "3:0.6,4:0.2,5:0.08": HYPE a year for a name of 3, 4, and 5 or more characters. Null unless all three are there. */
export function namePrices(s) {
  const m = new Map(String(s ?? "").split(",").map((x) => x.split(":").map((y) => y.trim())));
  try {
    const out = Object.fromEntries([3, 4, 5].map((n) => [n, parseEther(m.get(String(n)))]));
    return Object.values(out).every((x) => x > 0n) ? out : null;
  } catch {
    return null;
  }
}

/**
 * @param names    clients on Robinhood Chain, this relay's wallet
 * @param pay      clients on Elysium, where people pay
 * @param sendPay  (key, tx) => hash: sends from a pay address (tests stand in)
 * @param prices   namePrices(...)
 * @param secret   makes the pay addresses and the seal. If it changes, orders not finished yet can't be
 * @param perDay   the most names bought in a day
 */
export function createNameSales({ names, pay, sendPay, prices, secret, perDay = 50, now = () => Date.now(), log = () => {} }) {
  const me = names.walletClient.account.address;
  const turn = makeQueue(); // one purchase at a time: the same wallet sends them all
  const going = new Map(); // order id -> its claim under way
  let day = 0;
  let bought = 0;
  let why = "chain"; // why names can't be bought now: "gloam", "gas", "today" or "chain"
  let checkedAt = 0;
  let token = null;

  const read = (functionName, args = []) => names.publicClient.readContract({ address: GLOAM_NAMES, abi: NAMES, functionName, args });
  const gloam = async () => (token ??= await read("token"));
  const erc = async (functionName, args) => names.publicClient.readContract({ address: await gloam(), abi: ERC20, functionName, args });

  /** What an order is, as one hash: every field of it. */
  const idOf = (o) =>
    keccak256(encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "uint256" }, { type: "string" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
      ["cloak.names.v1", o.name, BigInt(o.years), o.address, o.holder, o.refundTo, BigInt(o.price), BigInt(o.until)]));
  const sealOf = (id) => `0x${createHmac("sha256", secret).update(id).digest("hex")}`;
  const payKey = (id) => privateKeyToAccount(keccak256(toHex(`${secret}:${id}`)));

  /** The order's fields, checked for shape. Everything in it came from outside. */
  function fields(b) {
    const name = typeof b?.name === "string" ? gloamNameOf(`@${b.name.replace(/^@/, "")}`) : null;
    if (!name) throw fail(400, "a name is 3 to 20 letters, digits or underscores");
    if (!Number.isInteger(b.years) || b.years < 1 || b.years > MAX_YEARS) throw fail(400, `choose 1 to ${MAX_YEARS} years`);
    const parts = typeof b.address === "string" && b.address.length < 2_000 ? namePartsOf(b.address) : null;
    if (!parts) throw fail(400, "that isn't a whole gloamr2 address");
    for (const a of [b.holder, b.refundTo]) if (typeof a !== "string" || !isAddress(a, { strict: false }) || a.toLowerCase() === zeroAddress) throw fail(400, "malformed request");
    return { name, years: b.years, address: parts.tag, holder: b.holder.toLowerCase(), refundTo: b.refundTo.toLowerCase(), parts };
  }

  /** Whether one more name of this cost can be bought now. */
  async function ready(cost = 0n) {
    const d = Math.floor(now() / 86_400_000);
    if (d !== day) [day, bought] = [d, 0];
    if (bought >= perDay) return (why = "today");
    const [have, gas, price] = await Promise.all([erc("balanceOf", [me]), names.publicClient.getBalance({ address: me }), names.publicClient.getGasPrice()]).catch(() => [null, null, null]);
    if (have === null) return (why = "chain");
    if (have < cost || have === 0n) return (why = "gloam");
    // a name takes four calls, NAME_GAS in all; twice that at today's price, so one that's started can finish
    if (gas < NAME_GAS * 2n * price) return (why = "gas");
    return (why = null);
  }

  async function quote(body) {
    const { parts, ...o } = fields(body);
    const [free, cost] = await Promise.all([read("available", [o.name, me]), read("priceOf", [o.name, BigInt(o.years)])]).catch(() => { throw fail(503, "names can't be looked up right now, try again in a minute"); });
    if (!free) throw fail(409, "that name is taken");
    if (await ready(cost)) throw fail(503, "names are paused right now, try again later");
    const price = prices[Math.min(o.name.length, 5)] * BigInt(o.years);
    const order = { ...o, price: String(price), until: Math.floor(now() / 1000) + QUOTE_SECS };
    const id = idOf(order);
    return { order, seal: sealOf(id), payTo: payKey(id).address };
  }

  const send = async (address, abi, functionName, args) => {
    const hash = await names.walletClient.writeContract({ account: names.walletClient.account, chain: names.walletClient.chain, address, abi, functionName, args });
    const r = await names.publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (r.status !== "success") throw new Error(`${functionName} reverted`);
    return hash;
  };

  /** Everything at a pay address to `to`, less the gas for it. */
  async function empty(key, to) {
    const [bal, price] = await Promise.all([pay.publicClient.getBalance({ address: key.address }), pay.publicClient.getGasPrice()]);
    if (bal === 0n) return 0n;
    const gas = ((await pay.publicClient.estimateGas({ account: key.address, to, value: 1n })) * 12n) / 10n;
    const maxFeePerGas = price * 2n;
    const value = bal - gas * maxFeePerGas;
    if (value <= 0n) return 0n;
    const hash = await sendPay(key, { to, value, gas, maxFeePerGas, maxPriorityFeePerGas: 0n });
    const r = await pay.publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (r.status !== "success") throw new Error("a payout reverted");
    return value;
  }

  async function finish(o, id) {
    const key = payKey(id);
    const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
    const [paid, [holder, keyX, keyY]] = await Promise.all([pay.publicClient.getBalance({ address: key.address }), read("resolve", [o.name])]);
    const mine = same(keyX, o.parts.keyX) && same(keyY, o.parts.keyY);
    // handed over already: only the sweep can be left
    if (mine && same(holder, o.holder)) {
      if (paid > 0n) await empty(key, pay.keeper).catch(() => {});
      return { done: true, name: o.name };
    }
    const refund = async (reason) => {
      const back = await empty(key, o.refundTo);
      log(`[names] an order refunded, ${formatEther(back)} HYPE: ${reason}`);
      return { done: false, refunded: true, amount: String(back), reason };
    };
    // The payment stays at the pay address until the name is handed over, so it's there at every step before that. An
    // order that isn't paid gets nothing, even for a name this wallet holds with the same keys (they're public)
    if (paid < BigInt(o.price)) {
      if (paid > 0n && now() / 1000 > o.until) return refund("only part of the price arrived in time");
      return { done: false, waiting: true, paid: String(paid), price: o.price };
    }
    // held by this wallet with this order's keys: an earlier try got that far
    if (!(mine && same(holder, me))) {
      if (now() / 1000 > o.until + LATE_SECS) return refund("the order was too old");
      if (!(await read("available", [o.name, me]))) return refund("somebody else took the name first");
      const cost = await read("priceOf", [o.name, BigInt(o.years)]);
      const not = await ready(cost);
      // paused after the money came in: kept for a retry while the order is fresh, sent back after that
      if (not) {
        if (now() / 1000 > o.until) return refund("names are paused");
        throw fail(503, "names are paused right now, your payment is safe, try again in a few minutes");
      }
      // allowed for exactly this name's price, which the registry takes in the next call
      if ((await erc("allowance", [me, GLOAM_NAMES])) < cost) await send(await gloam(), ERC20, "approve", [GLOAM_NAMES, cost]);
      await send(GLOAM_NAMES, NAMES, "register", [o.name, o.parts.keyX, o.parts.keyY, me, BigInt(o.years)]);
      bought++;
    }
    // the post-quantum half while this wallet still holds it, then the name goes to its owner
    if (!same(await names.publicClient.readContract({ address: GLOAM_NAMES_PQ, abi: PQ, functionName: "pqKey", args: [o.name] }), o.parts.mlkem)) {
      await send(GLOAM_NAMES_PQ, PQ, "setPQKey", [o.name, o.parts.mlkem]);
    }
    const tx = await send(GLOAM_NAMES, NAMES, "transferName", [o.name, o.holder]);
    log(`[names] one bought, ${bought} today`);
    await empty(key, pay.keeper).catch((e) => log(`[names] a payment waits at its pay address: ${String(e.shortMessage ?? e.message).slice(0, 100)}`));
    return { done: true, name: o.name, tx };
  }

  async function claim(body) {
    const o = { ...fields(body?.order), price: body.order.price, until: body.order.until };
    if (typeof o.price !== "string" || !/^\d{1,30}$/.test(o.price) || !Number.isSafeInteger(o.until)) throw fail(400, "malformed request");
    const id = idOf(o);
    const seal = Buffer.from(sealOf(id));
    const given = Buffer.from(String(body.seal ?? ""));
    if (given.length !== seal.length || !timingSafeEqual(given, seal)) throw fail(400, "not an order this relay made");
    if (going.has(id)) return going.get(id);
    const p = turn(() => finish(o, id))
      .catch((e) => {
        if (e.status) throw e;
        log(`[names] an order stopped: ${String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 140)}`);
        throw fail(503, "buying the name hit a problem, your payment is safe, try again in a minute");
      })
      .finally(() => going.delete(id));
    going.set(id, p);
    return p;
  }

  /** For /health: the last answer, looked up again in the background, so a slow Robinhood Chain never holds it up. */
  function status() {
    if (now() - checkedAt > 60_000) {
      checkedAt = now();
      ready().catch(() => {});
    }
    return { ok: why === null, ...(why ? { why } : {}), prices: Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, formatEther(v)])), maxYears: MAX_YEARS };
  }

  status();
  return { quote, claim, status };
}
