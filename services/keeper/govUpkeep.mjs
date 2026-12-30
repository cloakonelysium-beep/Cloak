// The governor's upkeep, pressed by the keeper on a schedule (second pass): finish a proposal once its voting is over,
// expire one whose decision deposit never came, and start the next queued one when a slot is free. Anyone may press
// these; doing it on time means nobody else picks the moment. Each is simulated first, and sent only if it would
// succeed, so a call that's early (still confirming, say) costs nothing. A rejected or killed proposal's decision
// deposits are burned too, so they don't wait on their owners.
import { CLOAK_GOVERNOR_ABI } from "@cloakely/sdk";
import { parseAbi, parseAbiItem } from "viem";

const SUBMITTED = 1;
const DECIDING = 3;
const BURNED = [5, 8]; // rejected, killed
const SEEDED = parseAbiItem("event DecisionDeposit(uint256 indexed id, address indexed account, uint256 deposit, uint256 counted, uint256 seeded, bool started, bool queued)");
const EXTRA = parseAbi(["function queued() view returns (uint256[])", "function deciding() view returns (uint256)"]);
/** How many of the newest proposals are looked at each round (older ones are long finished). */
const RECENT = 50n;

/**
 * @param send (call) => Promise<hash>, the keeper's own one-at-a-time sender
 * @param now () => chain seconds
 * @param fromBlock the governor's deploy block, where its events start
 */
export function createGovUpkeep({ publicClient, governor, account, send, now, fromBlock = 0n, log = () => {} }) {
  const burned = new Set(); // proposals whose deposits are dealt with, since this keeper started
  const read = (functionName, args = [], abi = CLOAK_GOVERNOR_ABI) => publicClient.readContract({ address: governor, abi, functionName, args });
  const ok = (functionName, args = []) =>
    publicClient.simulateContract({ address: governor, abi: CLOAK_GOVERNOR_ABI, functionName, args, account }).then(() => true, () => false);
  const press = async (functionName, args = []) => {
    if (!(await ok(functionName, args))) return null;
    const hash = await send({ address: governor, abi: CLOAK_GOVERNOR_ABI, functionName, args });
    log(`governor: ${functionName}(${args.join(", ")}) ${hash}`);
    return hash;
  };

  async function tick() {
    const done = [];
    const n = await read("proposalCount");
    const t = BigInt(now());
    for (let id = n > RECENT ? n - RECENT : 0n; id < n; id++) {
      const p = await read("proposal", [id]);
      const state = Number(p.state);
      if (state === DECIDING && t >= BigInt(p.endsAt)) {
        if (await press("finish", [id])) done.push(`finish ${id}`);
      } else if (state === SUBMITTED) {
        if (await press("expire", [id])) done.push(`expire ${id}`);
      } else if (BURNED.includes(state) && !burned.has(id)) {
        const seeds = await publicClient.getLogs({ address: governor, event: SEEDED, args: { id }, fromBlock });
        for (const a of new Set(seeds.map((l) => l.args.account))) if (await press("burnForfeited", [a])) done.push(`burn ${id}`);
        burned.add(id);
      }
    }
    // advance() never refuses, so only when a proposal waits and a slot is free
    const waiting = await read("queued", [], EXTRA).catch(() => []);
    if (waiting.length) {
      const [deciding, params] = await Promise.all([read("deciding", [], EXTRA), read("params")]);
      if (deciding < BigInt(params.maxDeciding) && (await press("advance"))) done.push("advance");
    }
    return done;
  }
  return { tick };
}
