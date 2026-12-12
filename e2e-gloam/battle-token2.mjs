// Battle-test of CloakBuyback on testnet, part 2 (D-08, docs/token/TESTNET.md section 4, "CloakBuyback"): the price
// guards and the open buy, live. Part 1 is battle-token.mjs.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/battle-token2.mjs --record deployments/elysium-testnet-token.json
//
// What it checks:
//   - one pushed price sample among honest ones doesn't move the median;
//   - with the pool's price pushed more than 1% off the median, buy() is refused (PriceOff), keeper or not;
//   - with the price brought back, anyone (not the keeper) can buy once the keeper hasn't bought for 2 days, and the
//     buy burns 75% in the same transaction.
// It pushes the price with TestPriceMover (a plain public v4 swap, deployed once and kept in the record as
// `priceMover`), the way any trader could. Key: DEPLOYER_PK (the testnet main wallet). The stranger's key lives only
// in memory. Takes about 20 minutes (samples 5 minutes apart). Spends about 0.02 test HYPE.
import { readFileSync, writeFileSync } from "node:fs";
import { BaseError, ContractFunctionRevertedError, createWalletClient, formatEther, http, parseAbi, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { chainFor, clients, ourArtifact, sendAndLog } from "./lib.mjs";

const RPC = "https://testnet-rpc.elysium.kinetiq.xyz";
const ri = process.argv.indexOf("--record");
const recPath = process.argv[ri + 1];
const rec = JSON.parse(readFileSync(recPath, "utf8"));
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const { pub, wallet, account } = clients(RPC, raw.startsWith("0x") ? raw : `0x${raw}`, 99801);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)", "function approve(address, uint256) returns (bool)"]);
const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback").abi;
const MOVER = ourArtifact("TestPriceMover.sol", "TestPriceMover");
const rd = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const send = async (label, address, abi, functionName, args = [], value, w = wallet, acct = account) =>
  (await sendAndLog(pub, label, w.writeContract({ address, abi, functionName, args, value, account: acct }))).transactionHash;
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const log = [];
let failed = 0;
function result(check, ok, tx = "", note = "") {
  log.push({ check, ok, tx, note });
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${check}${tx ? ` ${tx}` : ""}${note ? ` (${note})` : ""}`);
}
async function refused(address, abi, functionName, args, from, error) {
  try {
    await pub.simulateContract({ address, abi, functionName, args, account: from });
    return false;
  } catch (e) {
    const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    return (r?.data?.errorName ?? r?.reason ?? "") === error;
  }
}

const { cloak, buyback } = rec;
const key = { currency0: "0x0000000000000000000000000000000000000000", currency1: cloak, fee: rec.pool.fee, tickSpacing: rec.pool.tickSpacing, hooks: rec.pool.hooks };
console.log(`battle-test part 2 from ${account.address}, ${formatEther(await pub.getBalance({ address: account.address }))} HYPE`);

// the price mover, once
let mover = rec.priceMover;
if (!mover) {
  const r = await sendAndLog(pub, "deploy TestPriceMover", wallet.deployContract({ abi: MOVER.abi, bytecode: MOVER.bytecode, args: [rec.pool.poolManager], account }));
  mover = r.contractAddress;
  rec.priceMover = mover;
  writeFileSync(recPath, JSON.stringify(rec, null, 2) + "\n");
  console.log(`TestPriceMover at ${mover}`);
}

const gap = Number(await rd(buyback, BB, "obsGap"));
const sample = async (label) => {
  const n0 = await rd(buyback, BB, "obsCount");
  const tx = await send(label, buyback, BB, "observe");
  if ((await rd(buyback, BB, "obsCount")) === n0) throw new Error(`${label} wasn't recorded`);
  return tx;
};
const spot = async () => (await rd(buyback, BB, "poolState"))[0];
const priceOf = (sp) => (sp * sp * 10n ** 18n) >> 192n; // tCLOAK per HYPE, 18 decimals
const pct = (a, b) => Number(((a > b ? a - b : b - a) * 1_000_000n) / b) / 10_000;

// ── three honest samples, 5 minutes apart ──
const honest = [];
for (let i = 0; i < 3; i++) {
  if (i > 0) await sleep(gap + 15);
  honest.push(await sample(`honest sample ${i + 1}`));
}
const [med0] = await rd(buyback, BB, "median");
const sp0 = await spot();

// ── push the price about 3% (buy tCLOAK with HYPE, which lowers tCLOAK per HYPE) ──
await sleep(gap + 15);
const target = (sp0 * 985n) / 1000n; // sqrt price down 1.5%: the price about 3%
const push = await send("push the price", mover, MOVER.abi, "move", [key, true, parseEther("0.05"), target], parseEther("0.05"));
const spPushed = await spot();
result(`price pushed ${pct(priceOf(spPushed), priceOf(sp0))}% off`, pct(priceOf(spPushed), priceOf(med0)) > 1, push);

// a pushed sample among honest ones
const pushedSample = await sample("pushed sample");
const [med1, n1] = await rd(buyback, BB, "median");
result(`median of ${n1} samples (3 honest, 1 pushed) moved ${pct(priceOf(med1), priceOf(med0))}%, inside the 1% band`, pct(priceOf(med1), priceOf(med0)) < 1, pushedSample);

// buying at the pushed price is refused, for the keeper and for anyone
result("buy() at a price pushed over 1% is refused (keeper)", await refused(buyback, BB, "buy", [], account.address, "PriceOff"));
const [amt] = await rd(buyback, BB, "nextBuy");
result("nextBuy() offers nothing at the pushed price", amt === 0n);

// ── bring it back ──
await send("approve the mover", cloak, ERC20, "approve", [mover, parseEther("1000000000")]);
const back = await send("bring the price back", mover, MOVER.abi, "move", [key, false, parseEther("1000000"), sp0]);
const spBack = await spot();
result(`price back within ${pct(priceOf(spBack), priceOf(sp0))}% of before`, pct(priceOf(spBack), priceOf(med1)) <= 1, back);

// ── anyone may buy after 2 days with no keeper buy ──
const strangerAcct = privateKeyToAccount(generatePrivateKey());
const sw = createWalletClient({ chain: chainFor(RPC, 99801), account: strangerAcct, transport: http(RPC) });
await sendAndLog(pub, "gas for the stranger", wallet.sendTransaction({ to: strangerAcct.address, value: parseEther("0.003"), account }));
const lastKeeper = Number(await rd(buyback, BB, "keeperClockAt"));
const s0 = await rd(cloak, ERC20, "totalSupply");
const c0 = await rd(buyback, BB, "cloakBought");
const buyTx = await send("a stranger buys", buyback, BB, "buy", [], undefined, sw, strangerAcct);
const got = (await rd(buyback, BB, "cloakBought")) - c0;
const burned = s0 - (await rd(cloak, ERC20, "totalSupply"));
result(
  `anyone can buy ${((Date.now() / 1000 - lastKeeper) / 86400).toFixed(1)} days after the keeper's last buy: ${formatEther(got)} tCLOAK, 75% burned`,
  got > 0n && burned === (got * 7500n) / 10000n,
  buyTx
);
// any buy restarts the 2-day clock, so the open door shuts again for everyone but the keeper
result("after that buy, anyone else is refused again for 2 days (NotKeeper)", await refused(buyback, BB, "buy", [], strangerAcct.address, "NotKeeper"));

// give the stranger's leftover gas back
const left = await pub.getBalance({ address: strangerAcct.address });
const price = await pub.getGasPrice();
if (left > price * 30_000n) await sw.sendTransaction({ to: account.address, value: left - price * 30_000n, account: strangerAcct }).catch(() => {});

const bal = formatEther(await pub.getBalance({ address: account.address }));
console.log(`\n${failed === 0 ? "every check passed" : `${failed} FAILED`}. Balance now ${bal} HYPE.`);
writeFileSync(new URL("./battle-token2.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), part: 2, priceMover: mover, honest, log }, null, 1));
process.exit(failed ? 1 : 0);
