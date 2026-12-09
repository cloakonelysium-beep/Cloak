import { useCallback, useEffect, useState } from "react";
import { formatEther, parseAbiItem, parseEther, type Address } from "viem";
import { GovChoice, govPosition, govProposals, lockPeriods, voteWeight, type GovProposal, type GovRecord } from "@cloakely/sdk";
import { GOVERNOR, GOVERNOR_BLOCK, IS_MAINNET, MAIN_VAULT_SHORT, txLink } from "../config";
import { friendly } from "../errors";
import { duration, short, tokens } from "../format";
import { useApp } from "../state";
import { Link, navigate } from "../router";
import { publicClient } from "../wallet";

/**
 * Private $CLOAK governance (CloakGovernor, docs/GOVERNANCE.md). Every proposal, deposit and vote is paid from the
 * private balance and sent by the relay, so the chain shows the vote and its size, never who cast it.
 *
 * Until the governor is deployed on this network (testnet first, docs/token/TESTNET.md), the page says what's coming.
 * On-screen copy follows the site's rules (no em dashes, colons or semicolons).
 */

const PROPOSED = parseAbiItem("event Proposed(uint256 indexed id, address indexed account, bytes32 content, string uri, uint256 deposit)");
const CONVICTIONS = [0, 1, 2, 3, 4, 5, 6];
const STATE_TEXT: Record<string, string> = {
  Submitted: "Waiting for a decision deposit",
  Queued: "In the queue",
  Deciding: "Voting open",
  Approved: "Passed",
  Rejected: "Rejected",
  Expired: "Expired",
  Cancelled: "Cancelled",
  Killed: "Stopped as spam",
};

const now = () => BigInt(Math.floor(Date.now() / 1000));
const pctOf = (a: bigint, b: bigint) => (b === 0n ? "0%" : `${(Number((a * 10_000n) / b) / 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`);

export function Govern() {
  if (!GOVERNOR) return <ComingSoon />;
  return <Live governor={GOVERNOR} />;
}

/** /app/govern/new: the proposal form on its own page, with what to know beside it (like Create a launch). */
export function GovernNew() {
  const { priv, unlock } = useApp();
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
          {priv ? (
            <ProposeCard governor={GOVERNOR} onDone={() => navigate("/app/govern")} />
          ) : (
            <div className="card">
              <p className="mute">Unlock your private account to propose.</p>
              <button className="btn btn-ink" style={{ marginTop: 16 }} onClick={() => unlock()}>Unlock</button>
            </div>
          )}
        </div>
        <div className="col">
          <div className="card">
            <div className="card-head"><h3>How a proposal goes</h3></div>
            <ol className="steps-list">
              <li><b>Publish it first.</b> Put the full text somewhere lasting, then paste the exact same text here so anyone can check they match.</li>
              <li><b>The submission deposit is burned</b> when the proposal opens. It keeps spam away.</li>
              <li><b>A decision deposit starts the vote.</b> Anyone can place it. It comes back if the proposal passes or is cancelled.</li>
              <li><b>Voting runs for a set time.</b> Holders vote Aye, Nay or Abstain, and lock longer to count more.</li>
              <li><b>It passes</b> when enough Ayes hold through the confirm period.</li>
            </ol>
          </div>
        </div>
      </div>
    </>
  );
}

function ComingSoon() {
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">$CLOAK</div>
          <h1>Private governance</h1>
        </div>
        <span className="pill">Coming soon</span>
      </div>
      <div className="card">
        <h3>Vote without showing your wallet</h3>
        <p className="mute">
          Holders will propose and vote with $CLOAK from their private balance. The chain shows each vote and its size, never who cast it or what else they hold.
        </p>
        <p className="mute" style={{ marginTop: 10 }}>
          A vote counts for more the longer you lock it, from a tenth of its size with no lock up to six times for 32 weeks. Losing votes unlock when voting ends.
        </p>
        <p className="mute" style={{ marginTop: 10 }}>It opens on testnet first, and on mainnet once it has been tested in full.</p>
      </div>
    </div>
  );
}

function Live({ governor }: { governor: Address }) {
  const { priv, unlock, toast } = useApp();
  const [list, setList] = useState<(GovProposal & { uri?: string })[] | null>(null);
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<GovRecord[]>([]);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const ps = await govProposals(publicClient as never, governor);
        const logs = await publicClient.getLogs({ address: governor, event: PROPOSED, fromBlock: GOVERNOR_BLOCK }).catch(() => []);
        const uri = new Map(logs.map((l) => [l.args.id!.toString(), l.args.uri!]));
        if (!off) setList(ps.map((p) => ({ ...p, uri: uri.get(p.id.toString()) })));
      } catch (e) {
        if (!off) setErr(friendly(e));
      }
    })();
    return () => {
      off = true;
    };
  }, [governor, tick]);

  useEffect(() => {
    setMine(priv ? priv.govMine(governor) : []);
  }, [priv, governor, tick]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Governance</h1>
          <p>Every proposal, deposit and vote is paid from your private $CLOAK in {MAIN_VAULT_SHORT} and sent by the relay. The chain shows the vote and its size, never who cast it.{IS_MAINNET ? "" : " On testnet."}</p>
        </div>
        <Link to="/app/govern/new" className="btn btn-ink">New proposal</Link>
      </div>
      {err && <div className="err" style={{ margin: "16px 0" }}>{err}</div>}
      {!priv && (
        <div className="card" style={{ marginTop: 16 }}>
          <p className="mute">Unlock your private account to vote, propose or see your locks.</p>
          <button className="btn btn-ink" style={{ marginTop: 16 }} onClick={() => unlock()}>Unlock</button>
        </div>
      )}
      {priv && mine.length > 0 && <MyLocks governor={governor} recs={mine} onDone={refresh} />}
      <h2 style={{ marginTop: 28 }}>Proposals</h2>
      {list === null ? (
        <div className="empty">Reading proposals…</div>
      ) : list.length === 0 ? (
        <div className="empty">No proposals yet.</div>
      ) : (
        list.map((p) => <ProposalCard key={p.id.toString()} p={p} governor={governor} onDone={() => { toast("Sent privately"); refresh(); }} />)
      )}
    </div>
  );
}

function ProposalCard({ p, governor, onDone }: { p: GovProposal & { uri?: string }; governor: Address; onDone: () => void }) {
  const { priv } = useApp();
  const [choice, setChoice] = useState<GovChoice>(GovChoice.Aye);
  const [conviction, setConviction] = useState(1);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const open = p.state === "Deciding" && (now() < p.endsAt || p.passing);
  const total = p.ayes + p.nays;
  const left = p.endsAt > now() ? Number(p.endsAt - now()) : 0;

  const vote = async () => {
    if (!priv) return;
    setErr("");
    try {
      const amt = parseEther(amount || "0");
      if (amt === 0n) throw new Error("Enter how much $CLOAK to vote with.");
      await priv.govVote(governor, p.id, choice, choice === GovChoice.Abstain ? 0 : conviction, amt, setBusy);
      setAmount("");
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };

  const decide = async () => {
    if (!priv) return;
    setErr("");
    try {
      // the governor counts what arrives, after the vault's 0.5% cash-out fee: send a little more than the deposit
      const gross = (p.params.decisionDeposit * 10_000n + 9_949n) / 9_950n;
      await priv.govDecide(governor, p.id, gross, setBusy);
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="card-head">
        <h3>Proposal {p.id.toString()}</h3>
        <span className="pill">{STATE_TEXT[p.state] ?? p.state}</span>
      </div>
      {p.uri ? (
        <a className="link small" href={p.uri} target="_blank" rel="noreferrer">Read the proposal ↗</a>
      ) : (
        <span className="xs mute mono">{short(p.content)}</span>
      )}
      <div className="stats" style={{ marginTop: 12 }}>
        <div className="stat"><div className="k">Yes</div><div className="v">{pctOf(p.ayes, total)}</div></div>
        <div className="stat"><div className="k">No</div><div className="v">{pctOf(p.nays, total)}</div></div>
        <div className="stat"><div className="k">Support</div><div className="v">{tokens(p.support)} <span className="small mute">$CLOAK</span></div></div>
        <div className="stat"><div className="k">{p.state === "Deciding" ? "Ends in" : "Needs to pass"}</div><div className="v">{p.state === "Deciding" ? (left > 0 ? duration(left) : "Confirming") : `${p.params.minApprovalBps / 100}% yes`}</div></div>
      </div>
      {p.state === "Submitted" && priv && (
        <div style={{ marginTop: 12 }}>
          <p className="small mute">Voting starts once someone places the decision deposit of {tokens(p.params.decisionDeposit)} $CLOAK. It comes back when voting ends.</p>
          <button className="btn btn-ghost" disabled={!!busy} onClick={decide}>{busy || "Place the decision deposit privately"}</button>
        </div>
      )}
      {open && priv && (
        <div style={{ marginTop: 14 }}>
          <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
            {[GovChoice.Aye, GovChoice.Nay, GovChoice.Abstain].map((c) => (
              <button key={c} className={`btn ${choice === c ? "btn-ink" : "btn-ghost"}`} onClick={() => setChoice(c)}>
                {c === GovChoice.Aye ? "Yes" : c === GovChoice.Nay ? "No" : "Abstain"}
              </button>
            ))}
          </div>
          {choice !== GovChoice.Abstain && (
            <label className="small" style={{ display: "block", marginTop: 10 }}>
              Lock
              <select value={conviction} onChange={(e) => setConviction(Number(e.target.value))} style={{ marginLeft: 8 }}>
                {CONVICTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c === 0 ? "No lock, counts 0.1x" : `${lockPeriods(c) * (p.params.lockPeriod / 604_800)} weeks after the end if you win, counts ${c}x`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="row-flex" style={{ gap: 8, marginTop: 10 }}>
            <input className="input" inputMode="decimal" placeholder="$CLOAK to vote with" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <button className="btn btn-ink" disabled={!!busy} onClick={vote}>{busy || "Vote privately"}</button>
          </div>
          {amount && Number(amount) > 0 && (
            <p className="xs mute" style={{ marginTop: 6 }}>
              Counts as {tokens(voteWeight(parseEther(amount), choice === GovChoice.Abstain ? 0 : conviction))} $CLOAK of votes. The vault keeps 0.5% when it leaves.
            </p>
          )}
        </div>
      )}
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </div>
  );
}

function MyLocks({ governor, recs, onDone }: { governor: Address; recs: GovRecord[]; onDone: () => void }) {
  const { priv } = useApp();
  const [pos, setPos] = useState<Record<string, Awaited<ReturnType<typeof govPosition>>>>({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    (async () => {
      const out: typeof pos = {};
      for (const r of recs) out[r.account] = await govPosition(publicClient as never, r).catch(() => undefined as never);
      setPos(out);
    })();
  }, [recs]);

  const run = async (f: () => Promise<unknown>) => {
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

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h3>Your locks</h3><span className="xs mute">Kept on this device. Nobody else can see they are yours.</span></div>
      {recs.map((r) => {
        const p = pos[r.account];
        const free = p && p.freeAt !== null && p.freeAt <= now();
        const label = r.kind === "vote" ? `Vote on proposal ${r.proposalId}` : r.kind === "decide" ? `Decision deposit on proposal ${r.proposalId}` : "Your proposal's deposit";
        return (
          <div key={r.account} className="row" style={{ padding: "10px 0" }}>
            <span>
              {label}
              <span className="xs mute" style={{ display: "block" }}>
                {p ? `${tokens(p.amount)} $CLOAK ${free ? "free now" : p.freeAt === null ? "locked while the proposal runs" : `locked for ${duration(Number(p.freeAt - now()))}`}` : "Reading…"}
              </span>
            </span>
            <span className="row-flex" style={{ gap: 8 }}>
              {r.kind === "vote" && p && !p.removed && p.freeAt === null && (
                <button className="btn btn-ghost" disabled={!!busy} onClick={() => run(() => priv!.govRemoveVote(r))}>Take back</button>
              )}
              {free && p!.amount > 0n && (
                <button className="btn btn-ink" disabled={!!busy} onClick={() => run(() => priv!.govRelease(r, setBusy))}>{busy || "Bring back privately"}</button>
              )}
              {txLink(r.txHash) && <a className="xs link" href={txLink(r.txHash)} target="_blank" rel="noreferrer">tx ↗</a>}
            </span>
          </div>
        );
      })}
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </div>
  );
}

function ProposeCard({ governor, onDone }: { governor: Address; onDone: () => void }) {
  const { priv } = useApp();
  const [text, setText] = useState("");
  const [uri, setUri] = useState("");
  const [deposit, setDeposit] = useState<bigint | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    publicClient
      .readContract({ address: governor, abi: [parseAbiItem("function params() view returns (uint128,uint128,uint32,uint32,uint32,uint32,uint32,uint16,uint16,uint16)")], functionName: "params" })
      .then((p) => setDeposit(p[0]))
      .catch(() => {});
  }, [governor]);

  const propose = async () => {
    if (!priv || deposit === null) return;
    setErr("");
    try {
      if (!text.trim() || !uri.trim()) throw new Error("Write the proposal and where it's published.");
      const gross = (deposit * 10_000n + 9_949n) / 9_950n;
      await priv.govPropose(governor, text, uri.trim(), gross, setBusy);
      setText("");
      setUri("");
      onDone();
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="card">
      <div className="card-head"><h3>The proposal</h3>{deposit !== null && <span className="xs mute">Deposit {formatEther(deposit)} $CLOAK</span>}</div>
      <div className="field"><label><span>The proposal's exact text</span></label><textarea className="input" rows={6} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="field"><label><span>Where it's published</span><span>a link</span></label><input className="input" placeholder="https://" value={uri} onChange={(e) => setUri(e.target.value)} /></div>
      <p className="note">The submission deposit is burned when the proposal opens. It's paid from your private $CLOAK.</p>
      <button className="btn btn-ink btn-lg btn-block" style={{ marginTop: 16 }} disabled={!!busy || deposit === null} onClick={propose}>{busy || "Propose privately"}</button>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </div>
  );
}
