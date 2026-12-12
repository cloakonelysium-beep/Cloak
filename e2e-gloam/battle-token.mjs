// Battle-test of the $CLOAK stack on testnet (D-08, docs/token/TESTNET.md section 4): the burner and the buyback, live.
// Each check either sends a real transaction from the right wallet (and checks the result on chain) or simulates the
// call from a stranger's address (and checks the contract refuses it, with the error it should give). Prints a log
// with every transaction hash for TESTNET.md.
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/battle-token.mjs --record deployments/elysium-testnet-token.json
//
// Key: DEPLOYER_PK (the testnet main wallet: treasury and keeper). Takes about 25 minutes (price samples 5 minutes
// apart). Spends about 0.03 test HYPE.
import { readFileSync, writeFileSync } from "node:fs";
import { BaseError, ContractFunctionRevertedError, formatEther, parseAbi, parseEther } from "viem";
import { clients, ourArtifact, sendAndLog } from "./lib.mjs";

const ri = process.argv.indexOf("--record");
const rec = JSON.parse(readFileSync(process.argv[ri + 1], "utf8"));
const raw = process.env.DEPLOYER_PK?.trim();
if (!raw) throw new Error("set DEPLOYER_PK");
const { pub, wallet, account } = clients("https://testnet-rpc.elysium.kinetiq.xyz", raw.startsWith("0x") ? raw : `0x${raw}`, 99801);
const STRANGER = "0x000000000000000000000000000000000000bEEF";
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)", "function transfer(address, uint256) returns (bool)"]);
const BB = ourArtifact("CloakBuyback.sol", "CloakBuyback").abi;
const BURN = ourArtifact("CloakBurner.sol", "CloakBurner").abi;
const rd = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const send = async (label, address, abi, functionName, args = [], value) => (await sendAndLog(pub, label, wallet.writeContract({ address, abi, functionName, args, value, account }))).transactionHash;
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const log = [];
let failed = 0;
function result(check, ok, tx = "", note = "") {
  log.push({ check, ok, tx, note });
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${check}${tx ? ` ${tx}` : ""}${note ? ` (${note})` : ""}`);
}

/** Simulate `fn` from `from`; true if it reverts with `error` (a custom error name, or a revert string). */
async function refused(address, abi, functionName, args, from, error) {
  try {
    await pub.simulateContract({ address, abi, functionName, args, account: from });
    return false;
  } catch (e) {
    const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    const name = r?.data?.errorName ?? r?.reason ?? "";
    return name === error;
  }
}

const { cloak, burner, buyback } = rec;
console.log(`battle-test on testnet from ${account.address}, ${formatEther(await pub.getBalance({ address: account.address }))} HYPE`);

// ── CloakBurner ──
{
  const s0 = await rd(cloak, ERC20, "totalSupply");
  const b0 = await rd(burner, BURN, "burnedFromSupply");
  await send("tCLOAK to the burner", cloak, ERC20, "transfer", [burner, parseEther("1000")]);
  const tx = await send("burn()", burner, BURN, "burn");
  const s1 = await rd(cloak, ERC20, "totalSupply");
  result("burner: 1,000 tCLOAK burned, the supply down by exactly that", s0 - s1 === parseEther("1000") && (await rd(burner, BURN, "burnedFromSupply")) - b0 === parseEther("1000"), tx);
  result("burner: burn() with nothing in it is refused", await refused(burner, BURN, "burn", [], STRANGER, "Nothing"));
}

// ── CloakBuyback: revenue in ──
{
  const t0 = await rd(buyback, BB, "hypeToTreasury");
  const g0 = await rd(buyback, BB, "budget");
  await sendAndLog(pub, "revenue", wallet.sendTransaction({ to: buyback, value: parseEther("0.02"), account }));
  const tx = await send("split()", buyback, BB, "split");
  const dt = (await rd(buyback, BB, "hypeToTreasury")) - t0;
  const dg = (await rd(buyback, BB, "budget")) - g0;
  result("buyback: 0.02 HYPE split 40 / 60 to the wei", dt === parseEther("0.008") && dg === parseEther("0.012"), tx);
  result("buyback: split() with nothing new is refused", await refused(buyback, BB, "split", [], STRANGER, "Nothing"));

  const s0 = await rd(cloak, ERC20, "totalSupply");
  await send("tCLOAK revenue to the buyback", cloak, ERC20, "transfer", [buyback, parseEther("5000")]);
  const tx2 = await send("split() burns $CLOAK revenue", buyback, BB, "split");
  result("buyback: 5,000 tCLOAK revenue all burned", s0 - (await rd(cloak, ERC20, "totalSupply")) === parseEther("5000"), tx2);
  result("buyback: sweep() refuses $CLOAK", await refused(buyback, BB, "sweep", [cloak], STRANGER, "BadPool"));
}

// ── CloakBuyback: who may do what ──
{
  const key = { currency0: "0x0000000000000000000000000000000000000000", currency1: cloak, fee: 3000, tickSpacing: 60, hooks: "0x0000000000000000000000000000000000000000" };
  result("buyback: a stranger can't sell tokens", await refused(buyback, BB, "sellToken", [key, 1n, 1n], STRANGER, "NotKeeper"));
  result("buyback: a stranger can't name the keeper", await refused(buyback, BB, "setKeeper", [STRANGER], STRANGER, "NotTreasury"));
  result("buyback: a stranger can't buy within 2 days of the deploy", await refused(buyback, BB, "buy", [], STRANGER, "NotKeeper"));
  result("buyback: a stranger can't run the swap callback", await refused(buyback, BB, "unlockCallback", ["0x"], STRANGER, "NotPoolManager"));
  const a = await send("treasury names a stranger keeper", buyback, BB, "setKeeper", [STRANGER]);
  const ok1 = (await rd(buyback, BB, "keeper")).toLowerCase() === STRANGER.toLowerCase();
  const b = await send("and back", buyback, BB, "setKeeper", [account.address]);
  result("buyback: the treasury changes the keeper and back", ok1 && (await rd(buyback, BB, "keeper")).toLowerCase() === account.address.toLowerCase(), `${a} ${b}`);
}

// ── CloakBuyback: samples and a buy ──
{
  const minObs = Number(await rd(buyback, BB, "minObs"));
  const gap = Number(await rd(buyback, BB, "obsGap"));
  const txs = [];
  for (let i = 0; i < minObs; i++) {
    if (i > 0) await sleep(gap + 15);
    txs.push(await send(`observe ${i + 1}`, buyback, BB, "observe"));
  }
  const [, n] = await rd(buyback, BB, "median");
  result(`buyback: ${minObs} price samples, ${gap / 60} minutes apart`, Number(n) >= minObs, txs.join(" "));
  const n0 = await rd(buyback, BB, "obsCount");
  await send("observe again at once", buyback, BB, "observe");
  result("buyback: a second sample within the gap isn't recorded", (await rd(buyback, BB, "obsCount")) === n0);

  const [amount, minOut] = await rd(buyback, BB, "nextBuy");
  const s0 = await rd(cloak, ERC20, "totalSupply");
  const c0 = await rd(buyback, BB, "cloakBought");
  const t0 = await rd(cloak, ERC20, "balanceOf", [rec.treasury]);
  const tx = await send("keeper buys", buyback, BB, "buy");
  const got = (await rd(buyback, BB, "cloakBought")) - c0;
  const burned = s0 - (await rd(cloak, ERC20, "totalSupply"));
  const toTreasury = (await rd(cloak, ERC20, "balanceOf", [rec.treasury])) - t0;
  result(`buyback: the keeper buys ${formatEther(got)} tCLOAK for ${formatEther(amount)} HYPE, at least ${formatEther(minOut)}`, amount > 0n && got >= minOut, tx);
  result("buyback: 75% burned in the same transaction, 25% to the treasury", burned === (got * 7500n) / 10000n && toTreasury === got - burned);
  result("buyback: a second buy within the hour is refused", await refused(buyback, BB, "buy", [], account.address, "TooSoon"));
}

const bal = formatEther(await pub.getBalance({ address: account.address }));
console.log(`\n${failed === 0 ? "every check passed" : `${failed} FAILED`}. Balance now ${bal} HYPE.`);
writeFileSync(new URL("./battle-token.last.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), log }, null, 1));
process.exit(failed ? 1 : 0);
