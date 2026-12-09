// Cloak OTC gasless sales (docs/specs/OTC.md, Bob's decisions Dec 9): a seller with no gas signs a sale, and the
// keeper sends it (CloakOtcTokenSaleFactory.createSaleFor), paying the deposit's gas, repaid from the sale's proceeds.
// The keeper can change nothing the seller signed; the factory checks the signature against every term.
//
// Limits, so it can't be used to drain the keeper:
//   - only tokens on CloakOtcTokenList (the factory refuses others; checked here first so no gas is spent);
//   - the sale must be worth at least OTC_MIN_SALE HYPE at its floor (default 1), and the seller must hold the tokens
//     and have approved the factory (or sent a permit), checked by simulating before sending;
//   - one gasless sale per seller address per day;
//   - the gas the seller agreed to repay (`gasOwed`) must cover at least OTC_MIN_GAS_OWED (default 0.003 HYPE);
//   - an hourly budget of sends (OTC_PER_HOUR, default 20).
//
//   POST /otc/sale {params, token, lotSize, name, symbol, details, gasless} -> {sale, txHash}
import { parseEther } from "viem";

const FACTORY_ABI = [
  {
    type: "function",
    name: "createSaleFor",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "p",
        type: "tuple",
        components: ["address creator", "uint32 supply", "uint32 maxPerBid", "uint16 numTicks", "uint16 wlBoostBps", "uint16 royaltyBps", "uint64 gtdEnd", "uint64 commitEnd", "uint64 revealEnd", "uint64 tlockRound", "uint128 floor", "uint128 tickSize", "uint128 gtdPrice", "bytes32 gtdRoot", "bytes32 wlRoot"].map((x) => ({ type: x.split(" ")[0], name: x.split(" ")[1] })),
      },
      { name: "token", type: "address" },
      { name: "lotSize", type: "uint256" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "details", type: "string" },
      {
        name: "g",
        type: "tuple",
        components: ["address seller", "uint256 gasOwed", "uint256 deadline", "bytes sig", "uint256 permitDeadline", "uint8 v", "bytes32 r", "bytes32 s"].map((x) => ({ type: x.split(" ")[0], name: x.split(" ")[1] })),
      },
    ],
    outputs: [{ type: "address" }],
  },
  { type: "function", name: "tokens", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
];
const LIST_ABI = [{ type: "function", name: "allowed", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }] }];

const DAY_MS = 86_400_000;

export function createOtcGasless({ publicClient, walletClient, factory, minSale = parseEther(process.env.OTC_MIN_SALE ?? "1"), minGasOwed = parseEther(process.env.OTC_MIN_GAS_OWED ?? "0.003"), perHour = Number(process.env.OTC_PER_HOUR ?? 20), now = () => Date.now(), log = () => {} }) {
  const lastBySeller = new Map();
  let hour = { start: now(), n: 0 };
  const fail = (status, message) => Object.assign(new Error(message), { status });
  const big = (v) => (typeof v === "bigint" ? v : BigInt(v));

  /** The body as JSON gives numbers as strings: back to the types the factory takes. */
  function decode(b) {
    if (!b || typeof b !== "object" || !b.params || !b.gasless) throw fail(400, "malformed request");
    const p = b.params;
    const params = { ...p, supply: Number(p.supply), maxPerBid: Number(p.maxPerBid), numTicks: Number(p.numTicks), wlBoostBps: Number(p.wlBoostBps), royaltyBps: Number(p.royaltyBps), gtdEnd: big(p.gtdEnd), commitEnd: big(p.commitEnd), revealEnd: big(p.revealEnd), tlockRound: big(p.tlockRound), floor: big(p.floor), tickSize: big(p.tickSize), gtdPrice: big(p.gtdPrice) };
    const g = b.gasless;
    const gasless = { seller: g.seller, gasOwed: big(g.gasOwed), deadline: big(g.deadline), sig: g.sig, permitDeadline: big(g.permitDeadline ?? 0), v: Number(g.v ?? 0), r: g.r, s: g.s };
    return { params, token: b.token, lotSize: big(b.lotSize), name: String(b.name ?? ""), symbol: String(b.symbol ?? ""), details: String(b.details ?? ""), gasless };
  }

  async function send(body) {
    const x = decode(body);
    const seller = String(x.gasless.seller).toLowerCase();
    if (now() - hour.start > 3_600_000) hour = { start: now(), n: 0 };
    if (hour.n >= perHour) throw fail(429, "gasless sales are busy this hour, try again later or send it from your wallet");
    if (now() - (lastBySeller.get(seller) ?? -Infinity) < DAY_MS) throw fail(429, "one gasless sale per address a day");
    if (x.gasless.gasOwed < minGasOwed) throw fail(400, "the gas to repay is below what a sale costs to send");
    if (BigInt(x.params.supply) * x.params.floor < minSale) throw fail(400, "a gasless sale must be worth at least 1 HYPE at its floor");
    const list = await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: "tokens" });
    if (!(await publicClient.readContract({ address: list, abi: LIST_ABI, functionName: "allowed", args: [x.token] }))) throw fail(400, "this token can't be sold on OTC yet");
    // every term, the signature, the holding and the approval are checked by simulating: a sale that would fail costs nothing
    let sim;
    try {
      sim = await publicClient.simulateContract({ address: factory, abi: FACTORY_ABI, functionName: "createSaleFor", args: [x.params, x.token, x.lotSize, x.name, x.symbol, x.details, x.gasless], account: walletClient.account });
    } catch (e) {
      throw fail(400, `this sale would fail: ${e.shortMessage ?? e.message}`);
    }
    hour.n++;
    lastBySeller.set(seller, now());
    const txHash = await walletClient.writeContract(sim.request);
    const r = await publicClient.waitForTransactionReceipt({ hash: txHash });
    if (r.status !== "success") throw fail(400, `reverted on chain (${txHash})`);
    log(`[otc] gasless sale ${sim.result} for ${seller}: ${txHash}`);
    return { sale: sim.result, txHash };
  }

  return { send };
}
