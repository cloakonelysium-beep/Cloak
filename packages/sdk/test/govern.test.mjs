// The SDK's governor ABI must match the contract it calls, and its helpers the contract's maths.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { toFunctionSelector, keccak256, toBytes } from "viem";
import { CLOAK_GOVERNOR_ABI, voteWeight, lockPeriods, proposalContent, GovChoice, GOV_STATES } from "../dist/index.js";

const ART = new URL("../../../contracts-gloam/out/CloakGovernor.sol/CloakGovernor.json", import.meta.url);

test("every governor function the SDK calls exists in the contract, with the same signature", { skip: !existsSync(ART) && "build contracts-gloam first" }, () => {
  const abi = JSON.parse(readFileSync(ART, "utf8")).abi;
  const have = new Set(abi.filter((x) => x.type === "function").map((f) => toFunctionSelector(f)));
  for (const f of CLOAK_GOVERNOR_ABI.filter((x) => x.type === "function")) {
    assert.ok(have.has(toFunctionSelector(f)), `${f.name} is not in CloakGovernor with this signature`);
  }
});

test("vote weight and lock periods follow the contract (0.1x, then 1x..6x for 1..32 periods)", () => {
  assert.equal(voteWeight(1000n, 0), 100n);
  for (let c = 1; c <= 6; c++) assert.equal(voteWeight(1000n, c), 1000n * BigInt(c));
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(lockPeriods), [0, 1, 2, 4, 8, 16, 32]);
  assert.throws(() => voteWeight(1n, 7));
});

test("choices and states line up with the contract's enums", () => {
  assert.equal(GovChoice.Aye, 1);
  assert.equal(GovChoice.Nay, 2);
  assert.equal(GovChoice.Abstain, 3);
  assert.equal(GOV_STATES[3], "Deciding");
  assert.equal(GOV_STATES[8], "Killed");
});

test("a proposal's content is the keccak of its text", () => {
  assert.equal(proposalContent("Raise the buyback's daily limit"), keccak256(toBytes("Raise the buyback's daily limit")));
});
