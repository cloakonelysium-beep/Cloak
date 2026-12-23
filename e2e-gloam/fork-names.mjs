// Buying a Gloam @name with HYPE (services/keeper/names.mjs), against a local copy of Robinhood Chain with Gloam's real
// registry, and a local chain standing in for Elysium. It never touches a live network: it only reads one to copy it.
//   NODE_USE_ENV_PROXY=1 node e2e-gloam/fork-names.mjs
import { createPublicClient, createWalletClient, formatEther, http, parseAbi, parseEther, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { claimName, gloamKeysFromBytes, quoteName, resolvePayee } from "../packages/sdk/dist/index.js";
import { createNameSales, nameClients, namePrices } from "../services/keeper/names.mjs";
import { ANVIL_KEYS, assert, startAnvil } from "./lib.mjs";

const RH = "https://rpc.mainnet.chain.robinhood.com";
const rh = await startAnvil({ port: 8661, forkUrl: RH, chainId: 4663 });
const el = await startAnvil({ port: 8662, chainId: 31337 });
try {
  const relay = privateKeyToAccount(ANVIL_KEYS[8]);
  const names = nameClients(relay, rh.rpcUrl);
  const elPub = createPublicClient({ transport: http(el.rpcUrl), pollingInterval: 100 });
  const elWallet = (key) => createWalletClient({ account: key, transport: http(el.rpcUrl) });
  const buyer = elWallet(privateKeyToAccount(ANVIL_KEYS[1]));

  // $GLOAM for the relay, from Gloam's treasury on the copy
  const GLOAM = "0xDcD885F5c60b3aD49F6D58718696417314e8724d", TREASURY = "0xB3900ac9350903218e4c7597bAb0f008F01B30B8";
  const erc = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
  const rpc = (method, params) => names.publicClient.request({ method, params });
  await rpc("anvil_impersonateAccount", [TREASURY]);
  await rpc("anvil_setBalance", [TREASURY, toHex(parseEther("10000"))]);
  await rpc("anvil_setBalance", [relay.address, toHex(parseEther("0.01"))]);
  const from = createWalletClient({ account: TREASURY, chain: names.walletClient.chain, transport: http(rh.rpcUrl) });
  await names.publicClient.waitForTransactionReceipt({ hash: await from.writeContract({ address: GLOAM, abi: erc, functionName: "transfer", args: [relay.address, parseEther("20")] }) });
  console.log("  ok  the relay holds 20 $GLOAM and 0.01 ETH on the copy");

  const sales = createNameSales({ names, pay: { publicClient: elPub, keeper: relay.address }, sendPay: (key, tx) => elWallet(key).sendTransaction({ ...tx, chain: null }), prices: namePrices("3:0.6,4:0.2,5:0.08"), secret: "test", log: (m) => console.log("     ", m) });
  // the app's own calls (SDK), answered in process as the relay's endpoint answers them
  const fetchImpl = async (url, init) => {
    try {
      return new Response(JSON.stringify(await sales[url.endsWith("quote") ? "quote" : "claim"](JSON.parse(init.body))));
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), { status: e.status ?? 503 });
    }
  };
  const address = (await gloamKeysFromBytes(new Uint8Array(32).fill(77), 99901)).pqReceiveTag;
  const holder = privateKeyToAccount(ANVIL_KEYS[3]).address;
  const refundTo = "0x00000000000000000000000000000000000ba0c5";
  const name = "cloak_fork_test";
  const q = await quoteName("http://relay", { name, years: 1, address, holder, refundTo }, fetchImpl);
  await elPub.waitForTransactionReceipt({ hash: await buyer.sendTransaction({ to: q.payTo, value: BigInt(q.order.price), chain: null }) });
  const t = Date.now();
  const r = await claimName("http://relay", q, fetchImpl);
  assert(r.done, "the name is bought");
  console.log(`  ok  bought @${name} for ${formatEther(BigInt(q.order.price))} HYPE in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  const p = await resolvePayee(`@${name}`, { names: { rpcUrls: [rh.rpcUrl] } });
  assert(p.tag === address && p.holder.toLowerCase() === holder.toLowerCase(), "it pays the buyer's own post-quantum address, and they hold it");
  console.log("  ok  the name pays the buyer's whole post-quantum address, and the buyer's own key holds it");
  assert((await elPub.getBalance({ address: q.payTo })) < parseEther("0.001"), "the payment came to the relay");
  const spent = parseEther("0.01") - (await names.publicClient.getBalance({ address: relay.address }));
  console.log(`  ok  5 $GLOAM and ${formatEther(spent)} ETH spent, ${formatEther(await names.publicClient.readContract({ address: GLOAM, abi: erc, functionName: "balanceOf", args: [relay.address] }))} $GLOAM left`);

  await quoteName("http://relay", { name: "duke", years: 1, address, holder, refundTo }, fetchImpl).then(() => assert(false, "taken"), (e) => assert(/taken/.test(e.message), e.message));
  console.log("  ok  @duke is taken, so there's no quote for it");
  const q2 = await quoteName("http://relay", { name: "cloak_fork_two", years: 1, address, holder, refundTo }, fetchImpl);
  await elPub.waitForTransactionReceipt({ hash: await buyer.sendTransaction({ to: q2.payTo, value: BigInt(q2.order.price), chain: null }) });
  await names.publicClient.waitForTransactionReceipt({ hash: await names.walletClient.writeContract({ address: GLOAM, abi: parseAbi(["function approve(address,uint256) returns (bool)"]), functionName: "approve", args: ["0x62c435CE6886fa91e3b0e91500c6dC9219723457", parseEther("5")] }) });
  const k = (await import("../packages/sdk/dist/index.js")).namePartsOf((await gloamKeysFromBytes(new Uint8Array(32).fill(5), 99901)).pqReceiveTag);
  await names.publicClient.waitForTransactionReceipt({ hash: await names.walletClient.writeContract({ address: "0x62c435CE6886fa91e3b0e91500c6dC9219723457", abi: parseAbi(["function register(string,bytes32,bytes32,address,uint256) returns (uint64)"]), functionName: "register", args: ["cloak_fork_two", k.keyX, k.keyY, TREASURY, 1n] }) });
  const r2 = await claimName("http://relay", q2, fetchImpl);
  assert(r2.refunded && (await elPub.getBalance({ address: refundTo })) > parseEther("0.0799"), "refunded");
  console.log("  ok  a name somebody else took after the payment: the HYPE went back to the buyer");
  console.log("Buying names passed");
} finally {
  rh.stop?.();
  el.stop?.();
}
