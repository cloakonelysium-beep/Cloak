// The launch limits on live Elysium testnet, checked against the deployed factory itself (not the app's own checks):
// a normal launch would go through, and each one past a limit is refused. Simulated calls only: nothing is sent.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/live-limits.mjs
import { Cloak, creatorShare, deployments, poolReserve } from "@cloakely/sdk";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, clients } from "./lib.mjs";

const D = deployments[ELYSIUM_TESTNET_ID];
const { pub, account } = clients(ELYSIUM_TESTNET_RPC, ANVIL_KEYS[3], ELYSIUM_TESTNET_ID);
let failed = 0;
const E18 = 10n ** 18n;
const DAY = 86400;
const now = Number((await pub.getBlock()).timestamp);

// the exact call the app makes, taken from the SDK before it's sent
let call;
const taken = new Error("taken");
const wallet = { account, writeContract: async (c) => { call = c; throw taken; } };
const sale = 1_000_000n * E18;
const good = { premium: true, name: "Limits", symbol: "LIM", saleSupply: sale, minPrice: 10n ** 9n, tickSize: 10n ** 9n, numTicks: 50, commitEnd: now + 3600, revealEnd: now + 7200, lpBps: 8000, creatorAlloc: creatorShare(sale, 8000, 2000), creatorVestSecs: 30 * DAY };
await Cloak.forNetwork(pub, wallet, D).createLaunch(good).catch((e) => { if (e !== taken) throw e; });
const [name, symbol, alloc, vest, params, uri] = call.args;
const reserve = (bps) => poolReserve(sale, bps);

const tryIt = async (o = {}) =>
  pub.simulateContract({ address: call.address, abi: call.abi, functionName: "createLaunch", account, args: [name, symbol, o.alloc ?? alloc, BigInt(o.vest ?? vest), { ...params, ...o.params }, uri] }).then(() => null, (e) => (e.cause?.reason ?? e.cause?.data?.errorName ?? e.shortMessage ?? e.message).slice(0, 90));
const check = async (what, want, o) => {
  const why = await tryIt(o);
  // a node error isn't a refusal: only the contract's own answer counts
  const ok = want === "ok" ? why === null : why !== null && !/rate limit|request failed|timed? ?out/i.test(why);
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}: ${why === null ? "accepted" : `refused (${why})`}`);
};
await check("a normal launch, the creator share at its cap", "ok");
await check("a pool given 50% of the raise", "ok", { alloc: creatorShare(sale, 5000, 2000), params: { lpBps: 5000, lpReserve: reserve(5000) } });
await check("a pool given 49.99%", "no", { alloc: 0n, vest: 0n, params: { lpBps: 4999, lpReserve: reserve(4999) } });
await check("bidding for 31 days", "no", { params: { commitEnd: BigInt(now + 31 * DAY), revealEnd: BigInt(now + 31 * DAY + 3600) } });
await check("a creator share one token over the cap", "no", { alloc: alloc + E18 });
await check("the same share with a pool reserve ten times too big", "no", { alloc: alloc * 2n, params: { lpReserve: reserve(8000) * 10n } });
await check("a creator share vesting over 29 days", "no", { vest: 29n * BigInt(DAY) });
await check("a reveal window of 4 minutes", "no", { params: { revealEnd: params.commitEnd + 240n } });
await check("a reveal window of 8 days", "no", { params: { revealEnd: params.commitEnd + BigInt(8 * DAY) } });
console.log(failed ? `\n${failed} FAILED` : "\nEvery limit holds on the live factory.");
process.exit(failed ? 1 : 0);
