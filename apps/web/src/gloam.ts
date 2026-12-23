import { gloamProvers as sdkProvers, gloamPqProvers as sdkPqProvers, warmGloamPqProvers, toJson, fromJson, type GloamCoreConfig, type GloamPrivate, type GovRecord, type LaunchRecord } from "@cloakely/sdk";
import type { Hex } from "viem";
import { openBox, sealBox } from "./deviceBox";
import { ASSETS, CHAIN_ID } from "./config";
import { collectionPass } from "./collection";

/** Gloam's final-key provers, made once per page load (their 13.5 MB of files download on the first proof). */
let provers: GloamCoreConfig["provers"] | null = null;
export const gloamProvers = () => (provers ??= sdkProvers());
/** Gloam's post-quantum provers (the hash-based prover, about 61 KB and 152 KB proofs), for the post-quantum vaults. */
let pqProvers: GloamCoreConfig["provers"] | null = null;
export const gloamPqProvers = () => (pqProvers ??= sdkPqProvers());

/**
 * FAST: fetch the post-quantum prover's files (about 5 MB, kept by the browser after the first time) once an account
 * is open and the page is idle, so the first payment or cash out proves at once. Skipped when the browser asks to
 * save data; the first proof then downloads them, as before.
 */
export function warmPqProvers(): void {
  const nav = globalThis.navigator as (Navigator & { connection?: { saveData?: boolean } }) | undefined;
  if (nav?.connection?.saveData) return;
  const go = () => void warmGloamPqProvers(["transfer", "unshield"]);
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(go, { timeout: 5000 });
  else setTimeout(go, 1500);
}

/**
 * The follow-ups this device owes (a swap's buffer, a bid), per wallet. They hold no secrets: the keys come back
 * from the account's one signature. For a trade that spends several notes this record is the only way back to notes that
 * went out before it ran, so the SDK reads it back before sending any, and Trade asks before the tab closes meanwhile.
 */
export function launchRecords(wallet: string): { load(): LaunchRecord[]; save(r: LaunchRecord[]): void } {
  const k = `cloak.gloam.pending.v1.${CHAIN_ID}.${wallet.toLowerCase()}`;
  return {
    load() {
      try {
        const s = localStorage.getItem(k);
        return s ? (fromJson(s) as LaunchRecord[]) : [];
      } catch {
        return [];
      }
    },
    save(r) {
      try {
        localStorage.setItem(k, toJson(r));
      } catch {}
    },
  };
}

/** This account's governance actions (votes, proposals, deposits), per wallet. No secrets: the keys come back from the
 *  account's one signature. Lost storage means the $CLOAK comes back through the action's fallback after 400 days. */
export function govRecords(wallet: string): { load(): GovRecord[]; save(r: GovRecord[]): void } {
  const k = `cloak.gov.v1.${CHAIN_ID}.${wallet.toLowerCase()}`;
  return {
    load() {
      try {
        const s = localStorage.getItem(k);
        return s ? (fromJson(s) as GovRecord[]) : [];
      } catch {
        return [];
      }
    },
    save(r) {
      try {
        localStorage.setItem(k, toJson(r));
      } catch {}
    },
  };
}

/** What this device moved in from each receive address, per address (amount text and transaction), for the Receive page. */
const delivered = new Map<string, { token: string; amount: string; fee: string; txHash: Hex }[]>();

/** Receive addresses of Spicenet deposits this device started and hasn't seen collected (spicenet.tsx keeps the list;
 *  read here directly so the Spicenet code never loads on unlock). */
function spicenetPending(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(`cloak.spicenet.v1.${CHAIN_ID}`) ?? "[]") as { to: string; stage: string; at: number }[];
    // a deposit counts as pending for 90 days unless it never started
    return list.filter((d) => d.stage !== "failed" && Date.now() - d.at < 90 * 86_400_000).map((d) => d.to);
  } catch {
    return [];
  }
}

/** Where the turn through older receive addresses is (this session): each pass checks the next 12 of them. */
let olderTurn = 0;

/** One collection at a time (sign-in, the minute check, the Receive page): two would prove the same money twice. */
let collecting: Promise<number> | null = null;

/** Move what waits at these receive addresses into the private balance. Returns how many deposits it made. */
export async function collectIssued(p: GloamPrivate, issued: { n: number; address: string }[], must: number[] = []): Promise<number> {
  if (collecting) return collecting.then(() => 0, () => 0);
  collecting = collectNow(p, issued, must).finally(() => (collecting = null));
  return collecting;
}

async function collectNow(p: GloamPrivate, issued: { n: number; address: string }[], must: number[]): Promise<number> {
  let made = 0;
  const { pick: pass, nextTurn } = collectionPass(issued, spicenetPending(), olderTurn);
  olderTurn = nextTurn;
  // the ones known to hold money now (the sign-in scan) first, then the usual pass
  const first = issued.filter((x) => must.includes(x.n));
  const pick = [...first, ...pass.filter((x) => !must.includes(x.n))];
  for (const x of pick) {
    for (const d of await p.collectReceived(x.n)) {
      const k = x.address.toLowerCase();
      delivered.set(k, [...(delivered.get(k) ?? []), { token: d.asset, amount: d.amount.toString(), fee: "0", txHash: d.txHash }]);
      made++;
    }
  }
  return made;
}

type Issued = { n: number; address: string; at?: number; relay?: boolean; name?: boolean; found?: boolean };
const loadIssued = async (p: GloamPrivate): Promise<Issued[]> => {
  try {
    return JSON.parse((await openBox(p, "receive")) ?? "[]") as Issued[];
  } catch {
    return [];
  }
};

/** A new receive address kept for one name's refund: whatever comes back moves into the private balance by itself. */
export async function nameRefundAddress(p: GloamPrivate): Promise<`0x${string}`> {
  const list = await loadIssued(p);
  const n = list.reduce((m, x) => Math.max(m, x.n + 1), 0);
  const address = await p.receiveAddress(n);
  await sealBox(p, "receive", JSON.stringify([...list, { n, address, at: Math.floor(Date.now() / 1000), relay: true, name: true }]));
  return address;
}

/**
 * Auto-shield on open (docs/specs/AUTO-SHIELD.md, option 1). On every sign-in: this device's receive addresses, plus
 * any the account's keys show were used elsewhere (another device, or before this browser's data was cleared), found
 * by a scan that stops after 50 unused in a row. New ones join this device's list, and whatever is waiting is moved
 * into the private balance.
 */
export async function collectOnUnlock(p: GloamPrivate): Promise<number> {
  try {
    const issued = await loadIssued(p);
    const found = await p.findReceived({ known: issued.map((x) => x.n), gap: 50, tokens: ASSETS.map((a) => a.token) }).catch(() => []);
    const have = new Set(issued.map((x) => x.n));
    const added: Issued[] = found.filter((f) => !have.has(f.n)).map((f) => ({ n: f.n, address: f.address, at: Date.now(), found: true }));
    let all = issued;
    if (added.length) {
      // read again just before writing: the Receive page may have made an address meanwhile
      const now = await loadIssued(p);
      const seen = new Set(now.map((x) => x.n));
      all = [...now, ...added.filter((x) => !seen.has(x.n))].sort((a, b) => a.n - b.n);
      await sealBox(p, "receive", JSON.stringify(all));
    }
    return all.length ? await collectIssued(p, all, found.filter((f) => f.waiting).map((f) => f.n)) : 0;
  } catch {
    return 0;
  }
}

/** While the app is open: this device's receive addresses checked once a minute, so a payment moves in without a reload. */
export function autoCollect(p: GloamPrivate, alive: () => boolean): void {
  const id = setInterval(async () => {
    if (!alive()) return clearInterval(id);
    if (typeof document !== "undefined" && document.hidden) return; // a background tab waits for the next look
    const issued = await loadIssued(p);
    if (issued.length) await collectIssued(p, issued).catch(() => 0);
    // a trade that stopped half way: its notes come back as soon as they can, not only the next time the app opens
    if (p.stoppedTrades().some((t) => t.back)) await p.finishPending().catch(() => {});
  }, 60_000);
}

/** In the shape the Receive page reads from the keeper for Cloak's own addresses. */
export async function gloamDelivered(_p: GloamPrivate, addrs: string[]) {
  return Object.fromEntries(addrs.map((a) => [a, delivered.get(a.toLowerCase()) ?? []]));
}

/**
 * Per vault: notes this device made that the vault hasn't shown yet, and memos not yet posted (GloamCore keeps an own
 * note as its nonce, worthless without the account's signature). Keeps a dropped relay answer or a closed tab from
 * losing a note.
 */
export function gloamPending(wallet: string): (vault: string) => { load(): string | null; save(s: string): void } {
  return (vault) => {
    const k = `cloak.gloam.notes.v1.${CHAIN_ID}.${wallet.toLowerCase()}.${vault.toLowerCase()}`;
    return {
      load() {
        try {
          return localStorage.getItem(k);
        } catch {
          return null;
        }
      },
      save(v) {
        try {
          localStorage.setItem(k, v);
        } catch {}
      },
    };
  };
}
