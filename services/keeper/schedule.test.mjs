// node --test services/keeper/schedule.test.mjs
// Keeper audit (Dec 12): a scheduled withdrawal piece the relay refuses because its wallet is at the reserve (503) or
// its budget is busy (429) waits and tries again; it's never dropped for that, however long it lasts.
import assert from "node:assert/strict";
import test from "node:test";
import { encodeFunctionData, parseAbi } from "viem";
import { startSchedule } from "./schedule.mjs";

const UNSHIELD = parseAbi(["function unshield(bytes proof, bytes32 root, bytes32 nullifier, address asset, address to, uint256 amount)"]);
const call = { kind: "gloamUnshield", to: "0x00000000000000000000000000000000000ba017", data: encodeFunctionData({ abi: UNSHIELD, functionName: "unshield", args: ["0x", "0x" + "00".repeat(32), "0x" + "77".repeat(32), "0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000beef", 1n] }) };

for (const status of [503, 429]) {
  test(`a piece refused with ${status} for hours stays waiting, then goes out`, async () => {
    let t = 1_000_000;
    let refuse = true;
    const s = startSchedule({
      tickMs: 0,
      now: () => t,
      gloam: { check: async () => null, send: async () => { if (refuse) throw Object.assign(new Error("the relay is low on gas right now"), { status }); return "0xsent"; } },
    });
    const [id] = await s.add({ pieces: [{ call, notBefore: t }] });
    for (let i = 0; i < 30; i++) { await s.tick(); t += 600; } // five hours of refusals, well past the 8 tries a real failure gets
    assert.equal(s.status([id])[0].state, "waiting");
    refuse = false;
    await s.tick();
    assert.equal(s.status([id])[0].state, "sent");
  });
}
