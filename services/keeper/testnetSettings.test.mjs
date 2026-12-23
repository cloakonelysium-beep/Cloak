import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deploymentFor, privateConfigFor } from "@cloakely/sdk";
import { applyTestnetSettings, recordSettings } from "./testnetSettings.mjs";

const quiet = () => {};
const hosted = { CHAIN_ID: "99801", RENDER_EXTERNAL_URL: "https://keeper.example", KEEPER_PK: "secret", CORS_ORIGINS: "https://a.example", FACTORY: "0xold", GLOAM_ESCROWS: "0xold", GLOAM_LAUNCH_VAULT2: "0xold", BUYBACK: "0xold" };
const R = JSON.parse(readFileSync(new URL("../../deployments/elysium-testnet.json", import.meta.url), "utf8"));

test("the hosted testnet keeper takes the record's addresses over its own", () => {
  const env = { ...hosted };
  assert.equal(applyTestnetSettings(env, recordSettings, quiet), true);
  assert.equal(env.FACTORY, R.CloakFactory);
  assert.equal(env.GLOAM_LAUNCH_VAULT, R.CloakLaunchVault);
  const escrows = env.GLOAM_ESCROWS.split(",");
  for (const a of [R.CloakRouter, R.CloakBids, R.CloakReceive, R.CloakBatcher, R.CloakFundsGate, R.CloakGovernor, ...R.previousRouters.map((r) => r.address)]) assert.ok(escrows.includes(a), a);
  assert.equal(env.GLOAM_LAUNCH_VAULT2, undefined);
  assert.equal(env.BUYBACK, undefined);
  assert.equal(env.KEEPER_PK, "secret");
  assert.equal(env.CORS_ORIGINS, "https://a.example");
});

test("mainnet, local runs, forks and the opt-out keep their own values", () => {
  for (const x of [{ CHAIN_ID: "99901" }, { RENDER_EXTERNAL_URL: undefined }, { KEEPER_SETTINGS: "env" }, { RPC_URL: "http://127.0.0.1:8545" }]) {
    const env = { ...hosted, ...x };
    const before = { ...env };
    assert.equal(applyTestnetSettings(env, () => assert.fail("not read"), quiet), false);
    assert.deepEqual(env, before);
  }
});

test("a record that can't be read leaves the service's values, and BUYBACK=0 stays off", () => {
  const env = { ...hosted };
  assert.equal(applyTestnetSettings(env, () => { throw new Error("gone"); }, quiet), false);
  assert.deepEqual(env, hosted);
  const off = { ...hosted, BUYBACK: "0" };
  applyTestnetSettings(off, recordSettings, quiet);
  assert.equal(off.BUYBACK, "0");
});

test("the app's testnet addresses are the deploy record's", () => {
  const D = deploymentFor(99801);
  const same = (a, b, what) => assert.equal(String(a).toLowerCase(), String(b).toLowerCase(), `${what}: packages/sdk/src/deployments.ts and deployments/elysium-testnet.json differ`);
  same(D.factory, R.CloakFactory, "factory");
  same(D.gloam.gloamVault, R.gloamVault, "Gloam's vault");
  same(D.gloam.launchVault, R.CloakLaunchVault, "launch vault");
  same(D.gloam.ecosystemVault, R.CloakEcosystemVault, "ecosystem vault");
  same(D.gloam.batcherV4, R.CloakBatcher, "batcher");
  same(D.gloam.bids, R.CloakBids, "bids");
  same(D.gloam.receive, R.CloakReceive, "receive");
  same(D.gloam.fundsGate, R.CloakFundsGate, "funds gate");
  same(D.gloam.baseline.router, R.CloakRouter, "router");
  same(D.gloam.baseline.settings, R.CloakRouterSettings, "router settings");
  same(D.gloam.baseline.quoter, R.CloakQuoter, "quoter");
  same(D.gloam.baseline.tradeFee, R.CloakTradeFee, "trade fee");
  if (R.CloakBuyFee) same(D.gloam.baseline.buyFee, R.CloakBuyFee, "buy fee");
  same(D.token.buyback, R.CloakBuyback, "buyback");
  same(D.token.governor, R.CloakGovernor, "governor");
  same(D.premiumDropFactory ?? D.dropFactory, R.CloakDropFactory, "drop factory");
  same(D.premiumEscrowDropFactory ?? D.escrowDropFactory, R.CloakEscrowDropFactory, "escrow drop factory");
  same(D.otc.saleFactory, R.otc.saleFactory, "OTC sale factory");
  same(privateConfigFor(D).routerV5, R.CloakRouter, "the router the app trades through");
});
