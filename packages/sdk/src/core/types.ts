import type { Address, Hex, PublicClient, WalletClient } from "viem";
import type { Status } from "../private/common.js";
import { PROOF_STAGE_NOT_READY_MESSAGE, cloakStagePlan, proofStageReady, remainingWrites, writtenParts } from "./proofStage.js";

/**
 * The one seam between Cloak's features and the private layer underneath.
 *
 * Features (Portfolio, Send, Withdraw, Links, escrows, the MCP tools) talk to a PrivateCore and never to a vault
 * directly. GloamCore implements it on Gloam's vaults (Cloak v1's own vaults live in Cloak v1's repo).
 */
export interface PrivateCore {
  readonly kind: "gloam";
  /**
   * The shareable private address this account receives at: post-quantum `gloamr2.` by default, or the classic
   * `gloamr1.` with `{ classic: true }` (shown with `cloak:` in front in Cloak's apps). Both reach the same account.
   * The classic form is retired: apps share only the post-quantum one, and keep receiving on both.
   */
  address(opts?: { classic?: boolean }): Promise<string>;
  /** Reads the chain and rebuilds what this account owns. Safe to call again; it picks up where it stopped. */
  sync(onStatus?: Status): Promise<void>;
  /** Spendable private balance per asset (address 0 is native HYPE). */
  balances(): Promise<Map<Address, bigint>>;
  /** Received but not yet secured (Gloam: a payment the payer could still spend back until it is swept). */
  pending(): Promise<Map<Address, bigint>>;
  /** Public balance into the private balance. The deposit (asset, amount, depositor) is public. */
  shield(wallet: WalletClient, asset: Address, amount: bigint, onStatus?: Status): Promise<Hex[]>;
  /** Private send to a private address. No public transfer, amount and asset hidden. */
  send(asset: Address, to: string, amount: bigint, onStatus?: Status): Promise<SendResult>;
  /** Private balance out to a public address. Amount, asset and recipient become public. */
  withdraw(asset: Address, to: Address, amount: bigint | "max", onStatus?: Status): Promise<Hex[]>;
  /**
   * Spends `amount` of `asset` out of the private balance into `escrow` and nothing else, the shape every Cloak
   * action (swap, bid, batch order, drop bid) uses on Gloam: the escrow then acts and shields the result back.
   */
  spendTo(asset: Address, escrow: Address, amount: bigint, onStatus?: Status): Promise<Hex[]>;
}

export interface SendResult {
  txHashes: Hex[];
  /** How many separate payments the recipient receives (Gloam's sends take one note in, so a balance spread over k notes pays in up to k pieces). */
  pieces: number;
}

/** A transaction to send: by a relayer (the private default) or by the user's own wallet. */
export interface CoreCall {
  to: Address;
  data: Hex;
  value?: bigint;
  /** What it is, for the relayer's allow list and the logs. */
  kind: "transfer" | "unshield" | "memo" | "escrow";
}

/**
 * Whether a submitter's error means the call was certainly never broadcast (refused in a check first). Anything else, a
 * revert on chain or a lost answer, counts as sent.
 */
export const neverSent = (e: unknown): boolean => (e as { neverSent?: boolean } | null)?.neverSent === true;

export interface CoreSubmitter {
  (call: CoreCall): Promise<Hex>;
  /** Asked before a trade that spends `notes` notes sends the first: why the relay can't carry all of it now, or null. */
  room?: (notes: number) => Promise<string | null>;
}

/**
 * Submits from a wallet (tests, or a user who accepts that their address is linked to the call).
 *
 * A call too large for one transaction (a post-quantum spend carries a proof of about 150 KB; Elysium takes 85,000
 * bytes) goes in parts through Gloam's GloamProofStage, as the keeper's relay sends it (docs/POSTQUANTUM-MIGRATION.md
 * section 2b): the whole call is checked first, then the parts not yet on chain are written, each waited for, then
 * `forward()` makes the call. Parts already written (a send stopped part way) are kept and skipped. The hash returned is
 * the forward's, whose receipt carries the target's events.
 */
export function walletCoreSubmitter(publicClient: PublicClient, wallet: WalletClient, opts: { chainId?: number; onStatus?: Status } = {}): CoreSubmitter {
  const send = async (to: Address, data: Hex, value: bigint, what: string): Promise<Hex> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hash = await wallet.sendTransaction({ account: wallet.account!, chain: wallet.chain, to, data, value } as any);
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${what} reverted (${hash})`);
    return hash;
  };
  return async (call) => {
    const chainId = opts.chainId ?? wallet.chain?.id ?? (await publicClient.getChainId());
    const plan = cloakStagePlan(chainId, call.to, call.data);
    if (!plan) return send(call.to, call.data, call.value ?? 0n, call.kind);
    if (call.value) throw new Error("This call is too large for one transaction and carries a value, so it can't be sent in parts.");
    if (!(await proofStageReady(publicClient, plan.stage))) throw new Error(PROOF_STAGE_NOT_READY_MESSAGE);
    // the whole call, as the target will see it: nothing is written for a call that would fail
    const from = wallet.account!.address;
    try {
      await publicClient.call({ account: from, to: call.to, data: call.data });
    } catch (e) {
      throw Object.assign(new Error(`This ${call.kind} would fail: ${(e as { shortMessage?: string }).shortMessage ?? (e as Error).message}`), { neverSent: true });
    }
    const left = remainingWrites(plan, await writtenParts(publicClient, plan));
    for (let i = 0; i < left.length; i++) {
      opts.onStatus?.(`Sending part ${i + 1} of ${left.length + 1}`);
      await send(plan.stage, left[i].data, 0n, `${call.kind} part`);
    }
    opts.onStatus?.(`Sending part ${left.length + 1} of ${left.length + 1}`);
    return send(plan.stage, plan.forward, 0n, call.kind);
  };
}

/** The relay's 503s that say nothing went out. Any other one ("didn't answer", "hit a problem") may still land. */
const NOTHING_SENT = /low on gas|relay is off on this keeper/i;

/** Submits through a Cloak keeper's Gloam relay (POST /gloam/relay): the keeper pays gas and is the only sender seen. */
export function gloamRelaySubmitter(url: string): CoreSubmitter {
  const base = url.replace(/\/+$/, "");
  const submit = async (call: CoreCall) => {
    const r = await fetch(`${base}/gloam/relay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: call.kind, to: call.to, data: call.data }) });
    const j = (await r.json().catch(() => ({}))) as { txHash?: Hex; error?: string };
    if (!r.ok || !j.txHash) {
      // certain only when the relay refused in a check of its own before anything went out. A large call goes out in
      // parts first, and one refused after that (409 "would fail now:") went partly out, so a 409 counts as sent
      // unless it's the check made just before the send
      const refused = !!j.error && !/reverted on chain/i.test(j.error) && ([400, 413, 429].includes(r.status) || (r.status === 503 && (NOTHING_SENT.test(j.error) || j.error === PROOF_STAGE_NOT_READY_MESSAGE)) || (r.status === 409 && j.error.startsWith("this call would fail now (")));
      throw Object.assign(new Error(j.error ?? `relay answered ${r.status}`), { neverSent: refused });
    }
    return j.txHash;
  };
  /** No answer, or a relay without this check, is no reason to stop a trade. */
  const room = async (notes: number): Promise<string | null> => {
    try {
      const r = await fetch(`${base}/gloam/relay/room?notes=${notes}`, { signal: AbortSignal.timeout(8_000) });
      const j = (await r.json()) as { ok?: boolean; error?: string };
      return r.ok && j.ok === false ? (j.error ?? "the relay is busy this hour, try again later") : null;
    } catch {
      return null;
    }
  };
  return Object.assign(submit, { room });
}
