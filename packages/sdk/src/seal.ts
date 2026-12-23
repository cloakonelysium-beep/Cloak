import { timelockDecrypt, timelockEncrypt, roundAt, defaultChainInfo, Buffer, type ChainClient } from "tlock-js";
import type { Address, Hex } from "viem";
import { bytesToString, stringToHex, hexToString } from "viem";

/** What a sealed bid hides until its drand round: everything needed to call `reveal`. */
export interface BidPreimage {
  auction: Address;
  bidder: Address;
  tick: number;
  quantity: bigint;
  salt: Hex;
  /** Answers to the drop's bid fields (an X username, say), sealed with the bid and readable once it opens. */
  fields?: Record<string, string>;
}

/** drand's public servers, all serving the same quicknet (3 s rounds). One being down never holds up a bid's opening. */
export const DRAND_SERVERS = ["https://api.drand.sh", "https://api2.drand.sh", "https://api3.drand.sh", "https://drand.cloudflare.com"];
const DRAND_WAIT_MS = 6_000;

let good = 0; // the server that answered last goes first
/** One round's beacon, from the first server that has it. tlock-js checks its signature against quicknet's key, so a
 *  server can only fail to answer, never pass off a wrong one. */
async function beacon(path: string, round?: number) {
  let last: unknown;
  const start = good;
  for (let i = 0; i < DRAND_SERVERS.length; i++) {
    const at = (start + i) % DRAND_SERVERS.length;
    try {
      const r = await fetch(`${DRAND_SERVERS[at]}/${defaultChainInfo.hash}/public/${path}`, { signal: AbortSignal.timeout(DRAND_WAIT_MS) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (typeof b?.signature !== "string" || (round !== undefined && Number(b.round) !== round)) throw new Error("not that round");
      good = at;
      return b;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`no drand server answered (${(last as Error)?.message ?? last})`);
}
// quicknet's info (its key, genesis and period) is fixed and ships with tlock-js, so sealing a bid asks no server
const quicknet: ChainClient = {
  options: { disableBeaconVerification: false, noCache: false, chainVerificationParams: { chainHash: defaultChainInfo.hash, publicKey: defaultChainInfo.public_key } },
  get: (round) => beacon(String(round), round),
  latest: () => beacon("latest"),
  chain: () => ({ baseUrl: `${DRAND_SERVERS[0]}/${defaultChainInfo.hash}`, info: async () => defaultChainInfo }),
};
const drand = () => quicknet;

/** First drand quicknet round that is published at or after `unixSeconds`. */
export function drandRoundAt(unixSeconds: number): number {
  return roundAt(unixSeconds * 1000, defaultChainInfo) + 1;
}

/** Unix time (seconds) at which a drand quicknet round is published. */
export function drandRoundTime(round: number): number {
  return defaultChainInfo.genesis_time + (round - 1) * defaultChainInfo.period;
}

/** Encrypt a bid preimage to a future drand round. Nobody — sequencer, DA committee, us — can open it early. */
export async function sealBid(p: BidPreimage, round: number): Promise<Hex> {
  // `x` (the bid fields) is an extra key: readers that only know v1's keys ignore it
  const json = JSON.stringify({ v: 1, a: p.auction, b: p.bidder, t: p.tick, q: p.quantity.toString(), s: p.salt, ...(p.fields && Object.keys(p.fields).length ? { x: p.fields } : {}) });
  const armored = await timelockEncrypt(round, Buffer.from(json), drand());
  return stringToHex(armored);
}

// tlock-js logs every beacon it fetches; keep keeper output readable.
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = (...a: unknown[]) => {
    if (typeof a[0] === "string" && a[0].startsWith("beacon received")) return;
    log(...a);
  };
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

/** Decrypt a sealed bid once its round is out. Throws before that (the beacon has not released the key). */
export async function unsealBid(sealed: Hex): Promise<BidPreimage> {
  const plain = await quiet(() => timelockDecrypt(hexToString(sealed), drand()));
  const j = JSON.parse(bytesToString(new Uint8Array(plain)));
  if (j.v !== 1) throw new Error("unknown sealed bid version");
  const fields = j.x && typeof j.x === "object" ? Object.fromEntries(Object.entries(j.x).filter(([k, v]) => typeof k === "string" && typeof v === "string").map(([k, v]) => [k.slice(0, 40), (v as string).slice(0, 100)])) : undefined;
  return { auction: j.a, bidder: j.b, tick: Number(j.t), quantity: BigInt(j.q), salt: j.s, ...(fields ? { fields } : {}) };
}
