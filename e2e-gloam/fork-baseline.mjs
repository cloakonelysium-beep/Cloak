// The live baseline (live-baseline.mjs) on a local copy of Elysium testnet: the same contracts, notes, real
// post-quantum proofs and the keeper's relay code, but gas is paid in fake HYPE, so a run costs nothing real.
// anvil forks testnet at its latest block, gives the main wallet and the test account 10 HYPE each, and the baseline
// runs against it.
//
//   DEPLOYER_PK="$TESTNET_KEEPER_PK" BASELINE_KEYS=<scratch>/baseline-keys.json NODE_USE_ENV_PROXY=1 node e2e-gloam/fork-baseline.mjs [script]
// [script]: another test that reads BASELINE_RPC (fork-autoshield.mjs, fast-stale.mjs), run the same way instead.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { ELYSIUM_TESTNET_RPC, startAnvil } from "./lib.mjs";

const pk = (k) => (k.trim().startsWith("0x") ? k.trim() : `0x${k.trim()}`);
const main = privateKeyToAccount(pk(process.env.DEPLOYER_PK ?? "")).address;
const a = privateKeyToAccount(pk(JSON.parse(readFileSync(process.env.BASELINE_KEYS, "utf8"))[0])).address;
const port = Number(process.env.FORK_PORT ?? 8561);
const anvil = await startAnvil({ port, forkUrl: ELYSIUM_TESTNET_RPC });
const call = (method, params) => fetch(anvil.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
for (const who of [main, a]) await call("anvil_setBalance", [who, "0x8ac7230489e80000"]); // 10 HYPE, fake
console.log(`local copy of testnet at ${anvil.rpcUrl}, main ${main} and A ${a} given 10 fake HYPE`);
const code = await new Promise((done) => {
  const p = spawn(process.execPath, [new URL(`./${process.argv[2] ?? "live-baseline.mjs"}`, import.meta.url).pathname], { env: { ...process.env, BASELINE_RPC: anvil.rpcUrl }, stdio: "inherit" });
  p.on("exit", done);
});
anvil.stop();
process.exit(code ?? 1);
