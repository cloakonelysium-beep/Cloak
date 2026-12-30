import { useCallback, useEffect, useMemo, useState } from "react";
import { formatEther, parseAbiItem, parseEther, type Address } from "viem";
import {
  GOV_DUST,
  GOV_MIN_HYPE_NOTE,
  GovChoice,
  PROPOSAL_LIMITS,
  govActivity,
  govPosition,
  govProposals,
  govRewards,
  lockPeriods,
  COMMENT_MAX,
  commentMessage,
  proposalDoc,
  readProposalDoc,
  voteWeight,
  type GovActivity,
  type GovProposal,
  type GovRecord,
} from "@cloakely/sdk";
import { CHAIN_ID, GOVERNOR, GOVERNOR_BLOCK, IS_MAINNET, MAIN_VAULT_SHORT, txLink } from "../config";
import { privateKeyToAccount } from "viem/accounts";
import { friendly } from "../errors";
import { duration, short, tokens } from "../format";
import { useApp } from "../state";
import { Link, navigate } from "../router";
import { publicClient } from "../wallet";
import { cloakAsset, cloakAssetReady } from "../cloakAsset";
import { once } from "../once";

/**
 * Private $CLOAK governance (CloakGovernor, docs/GOVERNANCE.md). Every proposal, deposit and vote is paid from the
 * private balance and sent by the relay, so the chain shows the vote and its size, never who cast it.
 *
 * /app/govern lists proposals as cards, /app/govern/:id is one proposal (tally, seeding, voting, its history) laid
 * out like a sealed launch, /app/govern/new is the form. On-screen copy has no em dashes, colons or semicolons.
 */

const PROPOSED = parseAbiItem("event Proposed(uint256 indexed id, address indexed account, bytes32 content, string uri, uint256 deposit)");
const CONVICTIONS = [0, 1, 2, 3, 4, 5, 6];
const FEE_GROSS = (net: bigint) => (net * 10_000n + 9_949n) / 9_950n; // the vault keeps 0.5% as a note leaves it

type Row = GovProposal & { uri?: string; title?: string; body?: string; link?: string; matches: boolean };
type Tone = "voting" | "confirming" | "waiting" | "passed" | "closed";

const nowS = () => Math.floor(Date.now() / 1000);
const pct = (a: bigint, b: bigint) => (b === 0n ? 0 : Number((a * 10_000n) / b) / 100);
const pctText = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
const choiceName = (c: number) => (c === GovChoice.Aye ? "Yes" : c === GovChoice.Nay ? "No" : "Abstain");

/** A length of time in plain words, in the largest whole unit ("1 hour", "4 weeks"). */
export function span(secs: number): string {
  const unit = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  if (secs <= 0) return "no time";
  if (secs % 604_800 === 0) return unit(secs / 604_800, "week");
  if (secs % 86_400 === 0) return unit(secs / 86_400, "day");
  if (secs % 3_600 === 0) return unit(secs / 3_600, "hour");
  if (secs >= 3_600) return `${(secs / 3_600).toLocaleString(undefined, { maximumFractionDigits: 1 })} hours`;
  return unit(Math.max(1, Math.round(secs / 60)), "minute");
}

function statusOf(p: GovProposal): { tone: Tone; label: string; when: string } {
  const t = nowS();
  const endsAt = Number(p.endsAt);
  const depositBy = Number(p.submittedAt) + p.params.decideTimeout;
  switch (p.state) {
    case "Submitted":
      return t <= depositBy
        ? { tone: "waiting", label: "Waiting for a deposit", when: `${duration(depositBy - t)} left` }
        : { tone: "closed", label: "Deposit window closed", when: "expires when anyone closes it" };
    case "Queued":
      return { tone: "waiting", label: "In the queue", when: "starts when a slot frees" };
    case "Deciding":
      if (t < endsAt) return { tone: "voting", label: "Voting", when: `ends in ${duration(endsAt - t)}` };
      if (p.passing && p.confirmingSince > 0n) {
        const until = Number(p.confirmingSince) + p.params.confirmPeriod;
        return { tone: "confirming", label: "Confirming", when: t < until ? `${duration(until - t)} to hold` : "ready to pass" };
      }
      return { tone: "closed", label: "Voting ended", when: "waiting to be counted" };
    case "Approved":
      return { tone: "passed", label: "Passed", when: dateOf(p.finishedAt) };
    case "Rejected":
      return { tone: "closed", label: "Rejected", when: dateOf(p.finishedAt) };
    case "Expired":
      return { tone: "closed", label: "Expired", when: dateOf(p.finishedAt) };
    case "Cancelled":
      return { tone: "closed", label: "Cancelled", when: dateOf(p.finishedAt) };
    case "Killed":
      return { tone: "closed", label: "Stopped as spam", when: dateOf(p.finishedAt) };
    default:
      return { tone: "closed", label: p.state, when: "" };
  }
}

/** Where an "also published" link opens: web links as they are, ipfs:// through a public gateway, anything else not at all. */
function webLink(u: string): string | undefined {
  const t = u.trim();
  if (/^https:\/\//i.test(t)) return t;
  const m = t.match(/^ipfs:\/\/(?:ipfs\/)?([a-zA-Z0-9]{46,})(\/.*)?$/);
  return m ? `https://ipfs.io/ipfs/${m[1]}${m[2] ?? ""}` : undefined;
}

const dateOf = (s: bigint | number) => (Number(s) ? new Date(Number(s) * 1000).toLocaleString(undefined, { month: "short", day: "numeric" }) : "");
const timeOf = (s?: number) => (s ? new Date(s * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/** Every proposal with its title and text read from the chain, newest first. */
async function loadRows(governor: Address): Promise<Row[]> {
  const ps = await govProposals(publicClient as never, governor);
  const logs = await publicClient.getLogs({ address: governor, event: PROPOSED, fromBlock: GOVERNOR_BLOCK }).catch(() => []);
  const uri = new Map(logs.map((l) => [l.args.id!.toString(), l.args.uri!]));
  return ps.map((p) => {
    const u = uri.get(p.id.toString());
    return { ...p, uri: u, ...readProposalDoc(u, p.content) };
  });
}

/** The private $CLOAK this account holds, or null until it's read. */
function usePrivateCloak(): bigint | null {
  const { priv } = useApp();
  const [bal, setBal] = useState<bigint | null>(null);
  useEffect(() => {
    if (!priv) return setBal(null);
    let off = false;
    cloakAssetReady()
      .then(async () => {
        const a = cloakAsset();
        if (!a) return;
        const b = await priv.balance(priv.market(a.token).pool);
        if (!off) setBal(b);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [priv]);
  return bal;
}

// ───────────────────────────── shared pieces ─────────────────────────────

/** The unlock prompt, centred, with what the wallet is waiting for while it unlocks. */
function UnlockBox({ text }: { text: string }) {
  const { unlock, unlocking, unlockStep, wallet } = useApp();
  return (
    <div className="card gov-unlock">
      <p>{text}</p>
      <button className="btn btn-ink" disabled={unlocking} onClick={() => unlock()}>
        {unlocking ? "Unlocking…" : wallet ? "Unlock" : "Sign in"}
      </button>
      {unlocking && unlockStep && <p className="gov-unlock-step">{unlockStep}</p>}
    </div>
  );
}

function StatusTag({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={`gtag ${tone}`}>
      <i className="gdot" />
      {label}
    </span>
  );
}

function TallyBar({ p, big }: { p: GovProposal; big?: boolean }) {
  const total = p.ayes + p.nays;
  const yes = pct(p.ayes, total);
  return (
    <div>
      <div className={`gbar ${big ? "big" : ""}`}>
        <i className="yes" style={{ width: `${total ? yes : 0}%` }} />
        <i className="no" style={{ width: `${total ? 100 - yes : 0}%` }} />
      </div>
      <div className="gtally">
        <span className="t-yes">Yes {pctText(yes)} · {tokens(p.ayes)}</span>
        <span className="t-no">No {pctText(total ? 100 - yes : 0)} · {tokens(p.nays)}</span>
      </div>
    </div>
  );
}

/** A progress line with the mark it must pass. */
function Meter({ label, value, need, now, fill }: { label: string; value: string; need: number; now: number; fill?: string }) {
  return (
    <div className="gmeter-wrap">
      <div className="gmrow"><span>{label}</span><span>{value}</span></div>
      <div className="gmeter">
        <i style={{ width: `${Math.min(100, Math.max(0, now))}%`, background: fill }} />
        <b style={{ left: `${Math.min(100, need)}%` }} />
      </div>
    </div>
  );
}

function supportShare(p: GovProposal, circulating: bigint | null) {
  if (!circulating) return { now: 0, text: "" };
  const s = pct(p.support, circulating);
  const need = p.params.minSupportBps / 100;
  return { now: need ? (s / need) * 100 : 0, text: `${pctText(s)} · needs ${pctText(need)}` };
}

function useCirculating(governor: Address | undefined) {
  const [c, setC] = useState<bigint | null>(null);
  useEffect(() => {
    if (!governor) return;
    publicClient
      .readContract({ address: governor, abi: [parseAbiItem("function circulating() view returns (uint256)")], functionName: "circulating" })
      .then(setC)
      .catch(() => {});
  }, [governor]);
  return c;
}

// ───────────────────────────── /app/govern ─────────────────────────────

export function Govern() {
  if (!GOVERNOR) return <ComingSoon />;
  return <Live governor={GOVERNOR} />;
}

function ComingSoon() {
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Governance</h1>
          <p>Holders will propose and vote with $CLOAK from their private balance. The chain shows each vote and its size, never who cast it.</p>
        </div>
      </div>
      <div className="empty"><h3>Coming soon</h3>It opens on testnet first, and on mainnet once it has been tested in full.</div>
    </div>
  );
}

type Filter = "all" | "voting" | "waiting" | "closed";

function Live({ governor }: { governor: Address }) {
  const { priv } = useApp();
  const [list, setList] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<GovRecord[]>([]);
  const [tick, setTick] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const circ = useCirculating(governor);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let off = false;
    loadRows(governor)
      .then((r) => !off && setList(r))
      .catch((e) => !off && setErr(friendly(e)));
    return () => {
      off = true;
    };
  }, [governor, tick]);

  useEffect(() => {
    setMine(priv ? priv.govMine(governor) : []);
  }, [priv, governor, tick]);

  // votes and deposits made on another device
  useEffect(() => {
    if (!priv) return;
    let off = false;
    priv
      .govRestore(governor, GOVERNOR_BLOCK)
      .then((found) => found && !off && setMine(priv.govMine(governor)))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [priv, governor]);

  const shown = (list ?? []).filter((p) => {
    const tone = statusOf(p).tone;
    if (filter === "voting") return tone === "voting" || tone === "confirming";
    if (filter === "waiting") return tone === "waiting";
    if (filter === "closed") return tone === "closed" || tone === "passed";
    return true;
  });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Governance</h1>
          <p>Every proposal, deposit and vote is paid from your private $CLOAK in {MAIN_VAULT_SHORT} and sent by the relay. The chain shows the vote and its size, never who cast it.{IS_MAINNET ? "" : " On testnet."}</p>
        </div>
        <Link to="/app/govern/new" className="btn btn-ink">New proposal</Link>
      </div>
      {err && <div className="err" style={{ marginBottom: 16 }}>{err}</div>}
      {!priv && <UnlockBox text="Unlock your private account to vote, seed a deposit, propose or see your locks." />}
      {priv && mine.length > 0 && <MyLocks governor={governor} recs={mine} onDone={refresh} />}

      <div className="tabs gov-filters">
        {(["all", "voting", "waiting", "closed"] as Filter[]).map((f) => (
          <button key={f} className={`tab ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : f === "voting" ? "Voting" : f === "waiting" ? "Waiting for a deposit" : "Closed"}
          </button>
        ))}
      </div>

      {list === null ? (
        <div className="empty">Reading proposals…</div>
      ) : !shown.length ? (
        <div className="empty">{list.length ? "Nothing here right now." : <>No proposals yet. <Link to="/app/govern/new">Write the first one</Link>.</>}</div>
      ) : (
        <div className="ggrid">
          {shown.map((p) => <ProposalCard key={p.id.toString()} p={p} circ={circ} />)}
        </div>
      )}
    </div>
  );
}

function ProposalCard({ p, circ }: { p: Row; circ: bigint | null }) {
  const st = statusOf(p);
  const votedOn = p.state === "Deciding" || p.state === "Approved" || p.state === "Rejected";
  const seeding = p.state === "Submitted";
  const sup = supportShare(p, circ);
  return (
    <Link to={`/app/govern/${p.id}`} className={`gcard ${st.tone}`}>
      <div className="gcard-top">
        <StatusTag tone={st.tone} label={st.label} />
        <span>Proposal {p.id.toString()}{st.when ? ` · ${st.when}` : ""}</span>
      </div>
      <h3>{p.title ?? `Proposal ${p.id}`}</h3>
      <p className="gcard-body">{p.body ?? (p.link ? "The text is published at the link on its page." : "No text was given with this proposal.")}</p>
      {votedOn && <TallyBar p={p} />}
      {p.state === "Deciding" && sup.text && <Meter label="Support" value={sup.text} need={100} now={sup.now} />}
      {seeding && (
        <Meter label="Decision deposit" value={`${tokens(p.seeded)} of ${tokens(p.params.decisionDeposit)} $CLOAK`} need={100} now={pct(p.seeded, p.params.decisionDeposit)} fill="var(--seal)" />
      )}
      <div className="gcard-foot">
        <span>Proposed privately</span>
        <span>{seeding ? `${p.seeders} seeding · add to it →` : votedOn ? `${tokens(p.ayes + p.nays)} votes` : "No vote"}</span>
      </div>
    </Link>
  );
}

// ───────────────────────────── /app/govern/:id ─────────────────────────────

export function GovernProposal({ id }: { id: bigint }) {
  const governor = GOVERNOR;
  const { priv, toast } = useApp();
  const [p, setP] = useState<Row | null>(null);
  const [acts, setActs] = useState<GovActivity[] | null>(null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<"votes" | "tx" | "comments">("votes");
  const circ = useCirculating(governor);
  const refresh = useCallback(() => {
    toast("Sent privately");
    setTick((t) => t + 1);
  }, [toast]);

  useEffect(() => {
    if (!governor) return;
    let off = false;
    loadRows(governor)
      .then((rows) => {
        if (off) return;
        const r = rows.find((x) => x.id === id);
        if (!r) setErr("There's no proposal with this number.");
        setP(r ?? null);
      })
      .catch((e) => !off && setErr(friendly(e)));
    govActivity(publicClient as never, governor, id, GOVERNOR_BLOCK)
      .then((a) => !off && setActs(a))
      .catch(() => !off && setActs([]));
    return () => {
      off = true;
    };
  }, [governor, id, tick]);

  if (!governor) return <ComingSoon />;
  if (err && !p) return <div className="err">{err}</div>;
  if (!p) return <p className="mute">Reading the proposal…</p>;

  const st = statusOf(p);
  const t = nowS();
  const open = p.state === "Deciding" && (t < Number(p.endsAt) || (p.passing && p.confirmingSince > 0n));
  const seeding = p.state === "Submitted" && t <= Number(p.submittedAt) + p.params.decideTimeout;
  const votes = latestVotes(acts ?? []);

  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/app/govern" className="small mute">← All proposals</Link>
        </div>
      </div>
      <div className="grid gov-detail">
        <div className="col">
          <StatusTag tone={st.tone} label={`${st.label}${st.when ? ` · ${st.when}` : ""}`} />
          <h1 className="gtitle">{p.title ?? `Proposal ${p.id}`}</h1>
          <div className="gmeta">
            <span>Proposal {p.id.toString()}</span>
            <span>Submitted {timeOf(Number(p.submittedAt))}</span>
            <span>Proposed privately</span>
            {p.link && webLink(p.link) && <a href={webLink(p.link)} target="_blank" rel="noreferrer">Also published ↗</a>}
          </div>

          <section className="gblock">
            <h4>Where it is</h4>
            <Timeline p={p} acts={acts ?? []} />
          </section>

          <section className="gblock">
            <h4>The proposal</h4>
            {p.body ? <div className="gtext">{p.body}</div> : <p className="mute">{p.link ? "This proposal's text is at the link above." : "No text was given with this proposal."}</p>}
            {p.body && (p.matches ? <div className="gcheck">✓ Matches the text the governor holds</div> : <div className="gcheck bad">This text doesn't match what the governor holds</div>)}
          </section>

          <section className="gblock gblock-tabs">
            <div className="gtabs">
              <button className={tab === "votes" ? "on" : ""} onClick={() => setTab("votes")}>Votes {votes.length}</button>
              <button className={tab === "tx" ? "on" : ""} onClick={() => setTab("tx")}>Transactions {acts?.length ?? ""}</button>
              <button className={tab === "comments" ? "on" : ""} onClick={() => setTab("comments")}>Comments</button>
            </div>
            {tab === "votes" && <VotesTable votes={votes} lockPeriod={p.params.lockPeriod} loading={acts === null} />}
            {tab === "tx" && <TxTable acts={acts} />}
            {tab === "comments" && <Comments id={p.id} />}
          </section>
        </div>

        <div className="col">
          <div className="gside">
            {(p.state === "Deciding" || p.state === "Approved" || p.state === "Rejected") && <TallyPanel p={p} circ={circ} live={open} />}
            {seeding && (priv ? <SeedPanel p={p} governor={governor} onDone={refresh} /> : <SeedInfo p={p} />)}
            {open && (priv ? <VotePanel p={p} governor={governor} onDone={refresh} /> : <UnlockBox text="Unlock your private account to vote." />)}
            {seeding && !priv && <UnlockBox text="Unlock your private account to add to the deposit." />}
            {!open && !seeding && <ClosedPanel p={p} />}
          </div>
        </div>
      </div>
    </>
  );
}

/** The last vote each account cast (a revote replaces it), minus removed ones. */
function latestVotes(acts: GovActivity[]) {
  const m = new Map<string, Extract<GovActivity, { kind: "voted" }>>();
  for (const a of acts) {
    if (a.kind === "voted") m.set(a.account.toLowerCase(), a);
    if (a.kind === "voteRemoved") m.delete(a.account.toLowerCase());
  }
  return [...m.values()].reverse();
}

function Timeline({ p, acts }: { p: GovProposal; acts: GovActivity[] }) {
  const find = (k: GovActivity["kind"]) => acts.find((a) => a.kind === k);
  const seeded = acts.filter((a) => a.kind === "seeded").at(-1);
  const deciding = find("deciding");
  const done = p.state === "Approved" || p.state === "Rejected";
  const dead = p.state === "Expired" || p.state === "Cancelled" || p.state === "Killed";
  const confirming = p.confirmingSince > 0n;
  const steps: { label: string; at: string; state: "done" | "now" | "todo" }[] = [
    { label: "Submitted", at: timeOf(Number(p.submittedAt)), state: "done" },
    { label: "Deposit filled", at: deciding ? timeOf(deciding.at) : seeded ? `${tokens(p.seeded)} so far` : "anyone can seed", state: deciding || p.state === "Queued" ? "done" : p.state === "Submitted" ? "now" : "todo" },
    { label: "Voting", at: deciding ? `until ${timeOf(Number(p.endsAt))}` : span(p.params.votingPeriod), state: done || confirming ? "done" : p.state === "Deciding" ? "now" : "todo" },
    { label: "Confirming", at: span(p.params.confirmPeriod), state: done ? "done" : confirming && p.state === "Deciding" ? "now" : "todo" },
    {
      label: p.state === "Rejected" ? "Rejected" : dead ? p.state === "Killed" ? "Stopped" : p.state : "Passed",
      at: done || dead ? timeOf(Number(p.finishedAt)) : `then ${span(p.params.lockPeriod)} lock`,
      state: done || dead ? "done" : "todo",
    },
  ];
  const reached = steps.filter((s) => s.state !== "todo").length;
  return (
    <div className={`gsteps ${p.state === "Rejected" || dead ? "ended" : ""}`}>
      <i className="gsteps-fill" style={{ width: `${Math.max(0, (reached - 1) / (steps.length - 1)) * 80}%` }} />
      {steps.map((s) => (
        <div key={s.label} className={`gstep ${s.state}`}>
          <div className="d" />
          <b>{s.label}</b>
          <span>{s.at}</span>
        </div>
      ))}
    </div>
  );
}

function VotesTable({ votes, lockPeriod, loading }: { votes: ReturnType<typeof latestVotes>; lockPeriod: number; loading: boolean }) {
  if (loading) return <p className="mute gpad">Reading votes…</p>;
  if (!votes.length) return <p className="mute gpad">No votes yet.</p>;
  return (
    <>
      <div className="gtable-wrap">
        <table className="gtable">
          <thead>
            <tr><th>Vote</th><th>Amount</th><th>Lock</th><th>Counts as</th><th>When</th></tr>
          </thead>
          <tbody>
            {votes.map((v) => (
              <tr key={v.txHash + v.account}>
                <td className={v.choice === GovChoice.Aye ? "t-yes" : v.choice === GovChoice.Nay ? "t-no" : "mute"}>{choiceName(v.choice)}</td>
                <td>{tokens(v.amount)}</td>
                <td>{v.conviction === 0 ? "No lock" : span(lockPeriod * lockPeriods(v.conviction))}</td>
                <td>{tokens(voteWeight(v.amount, v.conviction))}</td>
                <td>{txLink(v.txHash) ? <a href={txLink(v.txHash)} target="_blank" rel="noreferrer">{timeOf(v.at)} ↗</a> : timeOf(v.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">Who voted stays private. The chain shows each vote's side and size, never the wallet.</p>
    </>
  );
}

const ACT_TEXT: Record<GovActivity["kind"], string> = {
  proposed: "Proposed",
  seeded: "Added to the deposit",
  deciding: "Voting opened",
  voted: "Voted",
  voteRemoved: "Took a vote back",
  finished: "Counted",
  expired: "Expired",
  cancelled: "Cancelled",
  killed: "Stopped as spam",
  burned: "Deposit burned",
};

function TxTable({ acts }: { acts: GovActivity[] | null }) {
  if (!acts) return <p className="mute gpad">Reading the history…</p>;
  if (!acts.length) return <p className="mute gpad">Nothing yet.</p>;
  return (
    <div className="gtable-wrap">
      <table className="gtable">
        <thead>
          <tr><th>What</th><th>Amount</th><th>When</th><th>Transaction</th></tr>
        </thead>
        <tbody>
          {[...acts].reverse().map((a, i) => (
            <tr key={a.txHash + i}>
              <td>
                {a.kind === "voted" ? `Voted ${choiceName(a.choice)}` : a.kind === "finished" ? (a.state === "Approved" ? "Passed" : "Rejected") : ACT_TEXT[a.kind]}
              </td>
              <td>{"amount" in a ? tokens(a.amount) : "deposit" in a ? tokens(a.deposit) : ""}</td>
              <td>{timeOf(a.at)}</td>
              <td>{txLink(a.txHash) ? <a href={txLink(a.txHash)} target="_blank" rel="noreferrer">{short(a.txHash)} ↗</a> : short(a.txHash)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Comment = { author: string; text: string; at: number; sig: string };

/** Comments, signed with the private account's comment key (never the wallet) and kept by /api/comments. */
function Comments({ id }: { id: bigint }) {
  const { priv } = useApp();
  const [list, setList] = useState<Comment[] | null>(null);
  const [on, setOn] = useState(true);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const me = useMemo(() => (priv ? privateKeyToAccount(priv.commentKey()).address.toLowerCase() : ""), [priv]);
  const url = `/api/comments?chain=${CHAIN_ID}&governor=${GOVERNOR}&id=${id}`;

  const load = useCallback(() => {
    fetch(url)
      .then((r) => r.json())
      .then((j) => {
        setOn(j.on !== false);
        setList(Array.isArray(j.comments) ? j.comments : []);
      })
      .catch(() => setList([]));
  }, [url]);
  useEffect(load, [load]);

  function post(...a: Parameters<typeof post_>) {
    return once("Govern:post:559", () => post_(...a));
  }
  const post_ = async () => {
    if (!priv || !GOVERNOR) return;
    setErr("");
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      const at = Math.floor(Date.now() / 1000);
      const sig = await privateKeyToAccount(priv.commentKey()).signMessage({ message: commentMessage({ chainId: CHAIN_ID, governor: GOVERNOR, id, at, text: body }) });
      const r = await fetch("/api/comments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chain: CHAIN_ID, governor: GOVERNOR, id: id.toString(), text: body, at, sig }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "The comment wasn't saved");
      setText("");
      setList((l) => [j.comment as Comment, ...(l ?? [])]);
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  if (!on) return <p className="mute gpad">Comments aren't switched on for this site yet.</p>;
  return (
    <div className="gcomments">
      {priv ? (
        <div className="gcompose">
          <textarea className="input gov-textarea" rows={3} maxLength={COMMENT_MAX} placeholder="Add your two cents" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="gcompose-foot">
            <span className="small mute">Signed with your private account, never your wallet. {text.length} of {COMMENT_MAX}</span>
            <button className="btn btn-ink btn-sm" disabled={busy || !text.trim()} onClick={post}>{busy ? "Posting…" : "Post"}</button>
          </div>
          {err && <div className="err">{err}</div>}
        </div>
      ) : (
        <p className="small mute gpad">Unlock your private account to comment. Comments show a name made from your private account, never your wallet.</p>
      )}
      {list === null ? (
        <p className="mute gpad">Reading comments…</p>
      ) : !list.length ? (
        <p className="mute gpad">No comments yet.</p>
      ) : (
        list.map((c) => (
          <div key={c.sig} className="gcomment">
            <div className="gcomment-who">
              <span className="mono">{short(c.author)}</span>
              {c.author === me && <span className="otag">You</span>}
              <span>{timeOf(c.at)}</span>
            </div>
            <div className="gcomment-text">{c.text}</div>
          </div>
        ))
      )}
    </div>
  );
}

function TallyPanel({ p, circ, live }: { p: GovProposal; circ: bigint | null; live: boolean }) {
  const total = p.ayes + p.nays;
  const yes = pct(p.ayes, total);
  const need = p.params.minApprovalBps / 100;
  const sup = supportShare(p, circ);
  return (
    <div className="card">
      <div className="card-head"><h3>Tally</h3>{live && <StatusTag tone="voting" label="Live" />}</div>
      <TallyBar p={p} big />
      <div style={{ marginTop: 18 }}>
        <Meter label="Approval" value={`${pctText(yes)} · needs more than ${pctText(need)}`} need={need} now={yes} fill="var(--yes)" />
        {sup.text && <Meter label="Support" value={sup.text} need={100} now={sup.now} />}
      </div>
      <p className="note">Approval counts Yes against No, weighted by lock. Support counts every Yes and Abstain $CLOAK, without weights, against the $CLOAK in circulation.</p>
    </div>
  );
}

function SeedInfo({ p }: { p: GovProposal }) {
  return (
    <div className="card">
      <div className="card-head"><h3>Decision deposit</h3></div>
      <Meter label="Seeded" value={`${tokens(p.seeded)} of ${tokens(p.params.decisionDeposit)} $CLOAK`} need={100} now={pct(p.seeded, p.params.decisionDeposit)} fill="var(--seal)" />
      <p className="note">Anyone who wants this voted on can add to it. When it is full the vote starts.</p>
    </div>
  );
}

function SeedPanel({ p, governor, onDone }: { p: GovProposal; governor: Address; onDone: () => void }) {
  const { priv } = useApp();
  const have = usePrivateCloak();
  const left = p.params.decisionDeposit - p.seeded;
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const deadline = Number(p.submittedAt) + p.params.decideTimeout;
  function seed(...a: Parameters<typeof seed_>) {
    return once("Govern:seed:651", () => seed_(...a));
  }
  const seed_ = async () => {
    if (!priv) return;
    setErr("");
    try {
      const net = parseEther(amount || "0");
      if (net <= 0n) throw new Error("Enter how much $CLOAK to add.");
      await priv.govDecide(governor, p.id, FEE_GROSS(net > left ? left : net), setBusy);
      setAmount("");
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="card seed-panel">
      <div className="card-head"><h3>Decision deposit</h3><StatusTag tone="waiting" label={`${duration(Math.max(0, deadline - nowS()))} left`} /></div>
      <Meter label="Seeded" value={`${tokens(p.seeded)} of ${tokens(p.params.decisionDeposit)} $CLOAK`} need={100} now={pct(p.seeded, p.params.decisionDeposit)} fill="var(--seal)" />
      <p className="note" style={{ marginTop: 4 }}>
        Anyone who wants this voted on can add to it. When it reaches {tokens(p.params.decisionDeposit)} the vote starts. Your share comes back if it passes, is cancelled or the deposit isn't filled in time. If it's rejected the deposit is burned.
      </p>
      <div className="field" style={{ marginTop: 14 }}>
        <label><span>You add</span><span>{have !== null ? `Private ${tokens(have)} · ${tokens(left)} still needed` : `${tokens(left)} still needed`}</span></label>
        <div className="input-unit">
          <input className="input" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button className="btn btn-text btn-sm" onClick={() => setAmount(formatEther(left))}>Fill it</button>
        </div>
      </div>
      <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 12 }} disabled={!!busy} onClick={seed}>{busy || "Add to the deposit privately"}</button>
      <p className="note">Sent from your private balance by the relay. The vault keeps 0.5% as it leaves.</p>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function VotePanel({ p, governor, onDone }: { p: GovProposal; governor: Address; onDone: () => void }) {
  const { priv } = useApp();
  const have = usePrivateCloak();
  const [choice, setChoice] = useState<GovChoice>(GovChoice.Aye);
  const [conviction, setConviction] = useState(1);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const conv = choice === GovChoice.Abstain ? 0 : conviction;
  const amt = useMemo(() => {
    try {
      return parseEther(amount || "0");
    } catch {
      return 0n;
    }
  }, [amount]);
  const arrives = amt - (amt * 50n) / 10_000n;
  const lockFor = conv === 0 ? 0 : p.params.lockPeriod * lockPeriods(conv);
  const until = Number(p.endsAt) + lockFor;

  function vote(...a: Parameters<typeof vote_>) {
    return once("Govern:vote:707", () => vote_(...a));
  }
  const vote_ = async () => {
    if (!priv) return;
    setErr("");
    try {
      if (amt === 0n) throw new Error("Enter how much $CLOAK to vote with.");
      await priv.govVote(governor, p.id, choice, conv, amt, setBusy);
      setAmount("");
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="card">
      <div className="card-head"><h3>Vote</h3></div>
      <div className={`gseg c${choice}`}>
        {[GovChoice.Aye, GovChoice.Nay, GovChoice.Abstain].map((c) => (
          <button key={c} className={choice === c ? "on" : ""} onClick={() => setChoice(c)}>{choiceName(c)}</button>
        ))}
      </div>
      <div className="field">
        <label><span>Amount</span><span>{have !== null ? `Private ${tokens(have)} $CLOAK` : ""}</span></label>
        <div className="input-unit">
          <input className="input" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          {have !== null && have > 0n && <button className="btn btn-text btn-sm" onClick={() => setAmount(formatEther(have))}>Max</button>}
        </div>
      </div>
      {choice !== GovChoice.Abstain && (
        <>
          <div className="gmrow" style={{ marginTop: 4 }}><span>Lock it for more votes</span><span>if your side wins</span></div>
          {!IS_MAINNET && <p className="note" style={{ marginTop: 0, marginBottom: 10 }}>Testnet locks run in hours so they can be tried quickly. On mainnet each step is a week, from 1 to 32 weeks.</p>}
          <div className="glocks">
            {CONVICTIONS.map((c) => (
              <button key={c} className={conviction === c ? "on" : ""} onClick={() => setConviction(c)}>
                <b>{c === 0 ? "×0.1" : `×${c}`}</b>
                <i>{c === 0 ? "No lock" : span(p.params.lockPeriod * lockPeriods(c))}</i>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="gsum">
        <div className="row"><span className="mute">You vote</span><span>{choiceName(choice)} with {tokens(arrives > 0n ? arrives : 0n)}</span></div>
        <div className="row"><span className="mute">Locked</span><span>{conv === 0 ? "until voting ends" : `until ${timeOf(until)}, if ${choiceName(choice)} wins`}</span></div>
        <div className="row"><span className="mute">Counts as</span><b>{tokens(voteWeight(arrives > 0n ? arrives : 0n, conv))} votes</b></div>
      </div>
      <button className={`btn btn-lg btn-block gvote c${choice}`} disabled={!!busy} onClick={vote}>{busy || `Vote ${choiceName(choice)} privately`}</button>
      <p className="note">Sent from your private balance by the relay. The vault keeps 0.5% as it leaves, so that's taken off before it counts. You can change or take back your vote while voting is open.</p>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function ClosedPanel({ p }: { p: GovProposal }) {
  const st = statusOf(p);
  return (
    <div className="card">
      <div className="card-head"><h3>{st.label}</h3></div>
      <p className="mute">
        {p.state === "Approved"
          ? `It passed. Winning votes stay locked for their lock time, everything else can come back now.`
          : p.state === "Rejected"
            ? "It didn't pass. Winning No votes stay locked for their lock time, and the decision deposit is burned."
            : p.state === "Queued"
              ? "The deposit is full. Voting starts when one of the open proposals finishes."
              : p.state === "Submitted"
                ? "Nobody filled the decision deposit in time. Anyone can close it now, and every seed comes back."
                : "Every deposit and vote on it can come back now."}
      </p>
      <Link to="/app/govern" className="btn btn-ghost" style={{ marginTop: 16 }}>Your locks</Link>
    </div>
  );
}

// ───────────────────────────── /app/govern/new ─────────────────────────────

export function GovernNew() {
  const { priv } = useApp();
  if (!GOVERNOR) return <ComingSoon />;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>New proposal</h1>
          <p>Proposed from your private $CLOAK and sent by the relay. Nobody sees which wallet proposed it.</p>
        </div>
        <Link to="/app/govern" className="btn btn-ghost">All proposals</Link>
      </div>
      <div className="grid">
        <div className="col">
          {priv ? <ProposeCard governor={GOVERNOR} onDone={() => navigate("/app/govern")} /> : <UnlockBox text="Unlock your private account to propose." />}
        </div>
        <div className="col">
          <div className="card create-summary">
            <div className="card-head"><h3>How a proposal goes</h3></div>
            <ol className="steps-list">
              <li><b>Write it here.</b> The title and text go on chain with the proposal, so anyone can read them and check they match.</li>
              <li><b>The submission deposit is burned</b> when it opens. It keeps spam away.</li>
              <li><b>Holders seed the decision deposit.</b> Anyone can add to it, and the vote starts when it's full.</li>
              <li><b>Voting runs for a set time.</b> Holders vote Yes, No or Abstain, and lock longer to count more.</li>
              <li><b>It passes</b> when enough Yes votes hold through the confirm period.</li>
            </ol>
          </div>
        </div>
      </div>
    </>
  );
}

// ───────────────────────────── locks ─────────────────────────────

function MyLocks({ governor, recs, onDone }: { governor: Address; recs: GovRecord[]; onDone: () => void }) {
  const { priv } = useApp();
  const [pos, setPos] = useState<Record<string, Awaited<ReturnType<typeof govPosition>> & { hype: bigint }>>({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  // read again while the page stays open: a vote ends, a lock runs out
  useEffect(() => {
    let off = false;
    const read = async () => {
      const out: typeof pos = {};
      for (const r of recs)
        out[r.account] = await Promise.all([govPosition(publicClient as never, r), govRewards(publicClient as never, r)]).then(([x, h]) => ({ ...x, hype: h ?? 0n }), () => undefined as never);
      if (!off) setPos(out);
    };
    read();
    const every = setInterval(read, 30_000);
    return () => {
      off = true;
      clearInterval(every);
    };
  }, [recs]);

  function run(...a: Parameters<typeof run_>) {
    return once("Govern:run:835", () => run_(...a));
  }
  const run_ = async (f: () => Promise<unknown>) => {
    setErr("");
    try {
      await f();
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };

  const t = BigInt(nowS());
  // a proposal's own deposit is burned as it opens, so there's nothing to show for it unless it earned something
  const rows = recs.filter((r) => {
    const p = pos[r.account];
    return p ? p.amount >= GOV_DUST || p.burned > 0n || p.hype >= GOV_MIN_HYPE_NOTE : r.kind !== "propose";
  });
  if (!rows.length) return null;
  return (
    <div className="card" style={{ marginBottom: 24 }}>
      <div className="card-head"><h3>Your locks</h3><span className="xs mute">Only you can see these are yours</span></div>
      <div className="wlist">
        {rows.map((r) => {
          const p = pos[r.account];
          const free = p && p.freeAt !== null && p.freeAt <= t;
          const label = r.kind === "vote" ? `Vote on proposal ${r.proposalId}` : r.kind === "decide" ? `Deposit seed on proposal ${r.proposalId}` : "Your proposal's deposit";
          return (
            <div key={r.account} className="wrow">
              <div className="wrow-main">
                <Link to={r.proposalId !== undefined ? `/app/govern/${r.proposalId}` : "/app/govern"}><b>{label}</b></Link>
                <span className="mute small">
                  {p ? `${p.burned > 0n ? `${tokens(p.burned)} $CLOAK burned, the vote didn't pass` : `${tokens(p.amount)} $CLOAK · ${free ? "free now" : p.freeAt === null ? "locked while the proposal runs" : `locked for ${duration(Number(p.freeAt - t))}`}`}${p.hype >= GOV_MIN_HYPE_NOTE ? ` · ${tokens(p.hype)} HYPE earned` : ""}` : "Reading…"}
                </span>
              </div>
              <span className="row-flex" style={{ gap: 8 }}>
                {r.kind === "vote" && p && !p.removed && p.freeAt === null && (
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run(() => priv!.govRemoveVote(r))}>Take back</button>
                )}
                {free && (p!.amount >= GOV_DUST || p!.hype >= GOV_MIN_HYPE_NOTE) && (
                  <button className="btn btn-ink btn-sm" disabled={!!busy} onClick={() => run(() => priv!.govRelease(r, setBusy))}>{busy || "Bring back privately"}</button>
                )}
                {txLink(r.txHash) && <a className="xs link" href={txLink(r.txHash)} target="_blank" rel="noreferrer">tx ↗</a>}
              </span>
            </div>
          );
        })}
      </div>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </div>
  );
}

// ───────────────────────────── the form ─────────────────────────────

function ProposeCard({ governor, onDone }: { governor: Address; onDone: () => void }) {
  const { priv } = useApp();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [deposit, setDeposit] = useState<bigint | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    publicClient
      .readContract({ address: governor, abi: [parseAbiItem("function params() view returns (uint128,uint128,uint32,uint32,uint32,uint32,uint32,uint16,uint16,uint16)")], functionName: "params" })
      .then((p) => setDeposit(p[0]))
      .catch(() => {});
  }, [governor]);

  function propose(...a: Parameters<typeof propose_>) {
    return once("Govern:propose:900", () => propose_(...a));
  }
  const propose_ = async () => {
    if (!priv || deposit === null) return;
    setErr("");
    try {
      const doc = proposalDoc({ title, body, link });
      await priv.govPropose(governor, doc.text, doc.uri, FEE_GROSS(deposit), setBusy);
      setTitle("");
      setBody("");
      setLink("");
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="card">
      <div className="card-head"><h3>The proposal</h3>{deposit !== null && <span className="xs mute">Deposit {tokens(deposit)} $CLOAK</span>}</div>
      <div className="field">
        <label><span>Title</span><span>{title.length} of {PROPOSAL_LIMITS.title}</span></label>
        <input className="input" style={{ fontFamily: "var(--font-body)" }} maxLength={PROPOSAL_LIMITS.title} placeholder="Raise the per-bid cap on launches" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label><span>What it changes and why</span><span>{body.length} of {PROPOSAL_LIMITS.body}</span></label>
        <textarea className="input gov-textarea" rows={9} maxLength={PROPOSAL_LIMITS.body} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <div className="field">
        <label><span>Also published at</span><span>optional</span></label>
        <input className="input" placeholder="https:// or ipfs://" value={link} onChange={(e) => setLink(e.target.value)} />
      </div>
      <p className="note">{deposit !== null ? `${tokens(deposit)} $CLOAK` : "The submission deposit"} from your private balance is burned when it opens, whatever the result.</p>
      <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 16 }} disabled={!!busy || deposit === null} onClick={propose}>{busy || "Propose privately"}</button>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </div>
  );
}


