// The post-quantum baseline: the MCP server (agent tools) on a fork of Elysium testnet, on the SDK's baseline record
// and real post-quantum proofs. An agent calls the tools over MCP (in memory, as Claude or Cursor would over stdio):
// unlock, shield HYPE, the spending limit, a private buy of tCLOAK through CloakRouter, a private send to a second agent
// (and to its retired classic address), a withdrawal, a locked payment link claimed both ways, a payment request. The
// relay is the keeper's real Gloam relay behind HTTP (POST /gloam/relay).
//
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/baseline-mcp.mjs
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEther, parseUnits } from "viem";
import { deployments } from "@cloakely/sdk";
import { createGloamRelay } from "../services/keeper/gloam.mjs";
import { createSaleCheck, saleFactoriesOf } from "../services/keeper/sales.mjs";
import { ANVIL_KEYS, ELYSIUM_TESTNET_ID, ELYSIUM_TESTNET_RPC, GLOAM, REPO, assert, chainFor, clients, startAnvil, writeMeasurements } from "./lib.mjs";

const MCP_SDK = `${REPO}/packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm`;
const { Client } = await import(`${MCP_SDK}/client/index.js`);
const { InMemoryTransport } = await import(`${MCP_SDK}/inMemory.js`);
const { createCloakServer } = await import(`${REPO}/packages/mcp/dist/server.js`);

const D = deployments[ELYSIUM_TESTNET_ID];
if (D.layout !== "baseline") throw new Error("the SDK's testnet record isn't the baseline");
const G = D.gloam;
const B = G.baseline;
const t0 = performance.now();
const anvil = await startAnvil({ port: 8616, forkUrl: process.env.RPC_URL ?? ELYSIUM_TESTNET_RPC });
const rpcUrl = anvil.rpcUrl;
const who = (i) => clients(rpcUrl, ANVIL_KEYS[i], ELYSIUM_TESTNET_ID);
const keeper = who(8);
const pub = keeper.pub;
let http;
try {
  console.log("The baseline on a fork of Elysium testnet: the MCP server's tools");
  const relay = createGloamRelay({ isCloakSale: createSaleCheck({ publicClient: pub, ...saleFactoriesOf(D) }), publicClient: pub, walletClient: keeper.wallet, vault: G.gloamVault, launchVault: G.launchVault, ecosystemVault: G.ecosystemVault, memoBoard: G.memoBoard, escrows: [B.router, G.batcherV4, G.bids, G.receive, G.fundsGate], gloamEscrows: [B.moveRouter, B.proofStage], hourlySpendWei: parseEther("5") });
  http = createServer((req, res) => {
    let body = "";
    req.on("data", (x) => (body += x));
    req.on("end", async () => {
      try {
        const txHash = await relay(JSON.parse(body), { sender: "mcp" });
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ txHash }));
      } catch (e) {
        res.writeHead(e.status ?? 400, { "content-type": "application/json" }).end(JSON.stringify({ error: e.message }));
      }
    });
  }).listen(8617);
  const deployment = { ...D, relayerUrl: "http://127.0.0.1:8617" };
  const settingsFor = (pk) => ({
    network: "custom",
    chain: chainFor(rpcUrl, ELYSIUM_TESTNET_ID),
    rpcUrl,
    deployment,
    core: "gloam",
    gloamCircuitsDir: `${GLOAM}/app/public/circuits`,
    launchesFromBlock: D.factoryBlock,
    privateKey: pk,
    dryRun: false,
    stateDir: mkdtempSync(join(tmpdir(), "cloak-mcp-")),
    limits: { hypePerTx: parseEther("5"), hypePerDay: parseEther("20"), usdcPerTx: parseUnits("100", 6), usdcPerDay: parseUnits("1000", 6), launchesPerDay: 3 },
  });
  const connect = async (pk) => {
    const server = createCloakServer(settingsFor(pk));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "part16", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    return async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = r.content?.[0]?.text ?? "";
      if (r.isError) throw new Error(`${name}: ${text}`);
      return JSON.parse(text);
    };
  };
  const agent = await connect(ANVIL_KEYS[3]);
  const other = await connect(ANVIL_KEYS[4]);

  const u = await agent("unlock");
  assert(u.cloakAddress.startsWith("cloak:gloamr2."), `unlock gives the Gloam account's cloak: address (${u.cloakAddress.slice(0, 18)}…)`);

  const dry = await agent("shield", { asset: "HYPE", amount: "3", dry_run: true });
  assert(dry.dryRun === true, "a dry run sends nothing");
  await agent("shield", { asset: "HYPE", amount: "3" });
  const bal = await agent("private_balance");
  assert(bal.balances.HYPE === "3", `shield put 3 HYPE in the private balance (${bal.balances.HYPE})`);

  let refused = "";
  await agent("shield", { asset: "HYPE", amount: "6" }).catch((e) => (refused = e.message));
  assert(/limit|more than|per/i.test(refused), "the spending limit (5 HYPE a call) refuses a 6 HYPE shield");

  // a private buy of tCLOAK through CloakRouter, post-quantum proofs written in parts first
  const token = "tCLOAK"; // by symbol, as an agent would ask
  const q = await agent("private_swap", { token, side: "buy", amount: "0.5", dry_run: true });
  assert(q.dryRun === true, `a swap dry run quotes and sends nothing (${q.wouldSwap ?? JSON.stringify(q).slice(0, 80)})`);
  // testnet's tCLOAK pool is thin (0.5 HYPE moves it about 80%): the dry run above shows that, and with no limit by
  // default (Bob, Dec 12) the agent decides
  const sw = await agent("private_swap", { token, side: "buy", amount: "0.5" });
  assert(String(sw.sentBy ?? "").startsWith("the relayer"), `bought tCLOAK privately, sent by the relay (${sw.received} at least)`);
  const afterSwap = await agent("private_balance");
  assert(Number(afterSwap.balances.HYPE) > 2.4 && Number(afterSwap.balances.HYPE) < 2.6, `HYPE left after the buy and its buffer back: ${afterSwap.balances.HYPE}`);

  // pay a second agent privately
  const to = (await other("unlock")).cloakAddress;
  const sent = await agent("private_send", { asset: "HYPE", to, amount: "0.4" });
  assert(!sent.warning, "a send to a gloamr2 address carries no warning");
  const ob = await other("private_balance");
  assert(ob.balances.HYPE === "0.4", `the second agent got 0.4 HYPE privately (${ob.balances.HYPE})`);
  // the same agent's retired classic address (gloamr1): still paid, and the result says to ask for the new one
  const { classicReceiveTag } = await import("@gloamtrade/sdk");
  const retired = await agent("private_send", { asset: "HYPE", to: `cloak:${classicReceiveTag(to.slice("cloak:".length))}`, amount: "0.1" });
  assert(/isn.t post-quantum|gloamr2/.test(retired.warning ?? ""), `a send to a retired gloamr1 address goes through with a warning (${retired.warning})`);
  const ob2 = await other("private_balance");
  assert(ob2.balances.HYPE === "0.5", `and the 0.1 arrives (${ob2.balances.HYPE})`);

  // the second agent's short address (gloamr3, 36 characters). Its keys go on Base, which a fork of Elysium doesn't have:
  // the one read of Base is answered here with the bytes that would be there, and the SDK checks them against the address
  const { resolvePayee, shortAddressWrite } = await import("@cloakely/sdk");
  const w3 = shortAddressWrite(to);
  await resolvePayee(w3.short, { short: { client: { getCode: async () => `0x00${Buffer.from(to.split("gloamr2.")[1], "base64url").toString("hex")}` } } });
  const viaShort = await agent("private_send", { asset: "HYPE", to: w3.short, amount: "0.1" });
  assert(viaShort.to === w3.short && viaShort.pays.startsWith("gloamr2."), `a send to a short address says what it pays (${viaShort.to} pays ${viaShort.pays})`);
  const ob3 = await other("private_balance");
  assert(ob3.balances.HYPE === "0.6", `and the 0.1 arrives (${ob3.balances.HYPE})`);
  assert(ob3.cloakAddress === w3.short, "and that agent now shares its short address");
  let cut = "";
  await agent("private_send", { asset: "HYPE", to: w3.short.slice(0, -2), amount: "0.1" }).catch((e) => (cut = e.message));
  assert(/isn't valid/.test(cut), "a cut-off short address is refused before anything is proved");

  // withdraw to a fresh address
  const dest = "0x000000000000000000000000000000000000c0de";
  const destBefore = await pub.getBalance({ address: dest }); // a fork of testnet: the address may hold something already
  const w = await agent("withdraw", { asset: "HYPE", to: dest, amount: "1" });
  assert(w.arrived === "0.995 HYPE" && (await pub.getBalance({ address: dest })) - destBefore === parseEther("0.995"), `withdrew 1 HYPE, 0.995 arrived (the vault's 0.5%)`);

  // payment links: a locked link in 2 shares, claimed by the second agent into its private balance and to a wallet
  const made = await agent("create_payment_link", { asset: "HYPE", amount: "0.2", shares: 2, passcode: "open sesame", hint: "the magic words" });
  assert(made.link.includes("/claim#") && made.holds.includes("2 shares"), `a locked link in 2 shares (${made.holds})`);
  const chk = await other("check_payment_link", { link: made.link, passcode: "open sesame" });
  assert(chk.holds.HYPE === "0.2 HYPE" && chk.sharesLeft === "2 of 2", `check shows 0.2 HYPE in 2 shares (${chk.holds.HYPE}, ${chk.sharesLeft})`);
  let wrong = "";
  await other("claim_payment_link", { link: made.link, passcode: "wrong" }).catch((e) => (wrong = e.message));
  assert(wrong.length > 0, "a wrong passcode opens nothing");
  const before = (await other("private_balance")).balances.HYPE;
  const c1 = await other("claim_payment_link", { link: made.link, passcode: "open sesame" });
  assert(c1.claimed.length === 1 && c1.claimed[0].claimed === "0.1 HYPE", `one share claimed into the second agent's private balance (${c1.claimed[0].claimed})`);
  const after = (await other("private_balance")).balances.HYPE;
  assert(Number(after) - Number(before) > 0.099, `its private balance went from ${before} to ${after} HYPE`);
  const wallet2 = "0x000000000000000000000000000000000000d00d";
  const w2Before = await pub.getBalance({ address: wallet2 });
  const c2 = await other("claim_payment_link", { link: made.link, passcode: "open sesame", to: wallet2 });
  assert((await pub.getBalance({ address: wallet2 })) - w2Before === parseEther("0.0995"), `the other share went to a fresh wallet with no gas (${c2.claimed[0].claimed})`);
  const left = await other("check_payment_link", { link: made.link, passcode: "open sesame" });
  assert(left.empty && left.status === "claimed", "the link is empty once both shares are claimed");

  // a payment request: the second agent asks, the first pays it privately
  const req = await other("request_payment_link", { asset: "HYPE", amount: "0.05", note: "coffee" });
  assert(req.payTo === w3.short && req.link.length < 140, `a short request link that pays the second agent's short address (${req.link.length} characters)`);
  const b2 = Number((await other("private_balance")).balances.HYPE);
  await agent("pay_payment_request", { link: req.link });
  const a2 = Number((await other("private_balance")).balances.HYPE);
  assert(Math.abs(a2 - b2 - 0.05) < 1e-9, `paid privately (${b2} to ${a2} HYPE)`);

  writeMeasurements("baseline-mcp", { seconds: Math.round((performance.now() - t0) / 1000) });
  console.log(`\nbaseline-mcp passed in ${Math.round((performance.now() - t0) / 1000)} s`);
} finally {
  http?.close();
  anvil.stop();
}
process.exit(0);
