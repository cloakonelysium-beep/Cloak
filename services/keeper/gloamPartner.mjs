// Gloam's partner relay (gloam.trade/docs/partners), used by the keeper's own relay (gloam.mjs) for plain cash outs.
//
// Why: a cash out sent through Gloam's relay with Cloak's API key is counted to Cloak on Gloam's partner dashboard,
// with Gloam's 0.5% vault fee on it (the record for the agreed fee share), and Gloam's relay pays the gas instead of
// the keeper. Spec: the partner note, kept privately (Plan 2).
//
// What it sends: only a vault `unshield` whose vault is the one Gloam's partner relay serves for this chain
// (GLOAM_PARTNER_VAULT). Gloam's partner relay serves its current vault only, so on Elysium today that is its
// post-quantum vault: cash outs from the old vault never match and stay on the keeper, as before.
// Swaps, batches, bids, receive and memos stay on the keeper.
//
// Private sends on that same vault (a vault `transfer`: plain sends, payment links, requests) can go through it too.
// Off unless GLOAM_PARTNER_SENDS_MONTHLY says how much HYPE of gas they may use in a calendar month (createSendBudget).
// Once it's used up, or can't be read, sends go out from the keeper as before. Their answers are read more strictly
// than a cash out's: see `transfer` below.
//
// What happens on each answer:
//   - sent (2xx with a hash): the keeper returns that hash and spends none of its own gas;
//   - refused (any other HTTP answer: a limit, the relay off, a check it makes): the keeper sends it itself, as today.
//     A refusal sends nothing, so nothing can go twice;
//   - no answer (network error, timeout): the keeper can't know whether Gloam sent it, so it sends nothing either and
//     answers "try again". The retry finds the note spent if Gloam's send landed.
//
// The key: GLOAM_API_KEY, from Render's secrets only. It is never logged, never in the repository, never in a reply.
// No partner fee is ever sent (Bob, Dec 9): Cloak charges its users nothing on top.

import { parseAbi, parseEventLogs, zeroAddress } from "viem";

// www.: gloam.trade answers with a redirect to www.gloam.trade, and a redirect to another host drops the Authorization
// header (fetch's rule), so every cash out reached Gloam without the key and came back 401 missing_key (Dec 13)
const DEFAULT_URL = "https://www.gloam.trade/api/v1/relay";
const TIMEOUT_MS = 20_000;
const SEND_TIMEOUT_MS = 45_000; // a send's proof goes out in parts, each waited for
/** What a private send uses in all, its proof's parts included (docs/FEE-OPTIMIZATION.md). The transaction Gloam returns
 *  is only the last part, so no send is ever counted at less than this. */
const SEND_GAS = 27_000_000n;
const PAUSE_MS = 30 * 60_000; // how long sends stay on the keeper after an answer that says nothing certain
/** Refusals that say nothing went out, though they come as a 5xx. Every other 5xx may have sent. */
const SENT_NOTHING = new Set(["check_failed", "gas_high", "relay_off", "relay_empty", "spend_cap"]);
/** Connection errors from before the request left: Gloam never had it. */
const NEVER_LEFT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);

const LISTED = 200; // the most it lists
const ACTIVITY_URL = `https://www.gloam.trade/api/v1/activity?limit=${LISTED}`;
const UNSHIELDED = parseAbi(["event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);

export class GloamNoAnswer extends Error {}

/**
 * @param apiKey   Cloak's Gloam key (gloam_live_… on mainnet). Without it, or without a vault, this returns null: off.
 * @param vault    the vault Gloam's partner relay serves on this chain
 * @param chainId  the keeper's chain
 * @param sendBudget  what private sends may use (createSendBudget), or omit it: sends stay on the keeper
 */
export function createGloamPartner({ apiKey, vault, chainId, url = DEFAULT_URL, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, sendTimeoutMs = SEND_TIMEOUT_MS, sendBudget = null, now = () => Date.now(), log = () => {} }) {
  if (!apiKey || !vault) return null;
  if (!/^gloam_(live|test)_/.test(apiKey)) throw new Error("GLOAM_API_KEY doesn't look like a Gloam key (gloam_live_… or gloam_test_…)");
  const served = vault.toLowerCase();
  let sent = 0;
  let refused = 0;
  let noAnswer = 0;

  let sendsPausedUntil = 0;

  /** True for a call this partner relay takes: an unshield on the vault Gloam serves, or a transfer when sends are on. */
  function takes(vaultAddress, functionName) {
    return (functionName === "unshield" || (functionName === "transfer" && !!sendBudget)) && vaultAddress.toLowerCase() === served;
  }

  const post = (body, ms) =>
    fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      // never follow one: it would arrive without the key. A redirect is a refusal, and the keeper sends it itself
      redirect: "manual",
      signal: AbortSignal.timeout(ms),
    });
  const hashIn = (json) => {
    const hash = json?.data?.hash ?? json?.hash;
    return typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash) ? hash : null;
  };
  const reason = (res, json) => {
    const why = json?.error?.code ?? json?.code ?? json?.error?.message ?? json?.error ?? res.status;
    return typeof why === "string" ? why : JSON.stringify(why);
  };

  /**
   * Sends one unshield. Returns the hash when Gloam sent it, null when Gloam refused it (the keeper sends it then).
   * Throws GloamNoAnswer when it can't tell.
   */
  async function unshield([proof, root, nullifier, asset, to, amount]) {
    const body = { chainId, action: "unshield", proof, root, nullifier, asset, to, amount: amount.toString() };
    let res;
    try {
      res = await post(body, timeoutMs);
    } catch (e) {
      noAnswer++;
      log(`[gloam partner] no answer for ${nullifier}: ${e.name === "TimeoutError" ? "timed out" : e.message}`);
      throw new GloamNoAnswer("Gloam's relay didn't answer, try again in a minute");
    }
    const json = await res.json().catch(() => null);
    const hash = hashIn(json);
    if (res.ok && hash) {
      sent++;
      log(`[gloam partner] unshield ${hash} counted to Cloak`);
      return hash;
    }
    if (res.ok) {
      // a 2xx without a hash: it may have sent, so don't send it again
      noAnswer++;
      throw new GloamNoAnswer("Gloam's relay gave no transaction, try again in a minute");
    }
    refused++;
    log(`[gloam partner] refused ${nullifier} (${res.status} ${reason(res, json)}), the keeper sends it`);
    return null;
  }

  /**
   * Sends one private send. The hash when Gloam sent it, null when it provably didn't (no budget left, or a refusal that
   * sends nothing): the keeper sends it then. Anything less certain throws GloamNoAnswer, and the caller must not send
   * the note itself while Gloam's could still land. Sends then stay on the keeper for a while, so if Gloam's relay is
   * down one person is told to try again, not everyone.
   */
  async function transfer([proof, root, nullifier, commitments]) {
    if (!sendBudget || now() < sendsPausedUntil) return null;
    const hold = sendBudget.hold();
    if (!hold) return null;
    const unsure = (why) => {
      noAnswer++;
      sendsPausedUntil = now() + PAUSE_MS;
      hold.keep(); // it may have gone out, so it counts
      log(`[gloam partner] no clear answer for a send (${why}), sends stay on the keeper for ${PAUSE_MS / 60_000} minutes`);
      return new GloamNoAnswer("the relay didn't get a clear answer for this send, try again in a few minutes");
    };
    const refusedIt = (why) => {
      refused++;
      hold.drop();
      log(`[gloam partner] refused a send (${why}), the keeper sends it`);
      return null;
    };
    let res;
    try {
      res = await post({ chainId, action: "transfer", pool: vault, proof, root, nullifier, commitments: [...commitments] }, sendTimeoutMs);
    } catch (e) {
      if (NEVER_LEFT.has(e?.cause?.code)) return refusedIt(e.cause.code);
      throw unsure(e.name === "TimeoutError" ? "timed out" : e.message);
    }
    const json = await res.json().catch(() => null);
    const hash = hashIn(json);
    if (res.ok && hash) {
      sent++;
      hold.sent(hash);
      return hash;
    }
    const code = json?.error?.code ?? json?.code;
    // a 3xx or 4xx turned it away, except "the same proof is already being relayed" and a request that timed out there
    const turnedAway = res.status >= 300 && res.status < 500 && res.status !== 408 && code !== "in_flight" && code !== "maybe_sent";
    if (turnedAway || (!res.ok && SENT_NOTHING.has(code))) return refusedIt(`${res.status} ${reason(res, json)}`);
    throw unsure(`${res.status} ${reason(res, json)}`);
  }

  return { takes, unshield, transfer, stats: () => ({ vault: served, sent, refused, noAnswer }) };
}

/**
 * How much HYPE Cloak's users cashed out through Gloam's relay, for the Volume page's "via Cloak". Those transactions
 * come from Gloam's wallet, so nothing on chain says they are Cloak's: Gloam's record of our key does. It gives the
 * hashes only, and each amount is read from the vault's own event.
 *
 * Only a total goes out, and only up to the end of the last UTC day: a live figure would tell anyone watching which
 * withdrawal had just come through Cloak.
 *
 * @param keeper  the keeper's own wallet: what it sent, the page counts by itself
 * @returns {{ refresh: () => Promise<void>, total: () => { withdrawn: string | null, atLeast: boolean } } | null}
 *          withdrawn is wei, null until the record has been read once; atLeast when Gloam lists fewer than it counts
 */
export function createPartnerTotal({ apiKey, vault, chainId, publicClient, keeper, url = ACTIVITY_URL, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, now = () => Date.now(), log = () => {} }) {
  if (!apiKey || !vault) return null;
  const found = new Map(); // tx hash -> { amount, at }: a transaction never changes, so each is read once
  let read = false;
  let atLeast = false;

  async function refresh() {
    try {
      const res = await fetchImpl(url, { headers: { authorization: `Bearer ${apiKey}` }, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      const json = await res.json().catch(() => null);
      const data = json?.data ?? json;
      if (!res.ok || !Array.isArray(data?.recent)) throw new Error(`Gloam's activity answered ${res.status}`);
      const cashOuts = data.recent.filter((x) => x?.kind === "cash_out");
      let missed = Number(data.totals?.cashOuts ?? 0) > cashOuts.length;
      for (const x of cashOuts) {
        if (Number(x.chainId) !== chainId) continue;
        const hash = String(x.txHash).toLowerCase();
        if (!/^0x[0-9a-f]{64}$/.test(hash) || found.has(hash)) continue;
        try {
          const r = await publicClient.getTransactionReceipt({ hash });
          const { timestamp } = await publicClient.getBlock({ blockNumber: r.blockNumber });
          const paid = r.status !== "success" || r.from.toLowerCase() === keeper.toLowerCase() ? [] : parseEventLogs({ abi: UNSHIELDED, logs: r.logs });
          const amount = paid.filter((l) => l.address.toLowerCase() === vault.toLowerCase() && l.args.asset === zeroAddress).reduce((a, l) => a + l.args.amount, 0n);
          found.set(hash, { amount, at: Number(timestamp) });
        } catch {
          missed = true; // not mined yet, or the node didn't answer: read again next time
        }
      }
      atLeast = missed;
      read = true;
    } catch (e) {
      log(`[gloam partner] withdrawal total not refreshed: ${e.name === "TimeoutError" ? "timed out" : e.message}`);
    }
  }

  function total() {
    const today = Math.floor(now() / 86_400_000) * 86_400;
    const sum = [...found.values()].filter((x) => x.at < today).reduce((a, x) => a + x.amount, 0n);
    return { withdrawn: read ? sum.toString() : null, atLeast };
  }

  return { refresh, total };
}

/**
 * The gas private sends may use through Gloam's relay in one calendar month (UTC).
 *
 * The keeper has no disk and restarts often, so nothing is kept here that a restart would lose: the month is counted
 * again from Gloam's own record of our key, each send at what its transaction paid. Until that has been read, or when
 * the record no longer reaches back to the start of the month, hold() gives nothing and sends stay on the keeper.
 *
 * @param capWei  the most one month's sends may use. 0 or less turns sends off (null)
 * @returns {{ refresh, hold, status } | null}  hold() is null when there's no room, else it must end in sent, keep or drop
 */
export function createSendBudget({ apiKey, vault, chainId, publicClient, capWei, url = ACTIVITY_URL, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, now = () => Date.now(), log = () => {} }) {
  if (!apiKey || !vault || !(capWei > 0n)) return null;
  const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
  const costs = new Map(); // tx hash -> { month, wei, final }
  let month = monthOf(now());
  let covered = false; // every send of this month up to the last read is in `costs`
  let listed = new Set(); // what the last read listed, to tell that the next one follows on from it
  let heldWei = 0n; // sends out now
  let unsureWei = 0n; // sends that may have gone out, this month
  let priceWei = null;
  let running = null;

  /** A new month starts from nothing. It is still covered: a read that reached the old month's sends joins on to it. */
  function roll() {
    const m = monthOf(now());
    if (m === month) return;
    month = m;
    unsureWei = 0n;
    for (const [h, c] of costs) if (c.month !== m) costs.delete(h);
  }
  const used = () => [...costs.values()].reduce((a, c) => a + c.wei, 0n) + heldWei + unsureWei;

  async function read() {
    const [res, price] = await Promise.all([fetchImpl(url, { headers: { authorization: `Bearer ${apiKey}` }, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) }), publicClient.getGasPrice()]);
    const json = await res.json().catch(() => null);
    const recent = (json?.data ?? json)?.recent;
    if (!res.ok || !Array.isArray(recent)) throw new Error(`Gloam's activity answered ${res.status}`);
    roll();
    priceWei = price;
    // seconds or milliseconds; one with no time is taken as this month's
    const at = (x) => (Number(x?.ts) > 0 ? Number(x.ts) * (Number(x.ts) < 1e12 ? 1000 : 1) : now());
    const ids = recent.map((x) => String(x?.txHash).toLowerCase());
    const reachesBack = recent.length < LISTED || recent.some((x) => monthOf(at(x)) < month);
    const joinsOn = covered && ids.some((id) => listed.has(id));
    if (!reachesBack && !joinsOn && covered) log("[gloam partner] the record no longer reaches the start of the month, sends stay on the keeper until the next one");
    covered = reachesBack || joinsOn;
    listed = new Set(ids);
    for (const [i, x] of recent.entries()) {
      if (x?.kind !== "private_payment" || Number(x.chainId) !== chainId || monthOf(at(x)) !== month || !/^0x[0-9a-f]{64}$/.test(ids[i])) continue;
      if (!costs.has(ids[i])) costs.set(ids[i], { month, wei: SEND_GAS * price, final: false });
    }
    // what each really paid, once: a receipt never changes. One that can't be read stays at the estimate until next time
    await Promise.all(
      [...costs].filter(([, c]) => !c.final).map(async ([hash, c]) => {
        const r = await publicClient.getTransactionReceipt({ hash }).catch(() => null);
        if (r) Object.assign(c, { wei: (r.gasUsed > SEND_GAS ? r.gasUsed : SEND_GAS) * r.effectiveGasPrice, final: true });
      }),
    );
  }

  /** Reads the record again. Never throws. */
  function refresh() {
    return (running ??= read()
      .catch((e) => log(`[gloam partner] this month's sends not read: ${e.name === "TimeoutError" ? "timed out" : e.message}`))
      .finally(() => (running = null)));
  }

  /** Room for one send, held at once so sends arriving together can't all take the last of it. */
  function hold() {
    roll();
    if (!covered || priceWei === null) return null;
    const wei = SEND_GAS * priceWei;
    if (used() + wei > capWei) return null;
    heldWei += wei;
    let open = true;
    const end = (then) => (...a) => {
      if (!open) return;
      open = false;
      heldWei -= wei;
      then(...a);
    };
    return {
      sent: end((hash) => costs.has(hash.toLowerCase()) || costs.set(hash.toLowerCase(), { month: monthOf(now()), wei, final: false })),
      keep: end(() => (unsureWei += wei)),
      drop: end(() => {}),
    };
  }

  /** For the keeper's own logs and tests, never a public page: it moves with each send. */
  const status = () => (roll(), { month, ready: covered && priceWei !== null, usedWei: used(), capWei });
  return { refresh, hold, status };
}
