import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAND_SERVERS, sealBid, unsealBid, drandRoundAt, drandRoundTime, commitmentOf, Cloak, bucketDeposit, budgetBuckets } from "../dist/index.js";

const preimage = {
  auction: "0x1111111111111111111111111111111111111111",
  bidder: "0x2222222222222222222222222222222222222222",
  tick: 42,
  quantity: 123456789000000000000n,
  salt: "0x" + "ab".repeat(32),
};

test("sealed bid opens once its drand round has passed", async () => {
  const pastRound = drandRoundAt(Math.floor(Date.now() / 1000) - 60);
  const sealed = await sealBid(preimage, pastRound);
  const opened = await unsealBid(sealed);
  assert.deepEqual(opened, preimage);
});

test("sealed bid cannot be opened before its round", async () => {
  const futureRound = drandRoundAt(Math.floor(Date.now() / 1000) + 3600);
  assert.ok(drandRoundTime(futureRound) > Date.now() / 1000);
  const sealed = await sealBid(preimage, futureRound);
  await assert.rejects(unsealBid(sealed));
});

test("quote picks the tick at or below max price and buckets the deposit", () => {
  const c = new Cloak(/** @type any */ ({}));
  const q = c.quoteBid({ minPrice: 10n ** 14n, tickSize: 10n ** 14n, numTicks: 100 }, 25n * 10n ** 13n, 1000n * 10n ** 18n);
  assert.equal(q.tick, 1); // 0.00025 → tick 1 (0.0002)
  assert.equal(q.cost, 2n * 10n ** 17n);
  assert.equal(q.deposit, 2n * 10n ** 17n);
  assert.equal(bucketDeposit(3n * 10n ** 18n), 5n * 10n ** 18n);
  assert.equal(bucketDeposit(26n * 10n ** 13n), 5n * 10n ** 14n);
  assert.equal(bucketDeposit(10n ** 15n), 10n ** 15n);
  assert.deepEqual(budgetBuckets(3n, 4), [5n, 10n, 20n, 50n]);
});

test("commitment matches the contract encoding shape", () => {
  const h = commitmentOf(preimage.auction, preimage.bidder, preimage.tick, preimage.quantity, preimage.salt);
  assert.match(h, /^0x[0-9a-f]{64}$/);
});

test("a drand server that is down, or lies, never decides: the next one opens the bid, and a wrong beacon is refused", async () => {
  const real = globalThis.fetch;
  const round = drandRoundAt(Math.floor(Date.now() / 1000) - 600);
  const p = { auction: "0x" + "11".repeat(20), bidder: "0x" + "22".repeat(20), tick: 3, quantity: 5n, salt: "0x" + "33".repeat(32) };
  const asked = [];
  try {
    // sealing asks nobody
    globalThis.fetch = async () => { throw new Error("offline"); };
    const sealed = await sealBid(p, round);
    await assert.rejects(unsealBid(sealed), /no drand server answered/);
    // two servers down, one answering another round: the last one opens it
    let answer;
    for (const u of DRAND_SERVERS) answer ??= await real(`${u}/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/${round}`, { signal: AbortSignal.timeout(6000) }).then((r) => r.json()).catch(() => undefined);
    globalThis.fetch = async (u) => {
      const host = new URL(u).host;
      asked.push(host);
      if (host === "api.drand.sh") return new Response("down", { status: 500 });
      if (host === "api2.drand.sh") throw new Error("timeout");
      if (host === "api3.drand.sh") return Response.json({ ...answer, round: round - 1 });
      return Response.json(answer);
    };
    assert.equal((await unsealBid(sealed)).quantity, 5n);
    assert.ok(new Set(asked).size >= 3 && asked.at(-1) === "drand.cloudflare.com"); // it starts with whichever answered last
    // a server that answers with a wrong signature can't open or forge anything
    globalThis.fetch = async () => Response.json({ ...answer, signature: answer.signature.replace(/^../, "00") });
    await assert.rejects(unsealBid(sealed));
  } finally {
    globalThis.fetch = real;
  }
});
