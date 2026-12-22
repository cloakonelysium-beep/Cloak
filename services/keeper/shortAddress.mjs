// Short addresses (docs/specs/SHORT-ADDRESSES.md): a private address is about 1,700 characters (gloamr2.…), its short
// form 36 (gloamr3.…). The short one pays once the long one's public keys are written on Base, in Gloam's
// GloamProofStage. The keeper's wallet writes them when an account first asks for its address, so nobody needs ETH on
// Base. Nothing here can move money: the keys are public, and anyone may write them.
//
// What limits it: only whole post-quantum addresses, each written once, a few new ones per caller a day, and a daily
// budget in ETH, so a script making up addresses can't empty the wallet. When it can't write, the app gives the full
// address instead. The log never names an address or a caller.
import { createPublicClient, createWalletClient, fallback, formatEther, http, parseEther } from "viem";
import { base } from "viem/chains";
import { shortAddressWrite } from "@cloakely/sdk";
import { makeQueue } from "./sendQueue.mjs";

const RPCS = ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://base.drpc.org"];
const PER_CALLER = 10;
const fail = (status, message) => Object.assign(new Error(message), { status });

export function baseClients(account, urls = RPCS) {
  const transport = fallback(urls.map((u) => http(u, { timeout: 8_000, retryCount: 1 })));
  return { publicClient: createPublicClient({ chain: base, transport }), walletClient: createWalletClient({ account, chain: base, transport }) };
}

/**
 * @param publicClient, walletClient  on Base mainnet, the one chain short addresses live on (every network's accounts)
 * @param dailyWei                    the most ETH a day this spends
 * @returns {{ ensure: (tag: string, caller: string) => Promise<{ short: string, written: true }>, status: () => object }}
 */
export function createShortAddresses({ publicClient, walletClient, dailyWei = parseEther("0.0003"), perCaller = PER_CALLER, now = () => Date.now(), log = () => {} }) {
  const turn = makeQueue();
  const going = new Map(); // short -> the write under way, so two asks for one address share it
  let day = 0;
  let spent = 0n;
  let written = 0;
  let callers = new Map();
  let why = null; // why the last write didn't happen: "gas", "budget" or "base"

  function roll() {
    const d = Math.floor(now() / 86_400_000);
    if (d === day) return;
    day = d;
    spent = 0n;
    callers = new Map();
  }

  const isWritten = async (part) => ((await publicClient.getCode({ address: part })) ?? "0x") !== "0x";

  // the tip is never more than the base fee: a node that suggests a silly one would use up the day's budget at once
  async function fees() {
    const [block, tip] = await Promise.all([publicClient.getBlock(), publicClient.estimateMaxPriorityFeePerGas()]);
    const top = block.baseFeePerGas ?? 0n;
    const maxPriorityFeePerGas = tip < top ? tip : top;
    return { maxFeePerGas: 2n * top + maxPriorityFeePerGas, maxPriorityFeePerGas };
  }

  async function write({ to, data, part }) {
    try {
      const [gas, fee, balance] = await Promise.all([
        // by address, not as the signing account: viem then adds fees and a nonce, which Base's nodes refuse from a
        // wallet with no ETH, and the reason shown would be the wrong one
        publicClient.estimateGas({ account: walletClient.account.address, to, data }),
        fees(),
        publicClient.getBalance({ address: walletClient.account.address }),
      ]);
      const limit = (gas * 12n) / 10n;
      const most = limit * fee.maxFeePerGas;
      if (balance < most) throw Object.assign(fail(503, "short addresses are paused right now"), { why: "gas" });
      roll();
      if (spent + most > dailyWei) throw Object.assign(fail(503, "short addresses are paused until tomorrow"), { why: "budget" });
      spent += most;
      const hash = await walletClient.sendTransaction({ to, data, gas: limit, ...fee });
      const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 45_000 });
      const paid = r.gasUsed * r.effectiveGasPrice + BigInt(r.l1Fee ?? 0n);
      spent += paid - most;
      if (r.status !== "success" || !(await isWritten(part))) throw new Error("the write didn't land");
      written++;
      why = null;
      log(`[short address] one written on Base for ${formatEther(paid)} ETH, ${written} since start`);
    } catch (e) {
      // someone else wrote the same keys in between: just as good
      if (!e.status && (await isWritten(part).catch(() => false))) return;
      why = e.why ?? "base";
      log(`[short address] not written (${why}): ${String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 140)}`);
      throw e.status ? e : fail(503, "Base didn't take it, try again in a minute");
    }
  }

  async function ensure(tag, caller = "") {
    const w = typeof tag === "string" && tag.length < 2_000 ? shortAddressWrite(tag) : null;
    if (!w) throw fail(400, "that isn't a whole gloamr2 address");
    const done = { short: w.short, written: true };
    if (going.has(w.short)) return going.get(w.short).then(() => done);
    if (await isWritten(w.part).catch(() => { throw fail(503, "Base didn't answer, try again in a minute"); })) return done;
    if (going.has(w.short)) return going.get(w.short).then(() => done);
    roll();
    const n = callers.get(caller) ?? 0;
    if (n >= perCaller) throw fail(429, "too many new addresses from here today");
    callers.set(caller, n + 1);
    const p = turn(() => write(w)).finally(() => going.delete(w.short));
    going.set(w.short, p);
    await p;
    return done;
  }

  return { ensure, status: () => ({ ok: why === null, ...(why ? { why } : {}) }) };
}
