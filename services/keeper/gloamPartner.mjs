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

const ACTIVITY_URL = "https://www.gloam.trade/api/v1/activity?limit=200"; // 200 is the most it lists
const UNSHIELDED = parseAbi(["event Unshielded(bytes32 indexed nullifier, address indexed asset, address indexed to, uint256 amount)"]);

export class GloamNoAnswer extends Error {}

/**
 * @param apiKey   Cloak's Gloam key (gloam_live_… on mainnet). Without it, or without a vault, this returns null: off.
 * @param vault    the vault Gloam's partner relay serves on this chain
 * @param chainId  the keeper's chain
 */
export function createGloamPartner({ apiKey, vault, chainId, url = DEFAULT_URL, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, log = () => {} }) {
  if (!apiKey || !vault) return null;
  if (!/^gloam_(live|test)_/.test(apiKey)) throw new Error("GLOAM_API_KEY doesn't look like a Gloam key (gloam_live_… or gloam_test_…)");
  const served = vault.toLowerCase();
  let sent = 0;
  let refused = 0;
  let noAnswer = 0;

  /** True for a call this partner relay takes: an unshield on the vault Gloam serves. */
  function takes(vaultAddress, functionName) {
    return functionName === "unshield" && vaultAddress.toLowerCase() === served;
  }

  /**
   * Sends one unshield. Returns the hash when Gloam sent it, null when Gloam refused it (the keeper sends it then).
   * Throws GloamNoAnswer when it can't tell.
   */
  async function unshield([proof, root, nullifier, asset, to, amount]) {
    const body = { chainId, action: "unshield", proof, root, nullifier, asset, to, amount: amount.toString() };
    let res;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        // never follow one: it would arrive without the key. A redirect is a refusal, and the keeper sends it itself
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      noAnswer++;
      log(`[gloam partner] no answer for ${nullifier}: ${e.name === "TimeoutError" ? "timed out" : e.message}`);
      throw new GloamNoAnswer("Gloam's relay didn't answer, try again in a minute");
    }
    const json = await res.json().catch(() => null);
    const hash = json?.data?.hash ?? json?.hash;
    if (res.ok && typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash)) {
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
    const why = json?.error?.code ?? json?.code ?? json?.error?.message ?? json?.error ?? res.status;
    log(`[gloam partner] refused ${nullifier} (${res.status} ${typeof why === "string" ? why : JSON.stringify(why)}), the keeper sends it`);
    return null;
  }

  return { takes, unshield, stats: () => ({ vault: served, sent, refused, noAnswer }) };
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
