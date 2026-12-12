/**
 * Staged sends (docs/POSTQUANTUM-MIGRATION.md section 2b). A post-quantum spend carries a proof of about 152 KB, over
 * the 95,000 bytes Elysium takes in one transaction, so the call goes in two steps through Gloam's GloamProofStage
 * (`0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2`, the same address on every chain, no owner, holds nothing): the parts
 * that don't fit are written as data contracts first, then `forward()` rebuilds the whole call and makes it. The
 * target (a vault, or any of Cloak's escrows) sees exactly the call it would have seen in one piece.
 *
 * Gloam's `stagePlan` cuts only inside a call's first `bytes` argument, which is where a vault's unshield and
 * transfer carry their proof. Cloak's escrows carry theirs inside structs (`Spend`), and some calls carry two or three
 * proofs (a swap or a batch order spending two notes, a premium bid with its holder proof), so `cloakStagePlan` cuts
 * one contiguous run of bytes right after the selector instead. `forward()` puts back any contiguous run
 * (`GloamProofStage._join`: data[0:at] ++ parts ++ data[at:]), so the call the target gets is the same either way.
 */
import { concatHex, encodeFunctionData, size, sliceHex, type Address, type Hex } from "viem";
import { PROOF_STAGE_ABI, PROOF_STAGE_ADDRESS, PROOF_STAGE_PART_MAX, TX_ENVELOPE_BYTES, proofPartAddress, txMaxBytes, type StagePlan } from "@gloamtrade/sdk";

export {
  PROOF_STAGE_ADDRESS,
  PROOF_STAGE_ABI,
  PROOF_STAGE_NOT_READY_MESSAGE,
  stagePlan,
  joinPlan,
  remainingWrites,
  writtenParts,
  proofStageReady,
  txMaxBytes,
  fitsOneTx,
  type StagePlan,
} from "@gloamtrade/sdk";

/**
 * The largest signed transaction Cloak sends, per chain. Gloam's SDK has 95,000 bytes for Elysium; Elysium testnet's
 * nodes refuse anything over 85,000 ("oversized data", measured Dec 11 with transactions that could not execute: 85,000
 * bytes taken, 85,118 refused). Elysium mainnet's limit couldn't be read the same way (its nodes check the sender's
 * balance first) and no staged send has landed there yet, so mainnet uses the measured testnet limit too: a smaller
 * limit only means one more part.
 */
export const CLOAK_TX_MAX_BYTES: Record<number, number> = { 99801: 85_000, 99901: 85_000 };
export const cloakTxMaxBytes = (chainId: number): number => CLOAK_TX_MAX_BYTES[chainId] ?? txMaxBytes(chainId);

/** Parts per stageMany by the chain's gas cap, as Gloam's SDK has it (about 5.3M gas a full part). */
const PARTS_PER_TX: Record<number, number> = { 4217: 1, 42431: 1, 4663: 3, 46630: 3, 99901: 3, 99801: 3 };
const pad32 = (n: number) => Math.ceil(n / 32) * 32;

/**
 * How to send `call` to `target`: null when it fits one transaction, else the parts to write first and the
 * `forward()` that sends the rest. Works for any call: the cut starts right after the selector.
 */
export function cloakStagePlan(chainId: number, target: Address, call: Hex, opts: { stage?: Address; maxTxBytes?: number; partsPerTx?: number } = {}): StagePlan | null {
  const maxTx = opts.maxTxBytes ?? cloakTxMaxBytes(chainId);
  const total = size(call);
  if (total + TX_ENVELOPE_BYTES <= maxTx) return null;
  if (total < 5) throw new Error("This call is too short to cut.");
  const stage = opts.stage ?? PROOF_STAGE_ADDRESS;
  const at = 4;
  let cut = 0;
  let n = 1;
  for (; n <= 64; n++) {
    // forward(target, data, at, parts): selector, four head words, data's length word and padded bytes, the parts'
    // length word and one word each
    const room = maxTx - TX_ENVELOPE_BYTES - (4 + 4 * 32 + 32 + 32 + 32 * n);
    cut = total - Math.floor(room / 32) * 32;
    if (cut <= 0) return null;
    if (cut <= n * PROOF_STAGE_PART_MAX) break;
  }
  if (n > 64 || at + cut > total) throw new Error("This call is too large to send even in parts.");
  n = Math.ceil(cut / PROOF_STAGE_PART_MAX);
  const gone = sliceHex(call, at, at + cut);
  const parts: Hex[] = [];
  for (let i = 0; i < n; i++) parts.push(sliceHex(gone, i * PROOF_STAGE_PART_MAX, Math.min(cut, (i + 1) * PROOF_STAGE_PART_MAX)));
  const data = at + cut === total ? sliceHex(call, 0, at) : concatHex([sliceHex(call, 0, at), sliceHex(call, at + cut)]);
  const addresses = parts.map((p) => proofPartAddress(p, stage));
  const perTx = Math.max(1, opts.partsPerTx ?? PARTS_PER_TX[chainId] ?? 2);
  const writes: StagePlan["writes"] = [];
  for (let i = 0; i < parts.length; ) {
    const idx = [i];
    let bytes = 4 + 32 * 4 + pad32(size(parts[i]));
    let j = i + 1;
    while (j < parts.length && idx.length < perTx) {
      const more = bytes + 64 + pad32(size(parts[j]));
      if (more + TX_ENVELOPE_BYTES > maxTx) break;
      bytes = more;
      idx.push(j++);
    }
    writes.push({ data: encodeFunctionData({ abi: PROOF_STAGE_ABI, functionName: "stageMany", args: [idx.map((k) => parts[k])] }), parts: idx });
    i = j;
  }
  const forward = encodeFunctionData({ abi: PROOF_STAGE_ABI, functionName: "forward", args: [target, data, BigInt(at), addresses] });
  if (size(forward) + TX_ENVELOPE_BYTES > maxTx) throw new Error("The cut call still does not fit one transaction.");
  return { stage, target, call, data, at, parts, addresses, writes, forward };
}
