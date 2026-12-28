// The weekly $CLOAK buyback round (D-24): on Saturday (UTC), at an hour nobody outside the keeper can know in advance,
// and only when the budget is at least a minimum. CloakBuyback itself bounds every buy (per buy, per day, impact, the
// price against its recent median, slippage); this job only picks when.
//
// - The hour: HMAC(secret, the Saturday's day number), so it changes every week and survives restarts, but can't be
//   predicted without the secret (derived from the keeper's key unless BUYBACK_SECRET is set). Never published: the
//   /status page says "Saturday", not the hour.
// - From `window` seconds before that hour the job records price samples (observe), so the median is fresh.
// - At the hour: split() whatever HYPE arrived, then the round starts only if the budget is at least the minimum;
//   otherwise this Saturday is skipped and the budget waits for next week.
// - With `sales` (sellTokens.mjs), the tokens earned as fees are sold first, at that hour, so their HYPE is part of the
//   round's budget; bigger amounts go on in pieces, `minGap` apart, while the round runs.
// - With `income` (otcFees.mjs), OTC fees still held by their contracts are collected right before the split.
// - Once started, it buys whenever the contract allows (minGap apart) until the day's cap or the budget runs out, and
//   never past Saturday's end.
import { createHmac } from "node:crypto";
import { parseAbi } from "viem";

export const BUYBACK_ABI = parseAbi([
  "function budget() view returns (uint256)",
  "function keeper() view returns (address)",
  "function maxPerBuy() view returns (uint256)",
  "function maxPerDay() view returns (uint256)",
  "function minGap() view returns (uint32)",
  "function window() view returns (uint32)",
  "function lastBuyAt() view returns (uint256)",
  "function minObs() view returns (uint8)",
  "function median() view returns (uint160 med, uint256 n)",
  "function nextBuy() view returns (uint256 amount, uint256 minOut)",
  "function observe() returns (bool)",
  "function split() returns (uint256)",
  "function buy() returns (uint256 spent, uint256 out)",
  "event Bought(address indexed caller, uint256 hypeIn, uint256 cloakOut, uint256 toBurner, uint256 toTreasury)",
]);

const DAY = 86_400;
/** 1970-01-01 was a Thursday, so a UTC day number d is a Saturday when d % 7 === 2. */
export const isSaturday = (ts) => Math.floor(ts / DAY) % 7 === 2;

/**
 * The round's start hour (UTC) on the Saturday numbered `day`: from 1 to the latest hour that still leaves room for
 * every buy the day's cap allows, `minGap` apart, before midnight.
 */
export function roundHour(secret, day, { maxPerBuy, maxPerDay, minGap }) {
  const buys = Number((maxPerDay + maxPerBuy - 1n) / maxPerBuy);
  const latest = Math.max(1, Math.min(22, 23 - Math.ceil((buys * Number(minGap)) / 3600)));
  const h = createHmac("sha256", secret).update(`cloak-buyback:${day}`).digest();
  return 1 + (h.readUInt32BE(0) % latest);
}

/**
 * @param o.publicClient viem public client
 * @param o.account the keeper's account (must be the buyback's keeper)
 * @param o.send (call) => tx hash: writes a contract call
 * @param o.buyback CloakBuyback's address
 * @param o.minBudget the least budget (wei) a round starts with
 * @param o.secret the secret the hour is drawn from
 * @param o.sales the job that sells fee tokens (createSellJob), optional
 * @param o.income collects fees other contracts still hold for the buyback (createOtcFees), optional
 * @param o.log (message) => void
 */
export function createBuybackJob({ publicClient, account, send, buyback, minBudget, secret, sales, income, log = () => {} }) {
  const c = { address: buyback, abi: BUYBACK_ABI };
  const read = (functionName, args = []) => publicClient.readContract({ ...c, functionName, args });
  const sim = (functionName) => publicClient.simulateContract({ ...c, functionName, account });
  let limits;
  /** Per Saturday: "skipped" (budget under the minimum), "started", or "done". */
  const rounds = new Map();
  const status = { minBudget: String(minBudget), last: null };

  async function call(functionName) {
    const hash = await send({ ...c, functionName, account });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  /** Selling fee tokens is a help, never a condition: its trouble is logged and the round goes on. */
  const trySales = async (what, now, otherwise) => {
    try {
      return sales ? await sales[what](now) : otherwise;
    } catch (e) {
      log(`buyback: fee tokens: ${e.shortMessage ?? e.message}`);
      return otherwise;
    }
  };

  /** One pass at chain time `now` (seconds). Returns what it did. */
  async function tick(now) {
    limits ??= { maxPerBuy: await read("maxPerBuy"), maxPerDay: await read("maxPerDay"), minGap: await read("minGap"), window: await read("window"), minObs: Number(await read("minObs")) };
    if (!isSaturday(now)) return { did: "nothing", why: "not Saturday" };
    const day = Math.floor(now / DAY);
    const startAt = day * DAY + roundHour(secret, day, limits) * 3600;
    const state = rounds.get(day);
    if (state === "skipped" || state === "done") return { did: "nothing", why: state };
    if (now < startAt - Number(limits.window)) return { did: "nothing", why: "before the round" };

    // fresh samples for the median (observe() records at most one per obsGap), only in the `window` before a buy is
    // due: before the hour, and before each next buy (minGap after the last), so a round costs a few samples per buy
    const did = [];
    const nextDue = Math.max(startAt, Number(await read("lastBuyAt")) + Number(limits.minGap));
    // one sample more than the contract needs, so one aging out of the window doesn't stop a buy
    const enough = async () => Number((await read("median"))[1]) > limits.minObs;
    if (now >= nextDue - Number(limits.window) && !(await enough()) && (await sim("observe").then((r) => r.result, () => false)) === true) did.push(["observed", await call("observe")]);
    await trySales("sample", now);
    if (now < startAt) return { did: did.length ? "observed" : "nothing", why: "sampling before the round" };

    // a restart loses the price samples: give them one window before deciding the round without their HYPE
    if (!state && now < startAt + Number(limits.window) && (await trySales("waiting", now, false))) return { did: did.length ? "observed" : "nothing", why: "pricing fee tokens" };
    did.push(...(await trySales("sell", now, [])));

    if (!state) {
      // a help, never a condition, like the sales: its trouble is logged and the round goes on
      if (income) did.push(...(await income().catch((e) => (log(`buyback: OTC fees: ${e.shortMessage ?? e.message}`), []))));
      if (await sim("split").then(() => true, () => false)) did.push(["split", await call("split")]);
      const budget = await read("budget");
      if (budget < minBudget) {
        rounds.set(day, "skipped");
        status.last = { day, outcome: "skipped", budget: String(budget) };
        log(`buyback: budget ${budget} wei is under the minimum ${minBudget}, skipping this Saturday`);
        return { did: "skipped", budget };
      }
      rounds.set(day, "started");
      log(`buyback: round started with a budget of ${budget} wei`);
    }

    const [amount] = await read("nextBuy");
    if (amount > 0n) {
      const hash = await call("buy");
      const r = await publicClient.getTransactionReceipt({ hash });
      did.push(["bought", hash]);
      status.last = { day, outcome: "buying", tx: hash, block: String(r.blockNumber) };
      log(`buyback: bought with ${amount} wei of HYPE (${hash})`);
      return { did: "bought", amount, hash };
    }
    // nothing more today: the day's cap, the budget, or the price is off its median (then try again next pass)
    const budget = await read("budget");
    const spentAll = budget === 0n;
    if (spentAll || now + Number(limits.minGap) >= (day + 1) * DAY) {
      rounds.set(day, "done");
      status.last = { ...(status.last ?? {}), day, outcome: "done", budgetLeft: String(budget) };
      log(`buyback: round done, ${budget} wei left for next week`);
      return { did: "done", budget };
    }
    return { did: did.length ? did.map((d) => d[0]).join(", ") : "nothing", why: "waiting for the next buy" };
  }

  /** Whether the keeper must stay awake for the round (Saturday, round not finished). */
  const busy = (now) => isSaturday(now) && !["skipped", "done"].includes(rounds.get(Math.floor(now / DAY)));

  return { tick, busy, status };
}
