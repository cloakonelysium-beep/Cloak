// The SDK's governor ABI must match the contract it calls, and its helpers the contract's maths.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { concat, encodeFunctionData, keccak256, toBytes, toFunctionSelector, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CLOAK_GOVERNOR_ABI, voteWeight, lockPeriods, proposalContent, GovChoice, GOV_STATES, cloakStagePlan, govFind } from "../dist/index.js";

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

test("a person's actions are found from the chain alone: theirs with something left, nobody else's", async () => {
  const [mine, other] = [generatePrivateKey(), generatePrivateKey()];
  const core = (k) => ({ exitKeyFor: (n) => keccak256(concat([k, n])) });
  const acct = (i) => toHex(i, { size: 20 });
  const word = (i) => toHex(i, { size: 32 });
  const keyOf = (k, i) => ({ nullifier: word(i), amount: 5n, ownerKey: privateKeyToAccount(core(k).exitKeyFor(word(i))).address, fallbackTo: acct(9), exitAfter: 1n, action: word(1) });
  const E18 = 10n ** 18n;
  const at = {
    1: { key: keyOf(mine, 1), kind: 3, amount: E18 }, // a vote of mine
    2: { key: keyOf(other, 2), kind: 3, amount: E18 }, // someone else's
    3: { key: keyOf(mine, 3), kind: 3, amount: 0n }, // mine, already back
    4: { key: keyOf(mine, 4), kind: 2, amount: E18, votedAmount: E18 }, // my deposit on a rejected proposal: burned
  };
  const opened = [];
  const calls = {};
  for (const i of [1, 2, 3, 4]) {
    const { key, kind } = at[i];
    const spend = { proof: toHex(i, { size: 60_000 }), root: word(0), nullifier: key.nullifier, amount: 5n };
    calls[i] = kind === 2 ? encodeFunctionData({ abi: CLOAK_GOVERNOR_ABI, functionName: "placeDecisionDeposit", args: [spend, key, 0n] }) : encodeFunctionData({ abi: CLOAK_GOVERNOR_ABI, functionName: "vote", args: [spend, key, 0n, 1, 1] });
  }
  // as the relay sends them: too large for one transaction, so in two steps through Gloam's proof stage
  const plan = cloakStagePlan(99901, acct(6), calls[1], { maxTxBytes: 30_000 });
  assert.ok(plan.parts.length > 1);
  const publicClient = {
    getBlockNumber: async () => 100n,
    getContractEvents: async ({ eventName, args }) => {
      const all = [1, 2, 3, 4, 1];
      if (eventName !== "Unshielded") return all.map((i) => ({ eventName: at[i].kind === 2 ? "DecisionDeposit" : "Voted", args: { account: acct(i), id: 0n }, transactionHash: word(i) }));
      assert.ok(args.to.length >= 3, "the vault is asked about everyone's accounts, not only mine");
      return args.to.map((to) => ({ args: { to, nullifier: word(Number(to)) }, transactionHash: word(Number(to)) }));
    },
    getTransaction: async ({ hash }) => {
      opened.push(Number(hash));
      return Number(hash) === 1 ? { to: plan.stage, input: plan.forward } : { to: acct(6), input: calls[Number(hash)] };
    },
    getCode: async ({ address }) => concat(["0x00", plan.parts[plan.addresses.indexOf(address)]]),
    readContract: async ({ functionName, args }) => {
      if (functionName === "cloak") return acct(7);
      if (functionName === "positionOf") return { proposalId: 0n, choice: 1, conviction: 1, removed: false, votedAmount: 0n, ...at[Number(args[0])] };
      if (functionName === "proposal") return { state: GOV_STATES.indexOf("Rejected") };
      return 0n; // freeAt, HYPE owed
    },
    simulateContract: async () => ({ result: 0n }),
  };
  const spentNoteList = () => [1, 3, 4].map((i) => ({ nullifier: BigInt(i) }));
  const run = (skip) => govFind({ ...core(mine), spentNoteList, config: { publicClient, pool: acct(8) } }, acct(6), 0n, skip);
  const found = await run();
  assert.deepEqual(found.map((r) => [r.account, r.kind, r.key]), [[acct(1), "vote", at[1].key]]);
  assert.deepEqual(opened, [1], "only the one with something left is opened");
  assert.deepEqual(await run(new Set([acct(1)])), []);
});
