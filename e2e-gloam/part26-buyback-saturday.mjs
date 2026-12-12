// Part 26: the keeper's weekly buyback round (services/keeper/buyback.mjs, D-24) against the live CloakBuyback on a fork
// of Elysium testnet, as its keeper (anvil impersonates the main wallet, no key). Time moves 5 minutes a step:
//   - a Friday does nothing;
//   - a Saturday with the budget under the minimum is skipped, and the budget waits;
//   - a Saturday over it: price samples from `window` before the hidden hour, no buy before the hour, then buys at
//     least minGap apart until the day's cap or the budget runs out, never past midnight.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/part26-buyback-saturday.mjs
import { createWalletClient, formatEther, http, parseEther } from "viem";
import { deployments } from "@cloakely/sdk";
import { BUYBACK_ABI, createBuybackJob, isSaturday, roundHour } from "../services/keeper/buyback.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, assert, chainFor, clients, rpc, sendAndLog, startAnvil, writeMeasurements } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const BB = D.token.buyback;
const DAY = 86_400;
const t0 = performance.now();
const anvil = await startAnvil({ port: 8600, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const me = clients(rpcUrl, ANVIL_KEYS[1], ELYSIUM_TESTNET_ID);
const pub = me.pub;
const read = (functionName, args = []) => pub.readContract({ address: BB, abi: BUYBACK_ABI, functionName, args });
const now = async () => Number((await pub.getBlock()).timestamp);
const goTo = async (ts) => {
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [ts]);
  await rpc(rpcUrl, "evm_mine");
};

try {
  console.log("Part 26 on a fork of Elysium testnet: the Saturday buyback round on the live CloakBuyback");
  const KEEPER = await read("keeper");
  await rpc(rpcUrl, "anvil_impersonateAccount", [KEEPER]);
  await rpc(rpcUrl, "anvil_setBalance", [KEEPER, "0x" + parseEther("100").toString(16)]);
  const kw = createWalletClient({ chain: chainFor(rpcUrl, ELYSIUM_TESTNET_ID), account: KEEPER, transport: http(rpcUrl) });
  const send = (call) => kw.writeContract({ ...call, account: KEEPER });
  const limits = { maxPerBuy: await read("maxPerBuy"), maxPerDay: await read("maxPerDay"), minGap: await read("minGap") };
  const window = Number(await read("window"));
  console.log(`  limits: ${formatEther(limits.maxPerBuy)} HYPE a buy, ${formatEther(limits.maxPerDay)} a day, ${limits.minGap} s apart, samples from ${window} s before`);

  // the hour: spread over the allowed hours, different weeks differ, and leaves room for the day's buys
  const secret = "0x" + "11".repeat(32);
  const hours = Array.from({ length: 52 }, (_, i) => roundHour(secret, 20_000 + 7 * i, limits));
  const latest = 23 - Math.ceil((Number((limits.maxPerDay + limits.maxPerBuy - 1n) / limits.maxPerBuy) * Number(limits.minGap)) / 3600);
  assert(hours.every((h) => h >= 1 && h <= latest) && new Set(hours).size > 5, `a year of Saturdays draws hours from 1 to ${latest}, ${new Set(hours).size} different ones`);
  assert(roundHour("0x" + "22".repeat(32), 20_000, limits) !== roundHour(secret, 20_000, limits) || roundHour("0x" + "33".repeat(32), 20_000, limits) !== roundHour(secret, 20_000, limits), "another secret gives another hour");

  // revenue arrives: 0.2 HYPE, so the budget after split() is 60% of it more
  await sendAndLog(pub, "0.2 HYPE of revenue to the buyback", me.wallet.sendTransaction({ to: BB, value: parseEther("0.2") }));

  // the next Friday, then the Saturday after it
  let day = Math.floor((await now()) / DAY) + 1;
  while (day % 7 !== 1) day++;
  await goTo(day * DAY + 12 * 3600);
  const strict = createBuybackJob({ publicClient: pub, account: KEEPER, send, buyback: BB, minBudget: parseEther("1000"), secret });
  assert(!isSaturday(await now()) && (await strict.tick(await now())).did === "nothing", "on a Friday the job does nothing");

  // Saturday 1: the minimum is far above the budget, so the round is skipped once the hour comes
  const sat1 = day + 1;
  const h1 = roundHour(secret, sat1, limits);
  const budget0 = await read("budget");
  for (let ts = sat1 * DAY + 60; ts < (sat1 + 1) * DAY; ts += 300) {
    await goTo(ts);
    const r = await strict.tick(ts);
    if (r.did === "skipped") {
      assert(ts >= sat1 * DAY + h1 * 3600, `skipped at ${new Date(ts * 1000).toISOString().slice(11, 16)} UTC, the hidden hour being ${h1}:00`);
      break;
    }
    assert(r.did !== "bought", "never buys under the minimum");
  }
  const budget1 = await read("budget");
  assert(budget1 - budget0 >= (parseEther("0.2") * 6000n) / 10_000n, `split() ran at the hour (budget ${formatEther(budget0)} to ${formatEther(budget1)} HYPE) and the budget waits for next week`);
  assert(strict.busy((sat1 + 1) * DAY - 60) === false, "a skipped Saturday doesn't keep the keeper awake");

  // Saturday 2: the minimum is met, so the round runs
  const sat2 = sat1 + 7;
  const h2 = roundHour(secret, sat2, limits);
  const job = createBuybackJob({ publicClient: pub, account: KEEPER, send, buyback: BB, minBudget: parseEther("0.01"), secret });
  const startAt = sat2 * DAY + h2 * 3600;
  const buys = [];
  const observed = [];
  for (let ts = sat2 * DAY + 60; ts < (sat2 + 1) * DAY; ts += 300) {
    await goTo(ts);
    const before = Number(await pub.readContract({ address: BB, abi: [{ type: "function", name: "obsCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }], functionName: "obsCount" }));
    const r = await job.tick(ts);
    const after = Number(await pub.readContract({ address: BB, abi: [{ type: "function", name: "obsCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }], functionName: "obsCount" }));
    if (after > before) observed.push(ts);
    if (r.did === "bought") buys.push({ ts, amount: r.amount });
    if (r.did === "done") break;
  }
  console.log(`  Saturday ${h2}:00 UTC round: ${observed.length} samples, ${buys.length} buys of ${buys.map((b) => formatEther(b.amount)).join(", ")} HYPE`);
  assert(observed.length >= 4 && observed[0] >= startAt - window, "price samples start only within the window before the hour");
  assert(buys.length > 0 && buys[0].ts >= startAt, `the first buy came at or after the hidden hour (${new Date(buys[0].ts * 1000).toISOString().slice(11, 16)} UTC)`);
  assert(buys.every((b, i) => i === 0 || b.ts - buys[i - 1].ts >= Number(limits.minGap)), "buys at least minGap apart");
  const spent = buys.reduce((a, b) => a + b.amount, 0n);
  assert(spent <= limits.maxPerDay && buys.every((b) => b.amount <= limits.maxPerBuy), `${formatEther(spent)} HYPE spent, within the day's cap`);
  assert(buys.every((b) => isSaturday(b.ts)), "every buy on the Saturday");
  // the Sunday after: nothing
  await goTo((sat2 + 1) * DAY + 3600);
  assert((await job.tick(await now())).did === "nothing", "on Sunday the job does nothing");

  writeMeasurements("part26-buyback-saturday", { hour: h2, samples: observed.length, buys: buys.length, spentHype: formatEther(spent), seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nPart 26 passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  anvil.stop();
}
process.exit(0);
