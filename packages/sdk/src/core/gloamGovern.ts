/**
 * Private $CLOAK governance through CloakGovernor (contracts-gloam, spec docs/GOVERNANCE.md): every proposal, decision
 * deposit and vote is a $CLOAK note spent from Gloam's vault to a one-time account whose address the governor derives
 * from the action's key, so the public sees the action and the amount, never who. The relay sends everything.
 *
 * The owner key of each action is made from this account's seed and the note it spends (`exitKeyFor`), so any device
 * that holds the account can change a vote, take it back, or bring the $CLOAK home later.
 */
import { decodeFunctionData, encodeFunctionData, keccak256, zeroAddress, parseAbi, toBytes, toHex, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PROOF_STAGE_ABI, PROOF_STAGE_ADDRESS } from "@gloamtrade/sdk";
import type { Status } from "../private/common.js";
import type { GloamCore } from "./gloam.js";

const SPEND = "(bytes proof, bytes32 root, bytes32 nullifier, uint256 amount)";
const KEY = "(bytes32 nullifier, uint256 amount, address ownerKey, address fallbackTo, uint256 exitAfter, bytes32 action)";
const DEPOSIT = "(bytes proof, bytes32 commitment, uint256 amount)";
const PARAMS =
  "(uint128 submissionDeposit, uint128 decisionDeposit, uint32 decideTimeout, uint32 votingPeriod, uint32 confirmPeriod, uint32 enactDelay, uint32 lockPeriod, uint16 maxDeciding, uint16 minApprovalBps, uint16 minSupportBps)";
const PROPOSAL = `(uint8 state, uint64 submittedAt, uint64 decidingAt, uint64 endsAt, uint64 confirmingSince, uint64 finishedAt, uint64 enactAt, address proposer, uint256 seeded, uint256 seeders, bytes32 content, uint256 ayes, uint256 nays, uint256 support, ${PARAMS} p)`;
const POSITION = "(uint8 kind, uint8 choice, uint8 conviction, bool removed, uint256 proposalId, uint256 amount, uint256 votedAmount)";

export const CLOAK_GOVERNOR_ABI = parseAbi([
  `function propose(${SPEND} s, ${KEY} k, bytes32 content, string uri) returns (uint256)`,
  `function placeDecisionDeposit(${SPEND} s, ${KEY} k, uint256 id)`,
  `function vote(${SPEND} s, ${KEY} k, uint256 id, uint8 choice, uint8 conviction)`,
  `function revote(${KEY} k, uint8 choice, uint8 conviction, bytes sig)`,
  `function removeVote(${KEY} k, bytes sig)`,
  `function release(${KEY} k, ${DEPOSIT}[] ds, ${DEPOSIT}[] hype, bytes sig)`,
  `function exit(${KEY} k, address to, bytes sig)`,
  `function exitAfterTimeout(${KEY} k)`,
  "function finish(uint256 id)",
  "function expire(uint256 id)",
  "function advance()",
  "function collectHolderRewards()",
  "function rewardsOf(address account) view returns (uint256)",
  "function burnForfeited(address account)",
  `function accountFor(${KEY} k) view returns (address)`,
  "function actionPropose(bytes32 content) pure returns (bytes32)",
  "function actionDecide(uint256 id) pure returns (bytes32)",
  "function actionVote(uint256 id, uint8 choice, uint8 conviction) pure returns (bytes32)",
  "function revoteDigest(address account, uint8 choice, uint8 conviction, uint256 nonce) view returns (bytes32)",
  "function removeDigest(address account, uint256 nonce) view returns (bytes32)",
  `function finishDigest(address account, ${DEPOSIT}[] ds, ${DEPOSIT}[] hype) view returns (bytes32)`,
  "function exitDigest(address account, address to, uint256 nonce) view returns (bytes32)",
  "function nonces(address) view returns (uint256)",
  `function proposal(uint256 id) view returns (${PROPOSAL})`,
  "function proposalCount() view returns (uint256)",
  `function positionOf(address account) view returns (${POSITION})`,
  "function freeAt(address account) view returns (uint256)",
  "function passing(uint256 id) view returns (bool)",
  "function circulating() view returns (uint256)",
  `function params() view returns (${PARAMS})`,
  "function maxLocked() view returns (uint256)",
  "function totalLocked() view returns (uint256)",
  "function cloak() view returns (address)",
  "event Proposed(uint256 indexed id, address indexed account, bytes32 content, string uri, uint256 deposit)",
  "event Voted(uint256 indexed id, address indexed account, uint8 choice, uint8 conviction, uint256 amount)",
  "event DecisionDeposit(uint256 indexed id, address indexed account, uint256 deposit, uint256 counted, uint256 seeded, bool started, bool queued)",
  "event DecidingStarted(uint256 indexed id, uint64 endsAt)",
  "event VoteRemoved(uint256 indexed id, address indexed account)",
  "event Finished(uint256 indexed id, uint8 state, uint256 ayes, uint256 nays, uint256 support, uint64 enactAt)",
  "event Expired(uint256 indexed id)",
  "event Cancelled(uint256 indexed id, string reason)",
  "event Killed(uint256 indexed id, string reason)",
  "event Burned(uint256 indexed id, address indexed account, uint256 amount)",
]);

// Built from strings, so viem can't type the calls: an untyped handle, checked by the forge and e2e runs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const GOV = CLOAK_GOVERNOR_ABI as any;

export enum GovChoice {
  Aye = 1,
  Nay = 2,
  Abstain = 3,
}

export const GOV_STATES = ["None", "Submitted", "Queued", "Deciding", "Approved", "Rejected", "Expired", "Cancelled", "Killed"] as const;
export type GovState = (typeof GOV_STATES)[number];

export interface GovKey {
  nullifier: Hex;
  amount: bigint;
  ownerKey: Address;
  fallbackTo: Address;
  exitAfter: bigint;
  action: Hex;
}

/** What the owner keeps to change or bring back an action. Rebuildable from the account seed and the note. */
export interface GovRecord {
  governor: Address;
  kind: "propose" | "decide" | "vote";
  key: GovKey;
  account: Address;
  proposalId?: bigint;
  txHash: Hex;
}

/** The hash a proposal is published under: the text at its uri must hash to it. */
export const proposalContent = (text: string): Hex => keccak256(toBytes(text));

/** Longest title and body a proposal carries on chain. */
export const PROPOSAL_LIMITS = { title: 120, body: 4000 } as const;
const DOC_PREFIX = "cloak:proposal:";

/**
 * A proposal written to live on chain: its title and body travel in the `uri` field of the Proposed event, so any page
 * can show them without fetching another site, and `content` (the hash the governor keeps) is the hash of
 * "title\n\nbody". `link` is optional: where the text is also published.
 */
export function proposalDoc(d: { title: string; body: string; link?: string }): { text: string; uri: string } {
  const title = d.title.trim();
  const body = d.body.trim();
  if (!title || title.length > PROPOSAL_LIMITS.title) throw new Error(`A title of 1 to ${PROPOSAL_LIMITS.title} characters`);
  if (!body || body.length > PROPOSAL_LIMITS.body) throw new Error(`A proposal of 1 to ${PROPOSAL_LIMITS.body} characters`);
  const link = d.link?.trim() || undefined;
  return { text: `${title}\n\n${body}`, uri: DOC_PREFIX + JSON.stringify({ t: title, b: body, ...(link ? { l: link } : {}) }) };
}

/**
 * What a proposal says, from its event's `uri`: the title and body when it was written with `proposalDoc`, else only
 * the link it gave. `matches` is true when the text hashes to the `content` the governor keeps.
 */
export function readProposalDoc(uri: string | undefined, content: Hex): { title?: string; body?: string; link?: string; matches: boolean } {
  if (uri?.startsWith(DOC_PREFIX)) {
    try {
      const j = JSON.parse(uri.slice(DOC_PREFIX.length)) as { t?: unknown; b?: unknown; l?: unknown };
      const title = typeof j.t === "string" ? j.t : undefined;
      const body = typeof j.b === "string" ? j.b : undefined;
      const link = typeof j.l === "string" ? j.l : undefined;
      const matches = !!title && !!body && proposalContent(`${title}\n\n${body}`).toLowerCase() === content.toLowerCase();
      return { title, body, link, matches };
    } catch {
      return { matches: false };
    }
  }
  return { link: uri || undefined, matches: false };
}

/** A vote's weight: 0.1x with no lock, then 1x to 6x for 1, 2, 4, 8, 16, 32 lock periods. */
export function voteWeight(amount: bigint, conviction: number): bigint {
  if (conviction < 0 || conviction > 6) throw new Error("conviction is 0 to 6");
  return conviction === 0 ? amount / 10n : amount * BigInt(conviction);
}

/** How many lock periods a winning vote stays locked after the end. */
export const lockPeriods = (conviction: number): number => (conviction === 0 ? 0 : 1 << (conviction - 1));

/** Which argument of each call holds the action's key. */
const KEY_ARG: Record<string, number> = { propose: 1, placeDecisionDeposit: 1, vote: 1, revote: 0 };
const UNSHIELDED = parseAbi(["event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);

/**
 * The call a transaction makes to `governor`, or null. A post-quantum proof doesn't fit one transaction, so the call
 * usually goes through Gloam's proof stage (core/proofStage.ts): its middle is written as contract code first, and
 * `forward()` puts it back. This puts it back the same way.
 */
async function governorCall(pub: PublicClient, governor: Address, hash: Hex): Promise<Hex | null> {
  const tx = await pub.getTransaction({ hash });
  if (tx.to?.toLowerCase() === governor.toLowerCase()) return tx.input;
  if (tx.to?.toLowerCase() !== PROOF_STAGE_ADDRESS.toLowerCase()) return null;
  const { functionName, args } = decodeFunctionData({ abi: PROOF_STAGE_ABI, data: tx.input }) as { functionName: string; args: readonly unknown[] };
  if (functionName !== "forward") return null;
  const [target, data, at, parts] = args as [Address, Hex, bigint, readonly Address[]];
  if (target.toLowerCase() !== governor.toLowerCase()) return null;
  const codes = await Promise.all(parts.map((address) => pub.getCode({ address })));
  if (codes.some((c) => !c)) return null;
  const cut = 2 + Number(at) * 2;
  // each part is stored after one zero byte, so it can't run as code
  return `0x${data.slice(2, cut)}${codes.map((c) => c!.slice(4)).join("")}${data.slice(cut)}`;
}

/**
 * This account's actions found again from the chain, for a device that doesn't have their records: each action's key is
 * public in the call that made it, and only this account's seed makes that key's owner. Actions with nothing left in
 * the governor are left out. `skip` holds accounts already known. Sync `core` first: it goes by the notes it knows are
 * spent.
 */
export async function govFind(core: GloamCore, governor: Address, fromBlock: bigint, skip: ReadonlySet<string> = new Set(), chunk = 5_000_000n): Promise<GovRecord[]> {
  const pub = core.config.publicClient;
  const to = await pub.getBlockNumber();
  const first = new Map<string, { kind: GovRecord["kind"]; account: Address; id: bigint; txHash: Hex }>();
  for (let from = fromBlock; from <= to; from += chunk) {
    const end = from + chunk - 1n < to ? from + chunk - 1n : to;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const logs = (await pub.getContractEvents({ address: governor, abi: GOV, fromBlock: from, toBlock: end } as any)) as any[];
    for (const l of logs) {
      const kind = l.eventName === "Voted" ? "vote" : l.eventName === "DecisionDeposit" ? "decide" : l.eventName === "Proposed" ? "propose" : null;
      const account = l.args?.account as Address | undefined;
      if (!kind || !account || skip.has(account.toLowerCase()) || first.has(account.toLowerCase())) continue;
      first.set(account.toLowerCase(), { kind, account, id: l.args.id, txHash: l.transactionHash });
    }
  }
  // Which of them this account made: the ones its own spent notes paid for. The vault is asked about every account in
  // the list, so the question says nothing about whose they are.
  const all: { kind: GovRecord["kind"]; account: Address; id: bigint; txHash: Hex; paidIn: Hex }[] = [];
  if (first.size) {
    const cloak = (await pub.readContract({ address: governor, abi: GOV, functionName: "cloak", args: [] })) as Address;
    const spent = new Set(core.spentNoteList(cloak).map((n) => toHex(n.nullifier, { size: 32 })));
    const accounts = spent.size ? [...first.values()].map((a) => a.account) : [];
    for (let i = 0; i < accounts.length; i += 200) {
      const paid = await pub.getContractEvents({ address: core.config.pool, abi: UNSHIELDED, eventName: "Unshielded", args: { to: accounts.slice(i, i + 200) }, fromBlock, toBlock: to });
      for (const l of paid) if (spent.has(l.args.nullifier!)) all.push({ ...first.get(l.args.to!.toLowerCase())!, paidIn: l.transactionHash });
    }
  }
  const found: GovRecord[] = [];
  for (let i = 0; i < all.length; i += 8) {
    const part = await Promise.all(
      all.slice(i, i + 8).map(async (a): Promise<GovRecord | null> => {
        const at = { governor, account: a.account } as GovRecord;
        const [pos, hype] = await Promise.all([govPosition(pub, at), govRewards(pub, at)]);
        if (pos.amount < GOV_DUST && (hype ?? 0n) < GOV_MIN_HYPE_NOTE) return null; // brought back already, or burned
        const data = await governorCall(pub, governor, a.paidIn);
        if (!data) return null; // sent some other way: its own device still has it, and the fallback stands
        const call = decodeFunctionData({ abi: GOV, data }) as { functionName: string; args: unknown[] };
        const key = call.args[KEY_ARG[call.functionName]] as GovKey | undefined;
        if (!key || privateKeyToAccount(core.exitKeyFor(key.nullifier)).address.toLowerCase() !== key.ownerKey.toLowerCase()) return null;
        return { governor, kind: a.kind, key: { nullifier: key.nullifier, amount: key.amount, ownerKey: key.ownerKey, fallbackTo: key.fallbackTo, exitAfter: key.exitAfter, action: key.action }, account: a.account, proposalId: a.id, txHash: a.txHash };
      }),
    );
    for (const r of part) if (r) found.push(r);
  }
  return found;
}

interface ActionParams {
  governor: Address;
  /** $CLOAK to spend from the private balance: the governor counts what arrives (less the vault's cash-out fee). */
  amount: bigint;
  /** Where the $CLOAK may go in the clear after `exitAfter`, if the app is lost (0: never). */
  fallbackTo: Address;
  exitAfter: bigint;
}

async function act(
  core: GloamCore,
  p: ActionParams,
  action: Hex,
  kind: GovRecord["kind"],
  call: (s: unknown, k: GovKey) => Hex,
  onStatus: Status,
  proposalId?: bigint,
): Promise<GovRecord> {
  const pub = core.config.publicClient;
  const cloak = (await pub.readContract({ address: p.governor, abi: GOV, functionName: "cloak", args: [] })) as Address;
  const note = await core.exactNote(cloak, p.amount, onStatus);
  const nullifier = toHex(note.nullifier, { size: 32 });
  const ownerKey = privateKeyToAccount(core.exitKeyFor(nullifier)).address;
  const key: GovKey = { nullifier, amount: p.amount, ownerKey, fallbackTo: p.fallbackTo, exitAfter: p.exitAfter, action };
  const account = (await pub.readContract({ address: p.governor, abi: GOV, functionName: "accountFor", args: [key] })) as Address;
  const sp = await core.spendProof(note, account, onStatus);
  const s = { proof: sp.proof, root: sp.root, nullifier: sp.nullifier, amount: sp.amount };
  onStatus(kind === "vote" ? "Casting the vote" : kind === "propose" ? "Submitting the proposal" : "Placing the decision deposit");
  const txHash = await core.config.submit({ kind: "escrow", to: p.governor, data: call(s, key) });
  return { governor: p.governor, kind, key, account, proposalId, txHash };
}

/** Open a proposal with a submission deposit from the private balance. `uri` holds the text; `text` hashes to it. */
export async function govPropose(core: GloamCore, p: ActionParams & { text: string; uri: string }, onStatus: Status = () => {}): Promise<GovRecord> {
  const content = proposalContent(p.text);
  const action = (await core.config.publicClient.readContract({ address: p.governor, abi: GOV, functionName: "actionPropose", args: [content] })) as Hex;
  return act(core, p, action, "propose", (s, k) => encodeFunctionData({ abi: GOV, functionName: "propose", args: [s, k, content, p.uri] }), onStatus);
}

/** Place a proposal's decision deposit from the private balance, so it starts deciding (or queues). */
export async function govDecide(core: GloamCore, p: ActionParams & { id: bigint }, onStatus: Status = () => {}): Promise<GovRecord> {
  const action = (await core.config.publicClient.readContract({ address: p.governor, abi: GOV, functionName: "actionDecide", args: [p.id] })) as Hex;
  return act(core, p, action, "decide", (s, k) => encodeFunctionData({ abi: GOV, functionName: "placeDecisionDeposit", args: [s, k, p.id] }), onStatus, p.id);
}

/** Vote with `amount` of private $CLOAK. Abstain carries no conviction. */
export async function govVote(core: GloamCore, p: ActionParams & { id: bigint; choice: GovChoice; conviction: number }, onStatus: Status = () => {}): Promise<GovRecord> {
  if (p.choice === GovChoice.Abstain && p.conviction !== 0) throw new Error("An abstain vote carries no conviction.");
  voteWeight(0n, p.conviction);
  const action = (await core.config.publicClient.readContract({ address: p.governor, abi: GOV, functionName: "actionVote", args: [p.id, p.choice, p.conviction] })) as Hex;
  return act(
    core,
    p,
    action,
    "vote",
    (s, k) => encodeFunctionData({ abi: GOV, functionName: "vote", args: [s, k, p.id, p.choice, p.conviction] }),
    onStatus,
    p.id,
  );
}

const signer = (core: GloamCore, rec: GovRecord) => privateKeyToAccount(core.exitKeyFor(rec.key.nullifier));
const nonceOf = (pub: PublicClient, rec: GovRecord) => pub.readContract({ address: rec.governor, abi: GOV, functionName: "nonces", args: [rec.account] }) as Promise<bigint>;

/** Change a vote while voting is open. */
export async function govRevote(core: GloamCore, rec: GovRecord, choice: GovChoice, conviction: number): Promise<Hex> {
  const pub = core.config.publicClient;
  const digest = (await pub.readContract({ address: rec.governor, abi: GOV, functionName: "revoteDigest", args: [rec.account, choice, conviction, await nonceOf(pub, rec)] })) as Hex;
  const sig = await signer(core, rec).sign({ hash: digest });
  return core.config.submit({ kind: "escrow", to: rec.governor, data: encodeFunctionData({ abi: GOV, functionName: "revote", args: [rec.key, choice, conviction, sig] }) });
}

/** Take a vote back while voting is open; its $CLOAK is free at once. */
export async function govRemoveVote(core: GloamCore, rec: GovRecord): Promise<Hex> {
  const pub = core.config.publicClient;
  const digest = (await pub.readContract({ address: rec.governor, abi: GOV, functionName: "removeDigest", args: [rec.account, await nonceOf(pub, rec)] })) as Hex;
  const sig = await signer(core, rec).sign({ hash: digest });
  return core.config.submit({ kind: "escrow", to: rec.governor, data: encodeFunctionData({ abi: GOV, functionName: "removeVote", args: [rec.key, sig] }) });
}

/**
 * What an action holds for its owner, and when it's free (0: now; null: the proposal is still on). A decision deposit on
 * a rejected or killed proposal is burned: that part is `burned`, not in `amount`, whether or not it was sent to the
 * burner yet (the contract does it before anything comes back).
 */
export async function govPosition(pub: PublicClient, rec: GovRecord) {
  const pos = (await pub.readContract({ address: rec.governor, abi: GOV, functionName: "positionOf", args: [rec.account] })) as {
    kind: number;
    choice: number;
    conviction: number;
    removed: boolean;
    proposalId: bigint;
    amount: bigint;
    votedAmount: bigint;
  };
  const at = (await pub.readContract({ address: rec.governor, abi: GOV, functionName: "freeAt", args: [rec.account] })) as bigint;
  let burned = 0n;
  if (pos.kind === 2 && at === 0n) {
    if (pos.removed) burned = pos.votedAmount; // sent to the burner already
    else {
      const p = (await pub.readContract({ address: rec.governor, abi: GOV, functionName: "proposal", args: [pos.proposalId] })) as { state: number };
      if (["Rejected", "Killed"].includes(GOV_STATES[p.state])) {
        burned = pos.votedAmount < pos.amount ? pos.votedAmount : pos.amount;
        pos.amount -= burned;
      }
    }
  }
  return { ...pos, burned, freeAt: at === 2n ** 256n - 1n ? null : at };
}

/**
 * HYPE an action has earned on its locked $CLOAK and not been paid (D-17), as of the governor's last count. Null on a
 * governor from before D-17 (testnet's first, which still holds votes until they're released).
 */
export async function govRewards(pub: PublicClient, rec: GovRecord): Promise<bigint | null> {
  return pub.readContract({ address: rec.governor, abi: GOV, functionName: "rewardsOf", args: [rec.account] }).then((x) => x as bigint, () => null);
}

/** A governor from before D-17: release takes the $CLOAK notes only. */
const GOV_BEFORE_REWARDS = parseAbi([
  `function release(${KEY} k, ${DEPOSIT}[] ds, bytes sig)`,
  `function finishDigest(address account, ${DEPOSIT}[] ds) view returns (bytes32)`,
]);

/** Less $CLOAK than this is what rounding left of a deposit, not something to bring back. */
export const GOV_DUST = 10n ** 15n;

/** Below this, an action's HYPE waits for a later release instead of paying for a note of its own. */
export const GOV_MIN_HYPE_NOTE = 10n ** 14n;

/**
 * Once free, put the action's $CLOAK back into the private balance as new notes (several when it's over the vault's
 * per-deposit cap), with the HYPE it earned while locked as HYPE notes next to them (D-17). Either part may be empty: a
 * later call brings back what's left (HYPE that arrived after the $CLOAK left is never this action's).
 */
export async function govRelease(core: GloamCore, rec: GovRecord, onStatus: Status = () => {}): Promise<Hex[]> {
  const pub = core.config.publicClient;
  const pos = await govPosition(pub, rec);
  if (pos.freeAt === null || pos.freeAt > BigInt(Math.floor(Date.now() / 1000))) throw new Error("This $CLOAK is still locked.");
  const hype = await govRewards(pub, rec);
  const hypeBack = hype !== null && hype >= GOV_MIN_HYPE_NOTE ? hype : 0n;
  if (pos.amount === 0n && hypeBack === 0n) throw new Error("Nothing to bring back.");
  const cloak = (await pub.readContract({ address: rec.governor, abi: GOV, functionName: "cloak", args: [] })) as Address;
  const LIMIT = [{ type: "function", name: "depositLimit", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint128" }, { type: "uint128" }] }] as const;
  const perOf = async (asset: Address) => (await pub.readContract({ address: core.config.pool, abi: LIMIT, functionName: "depositLimit", args: [asset] }).catch(() => [0n, 0n] as const))[0];
  onStatus("Proving the returning notes");
  const notes = async (asset: Address, total: bigint) => {
    const per = await perOf(asset);
    const out = [];
    for (let left = total; left > 0n; ) {
      const part = per > 0n && left > per ? per : left;
      out.push(await core.depositFor(asset, part));
      left -= part;
    }
    return out;
  };
  const made = await notes(cloak, pos.amount);
  const madeHype = await notes(zeroAddress, hypeBack);
  const dep = (m: (typeof made)[number]) => ({ proof: m.deposit.proof, commitment: m.deposit.commitment, amount: m.deposit.amount });
  const ds = made.map(dep);
  const hs = madeHype.map(dep);
  const old = hype === null;
  const digest = (
    old
      ? await pub.readContract({ address: rec.governor, abi: GOV_BEFORE_REWARDS, functionName: "finishDigest", args: [rec.account, ds] })
      : await pub.readContract({ address: rec.governor, abi: GOV, functionName: "finishDigest", args: [rec.account, ds, hs] })
  ) as Hex;
  const sig = await signer(core, rec).sign({ hash: digest });
  onStatus(hs.length ? "Bringing the $CLOAK and its HYPE back to the private balance" : "Bringing the $CLOAK back to the private balance");
  const data = old
    ? encodeFunctionData({ abi: GOV_BEFORE_REWARDS, functionName: "release", args: [rec.key, ds, sig] })
    : encodeFunctionData({ abi: GOV, functionName: "release", args: [rec.key, ds, hs, sig] });
  const tx = await core.config.submit({ kind: "escrow", to: rec.governor, data });
  const all = [...made, ...madeHype];
  for (const m of all) core.track({ commitment: m.note.commitment, asset: m.note.asset, amount: m.note.amount, secret: m.note.secret });
  const memo = await core.postSafe(BigInt(all[0].deposit.commitment), all.map((m) => m.ticket), onStatus); // a failed memo is kept and retried, never dropped
  return memo ? [tx, memo] : [tx];
}

export interface GovProposal {
  id: bigint;
  state: GovState;
  submittedAt: bigint;
  decidingAt: bigint;
  endsAt: bigint;
  confirmingSince: bigint;
  finishedAt: bigint;
  enactAt: bigint;
  content: Hex;
  ayes: bigint;
  nays: bigint;
  support: bigint;
  /** Decision deposit added so far by every seeder (never above params.decisionDeposit), and how many seeded it. */
  seeded: bigint;
  seeders: number;
  passing: boolean;
  params: { submissionDeposit: bigint; decisionDeposit: bigint; decideTimeout: number; votingPeriod: number; confirmPeriod: number; lockPeriod: number; minApprovalBps: number; minSupportBps: number };
}

/** Every proposal, newest first. Their texts come from the Proposed events' uris. */
export async function govProposals(pub: PublicClient, governor: Address): Promise<GovProposal[]> {
  const n = (await pub.readContract({ address: governor, abi: GOV, functionName: "proposalCount", args: [] })) as bigint;
  const out: GovProposal[] = [];
  for (let id = n - 1n; id >= 0n; id--) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (await pub.readContract({ address: governor, abi: GOV, functionName: "proposal", args: [id] })) as any;
    const passing = (await pub.readContract({ address: governor, abi: GOV, functionName: "passing", args: [id] })) as boolean;
    out.push({
      id,
      state: GOV_STATES[p.state] ?? "None",
      submittedAt: p.submittedAt,
      decidingAt: p.decidingAt,
      endsAt: p.endsAt,
      confirmingSince: p.confirmingSince,
      finishedAt: p.finishedAt,
      enactAt: p.enactAt,
      content: p.content,
      ayes: p.ayes,
      nays: p.nays,
      support: p.support,
      seeded: p.seeded ?? 0n,
      seeders: Number(p.seeders ?? 0n),
      passing,
      params: {
        submissionDeposit: p.p.submissionDeposit,
        decisionDeposit: p.p.decisionDeposit,
        decideTimeout: Number(p.p.decideTimeout),
        votingPeriod: Number(p.p.votingPeriod),
        confirmPeriod: Number(p.p.confirmPeriod),
        lockPeriod: Number(p.p.lockPeriod),
        minApprovalBps: Number(p.p.minApprovalBps),
        minSupportBps: Number(p.p.minSupportBps),
      },
    });
  }
  return out;
}

/** One thing that happened to a proposal, from the governor's events, oldest first. Accounts are one-time accounts. */
export type GovEvent =
  | { kind: "proposed"; account: Address; uri: string; content: Hex; deposit: bigint }
  | { kind: "seeded"; account: Address; deposit: bigint; counted: bigint; seeded: bigint; started: boolean; queued: boolean }
  | { kind: "deciding"; endsAt: bigint }
  | { kind: "voted"; account: Address; choice: number; conviction: number; amount: bigint }
  | { kind: "voteRemoved"; account: Address }
  | { kind: "finished"; state: GovState; ayes: bigint; nays: bigint; support: bigint }
  | { kind: "expired" }
  | { kind: "cancelled"; reason: string }
  | { kind: "killed"; reason: string }
  | { kind: "burned"; account: Address; amount: bigint };

export type GovActivity = GovEvent & { txHash: Hex; block: bigint; at?: number };

/**
 * A proposal's history from the governor's events, oldest first, each with its transaction. A changed vote shows as
 * a second `voted` from the same account; the last one counts. `fromBlock` is the governor's deploy block.
 */
export async function govActivity(pub: PublicClient, governor: Address, id: bigint, fromBlock: bigint, opts: { chunk?: bigint; times?: boolean } = {}): Promise<GovActivity[]> {
  const head = await pub.getBlockNumber();
  const chunk = opts.chunk ?? 1_000_000n;
  const out: GovActivity[] = [];
  for (let from = fromBlock; from <= head; from += chunk) {
    const to = from + chunk - 1n < head ? from + chunk - 1n : head;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const logs = (await pub.getContractEvents({ address: governor, abi: GOV, args: { id }, fromBlock: from, toBlock: to } as any)) as any[];
    for (const l of logs) {
      const a = l.args ?? {};
      if (a.id !== id) continue;
      const base = { txHash: l.transactionHash as Hex, block: l.blockNumber as bigint };
      const n = l.eventName as string;
      const e: GovEvent | null =
        n === "Proposed" ? { kind: "proposed", account: a.account, uri: a.uri, content: a.content, deposit: a.deposit }
        : n === "DecisionDeposit" ? { kind: "seeded", account: a.account, deposit: a.deposit, counted: a.counted, seeded: a.seeded, started: a.started, queued: a.queued }
        : n === "DecidingStarted" ? { kind: "deciding", endsAt: a.endsAt }
        : n === "Voted" ? { kind: "voted", account: a.account, choice: Number(a.choice), conviction: Number(a.conviction), amount: a.amount }
        : n === "VoteRemoved" ? { kind: "voteRemoved", account: a.account }
        : n === "Finished" ? { kind: "finished", state: GOV_STATES[Number(a.state)] ?? "None", ayes: a.ayes, nays: a.nays, support: a.support }
        : n === "Expired" ? { kind: "expired" }
        : n === "Cancelled" ? { kind: "cancelled", reason: a.reason }
        : n === "Killed" ? { kind: "killed", reason: a.reason }
        : n === "Burned" ? { kind: "burned", account: a.account, amount: a.amount }
        : null;
      if (e) out.push({ ...e, ...base });
    }
  }
  if (opts.times !== false) {
    const blocks = [...new Set(out.map((x) => x.block))];
    const times = new Map<bigint, number>();
    await Promise.all(blocks.map(async (b) => times.set(b, Number((await pub.getBlock({ blockNumber: b })).timestamp))));
    for (const x of out) x.at = times.get(x.block);
  }
  return out;
}

/** Anyone may move proposals on and count the governor's holder rewards; these build those calls (no key needed). */
export const govCalls = {
  burnForfeited: (account: Address): Hex => encodeFunctionData({ abi: GOV, functionName: "burnForfeited", args: [account] }),
  finish: (id: bigint): Hex => encodeFunctionData({ abi: GOV, functionName: "finish", args: [id] }),
  expire: (id: bigint): Hex => encodeFunctionData({ abi: GOV, functionName: "expire", args: [id] }),
  advance: (): Hex => encodeFunctionData({ abi: GOV, functionName: "advance", args: [] }),
  collectHolderRewards: (): Hex => encodeFunctionData({ abi: GOV, functionName: "collectHolderRewards", args: [] }),
};

/** Longest comment on a proposal, in characters. */
export const COMMENT_MAX = 500;

/**
 * The message a comment on a proposal is signed as (EIP-191), with the account's comment key (GloamPrivate.commentKey).
 * The site's /api/comments builds the same text to check it, so keep the two in step.
 */
export function commentMessage(c: { chainId: number; governor: Address; id: bigint; at: number; text: string }): string {
  return `Cloak comment v1\nchain ${c.chainId}\ngovernor ${c.governor.toLowerCase()}\nproposal ${c.id}\nat ${c.at}\n\n${c.text}`;
}
