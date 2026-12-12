// node --test services/keeper/stage.test.mjs (needs anvil: ~/.foundry/bin)
// Staged sends through the keeper's relay against GloamProofStage's real code (read from Elysium mainnet,
// fixtures/GloamProofStage.runtime.hex): a call too large for one transaction is written in parts, forward()
// rebuilds it, and the target gets exactly the call. Tried with one, two and three proof-sized calls.
import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createPublicClient, createWalletClient, http, keccak256, toHex, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { randomBytes } from "node:crypto";
import { PROOF_STAGE_ADDRESS, cloakStagePlan } from "@cloakely/sdk";
import { createGloamRelay } from "./gloam.mjs";

const PORT = 18545 + Math.floor(Math.random() * 1000);
const RPC = `http://127.0.0.1:${PORT}`;
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // anvil's first key
// a sink: stores keccak256(calldata) in slot 0 (calldatacopy, keccak256, sstore)
const SINK_CODE = "0x366000600037366000206000550000";
const SINK = "0x000000000000000000000000000000000000c10a";
const chain = defineChain({ id: 99801, name: "anvil", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });

let anvil;
const rpc = async (method, params) => (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
test.before(async () => {
  anvil = spawn(`${homedir()}/.foundry/bin/anvil`, ["--port", String(PORT), "--chain-id", "99801", "--gas-limit", "32000000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try { if (await rpc("eth_chainId", [])) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  await rpc("anvil_setCode", [PROOF_STAGE_ADDRESS, readFileSync(new URL("./fixtures/GloamProofStage.runtime.hex", import.meta.url), "utf8").trim()]);
  await rpc("anvil_setCode", [SINK, SINK_CODE]);
});
test.after(() => anvil?.kill());

const clients = () => {
  const account = privateKeyToAccount(KEY);
  return { publicClient: createPublicClient({ chain, transport: http(RPC) }), walletClient: createWalletClient({ account, chain, transport: http(RPC) }) };
};

for (const [what, n] of [["a call that fits", 30_000], ["one proof's call (156 KB)", 156_000], ["two proofs (312 KB)", 312_000], ["three proofs (420 KB)", 420_000]]) {
  test(`${what}: the target gets exactly the call`, async () => {
    const { publicClient, walletClient } = clients();
    const logs = [];
    const relay = createGloamRelay({ publicClient, walletClient, escrows: [SINK], hourlySpendWei: 10n ** 20n, allowEscrowCall: () => true, log: (x) => logs.push(x) });
    const data = toHex(randomBytes(n));
    const plan = cloakStagePlan(99801, SINK, data);
    const hash = await relay({ kind: "escrow", to: SINK, data }, { sender: "t" });
    const tx = await publicClient.getTransaction({ hash });
    assert.equal(tx.to.toLowerCase(), plan ? PROOF_STAGE_ADDRESS.toLowerCase() : SINK);
    assert.equal(await publicClient.getStorageAt({ address: SINK, slot: "0x0" }), keccak256(data));
    if (plan) assert.match(logs.at(-1), new RegExp(`after ${plan.writes.length} staged part writes`));
  });
}

test("a retry writes only the parts not written yet", async () => {
  const { publicClient, walletClient } = clients();
  const data = toHex(randomBytes(200_000));
  const plan = cloakStagePlan(99801, SINK, data);
  // the first write lands on its own (as if the relay stopped after it)
  const h = await walletClient.sendTransaction({ to: plan.stage, data: plan.writes[0].data });
  await publicClient.waitForTransactionReceipt({ hash: h });
  const logs = [];
  const relay = createGloamRelay({ publicClient, walletClient, escrows: [SINK], hourlySpendWei: 10n ** 20n, allowEscrowCall: () => true, log: (x) => logs.push(x) });
  await relay({ kind: "escrow", to: SINK, data }, { sender: "t" });
  assert.equal(await publicClient.getStorageAt({ address: SINK, slot: "0x0" }), keccak256(data));
  assert.match(logs.at(-1), new RegExp(`after ${plan.writes.length - 1} staged part writes`));
});

test("without GloamProofStage on the chain, a large call is refused before anything is sent", async () => {
  const { publicClient, walletClient } = clients();
  const code = await publicClient.getCode({ address: PROOF_STAGE_ADDRESS });
  await rpc("anvil_setCode", [PROOF_STAGE_ADDRESS, "0x"]);
  try {
    const before = await publicClient.getTransactionCount({ address: walletClient.account.address });
    const relay = createGloamRelay({ publicClient, walletClient, escrows: [SINK], hourlySpendWei: 10n ** 20n, allowEscrowCall: () => true });
    await assert.rejects(relay({ kind: "escrow", to: SINK, data: toHex(randomBytes(156_000)) }), /cannot send post-quantum payments yet/);
    assert.equal(await publicClient.getTransactionCount({ address: walletClient.account.address }), before);
  } finally {
    await rpc("anvil_setCode", [PROOF_STAGE_ADDRESS, code]);
  }
});

test("a call over the relay's size limit is refused", async () => {
  const { publicClient, walletClient } = clients();
  const relay = createGloamRelay({ publicClient, walletClient, escrows: [SINK] });
  await assert.rejects(relay({ kind: "escrow", to: SINK, data: toHex(randomBytes(600_001)) }), /too large/);
});
