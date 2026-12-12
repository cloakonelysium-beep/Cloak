import { test } from "node:test";
import assert from "node:assert/strict";
import { buildClaimLink, parseClaimLink, buildRequestLink, parseRequestLink, gloamLinkKeys, gloamLinkAddress, gloamLinkCheck, openGloamLinkKeys, WrongPasscodeError, newLinkSecret, normalizeLinkAmount, typedDecimal, checkPayee } from "../dist/index.js";

test("claim link round-trips every field", () => {
  const secret = newLinkSecret();
  const url = buildClaimLink({ secret, block: 21500000n, token: "USDC", amount: "25", message: "Happy birthday 🎉", from: "Robin", locked: true, hint: "Our chain?", shares: 5 });
  assert.match(url, /^https:\/\/oncloak\.xyz\/claim#c[0-9A-Za-z]+$/, "only letters and digits after the #, so chat apps keep the whole link");
  const l = parseClaimLink(url);
  assert.deepEqual([...l.secret], [...secret]);
  assert.equal(l.block, 21500000n);
  assert.equal(l.token, "USDC");
  assert.equal(l.amount, "25");
  assert.equal(l.message, "Happy birthday 🎉");
  assert.equal(l.from, "Robin");
  assert.equal(l.locked, true);
  assert.equal(l.hint, "Our chain?");
  assert.equal(l.shares, 5);
  assert.equal(parseClaimLink(buildClaimLink({ secret, block: 1n })).shares, undefined);
});

test("a damaged or cut link is refused", () => {
  const url = buildClaimLink({ secret: newLinkSecret(), block: 1n, message: "gm" });
  for (const cut of [10, 25, 60]) assert.throws(() => parseClaimLink(url.slice(0, -cut)), /cut short|damaged/);
  assert.throws(() => parseClaimLink(url.slice(0, url.indexOf("#") + 30)), /cut short|damaged/);
  assert.throws(() => parseClaimLink("https://oncloak.xyz/claim#x=1"), /isn't a Cloak claim link/);
});

test("link keys: same secret same account; a passcode changes it and ignores case and spaces", async () => {
  const s = newLinkSecret();
  const a = await gloamLinkAddress(await gloamLinkKeys(s));
  assert.equal(a, await gloamLinkAddress(await gloamLinkKeys(s)));
  assert.match(a, /^cloak:gloamr1\./);
  const locked = await gloamLinkAddress(await gloamLinkKeys(s, "  Elysium  Testnet "));
  assert.notEqual(locked, a);
  assert.equal(locked, await gloamLinkAddress(await gloamLinkKeys(s, "elysium testnet")));
  assert.notEqual(locked, await gloamLinkAddress(await gloamLinkKeys(s, "elysium")));
});

test("request link round-trips and checks the payee and amount", () => {
  const to = "0x1111111111111111111111111111111111111111";
  const url = buildRequestLink({ to, token: "USDC", amount: "012.50", note: "Invoice 42", name: "Robin" });
  assert.equal(url, `https://oncloak.xyz/pay#to=${to}&amount=12.5&token=USDC&note=Invoice+42&name=Robin`);
  assert.deepEqual(parseRequestLink(url), { to, token: "USDC", amount: "12.5", note: "Invoice 42", name: "Robin" });
  assert.deepEqual(parseRequestLink(`https://oncloak.xyz/pay?to=${to}`), { to, token: "HYPE", amount: undefined, note: undefined, name: undefined });
  const c = buildRequestLink({ to, token: "CLOAK", amount: "1000000.123456789012345678" });
  assert.deepEqual(parseRequestLink(c), { to, token: "CLOAK", amount: "1000000.123456789012345678", note: undefined, name: undefined });
  assert.throws(() => parseRequestLink(`https://oncloak.xyz/pay#to=${to}&amount=5&token=DOGE`), /asks for DOGE/);
  assert.throws(() => buildRequestLink({ to: "bob", token: "HYPE" }), /cloak: address or a 0x/);
  assert.throws(() => normalizeLinkAmount("1.1234567", 6), /6 decimal/);
  assert.equal(normalizeLinkAmount("", 18), "");
  assert.equal(checkPayee(to), "wallet");
  assert.throws(() => checkPayee("cloak:1234abcd"), /Cloak v1 address/);
});

test("links made before the compact format still open", () => {
  const secret = newLinkSecret();
  const b64 = Buffer.from(secret).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const l = parseClaimLink(`https://oncloak.xyz/claim#k=${b64}&b=7&t=HYPE&a=0.01&m=gm&p=1&q=my+name`);
  assert.deepEqual([...l.secret], [...secret]);
  assert.equal(l.amount, "0.01");
  assert.equal(l.hint, "my name");
  assert.equal(l.check, undefined);
});

test("a passcode check catches a wrong code before any network call, and forgives what phones do to a code", async () => {
  const secret = newLinkSecret();
  const keys = await gloamLinkKeys(secret, "it’s sage");
  const l = parseClaimLink(buildClaimLink({ secret, block: 1n, locked: true, hint: "my name", check: await gloamLinkCheck(keys) }));
  assert.match(l.check, /^[0-9a-f]{8}$/);
  const addr = await gloamLinkAddress(keys);
  assert.equal(await gloamLinkAddress(await openGloamLinkKeys(l, "  IT’S   Sage ")), addr);
  await assert.rejects(openGloamLinkKeys(l, "sage"), WrongPasscodeError);
  await assert.rejects(openGloamLinkKeys(l, "sage"), /not the answer/);
  // typed with a straight quote, or a full stop from autocorrect, by a sender whose phone made it curly
  const k2 = await gloamLinkKeys(secret, "it's sage");
  const l2 = parseClaimLink(buildClaimLink({ secret, block: 1n, locked: true, check: await gloamLinkCheck(k2) }));
  assert.equal(await gloamLinkAddress(await openGloamLinkKeys(l2, "it’s sage.")), await gloamLinkAddress(k2));
  // an unlocked link needs no code
  assert.equal(await gloamLinkAddress(await openGloamLinkKeys(parseClaimLink(buildClaimLink({ secret, block: 1n })))), await gloamLinkAddress(await gloamLinkKeys(secret)));
});

test("KNTQ is a link token, and the earlier tokens keep their place", async () => {
  const { LINK_TOKENS, LINK_TOKEN_DECIMALS } = await import("../dist/index.js");
  assert.deepEqual([...LINK_TOKENS], ["HYPE", "USDC", "CLOAK", "KNTQ"]);
  assert.equal(LINK_TOKEN_DECIMALS.KNTQ, 18);
});

test("typed amounts: a decimal comma is read, never deleted (review S-15)", () => {
  assert.equal(typedDecimal("0,5"), "0.5");
  assert.equal(typedDecimal(" 2,25 "), "2.25");
  assert.equal(typedDecimal("0,125"), "0.125");
  assert.equal(typedDecimal(",5"), ".5");
  assert.equal(typedDecimal("1.5"), "1.5");
  assert.throws(() => typedDecimal("1,000"), /Did you mean 1.000 or 1000/);
  assert.throws(() => typedDecimal("12,500"), /Did you mean/);
  assert.throws(() => typedDecimal("1,000.5"), /Use a dot/);
  assert.throws(() => typedDecimal("1,000,000"), /Use a dot/);
  assert.equal(normalizeLinkAmount("0,5", 18), "0.5");
  assert.equal(normalizeLinkAmount("2,25", 6), "2.25");
});

test("a damaged request link amount is said so, not shown as any amount (review U-6)", () => {
  const to = "0x1111111111111111111111111111111111111111";
  assert.throws(() => parseRequestLink(`https://oncloak.xyz/pay#to=${to}&amount=1,5`), /amount is damaged/);
  assert.throws(() => parseRequestLink(`https://oncloak.xyz/pay#to=${to}&amount=abc`), /amount is damaged/);
  assert.throws(() => parseRequestLink(`https://oncloak.xyz/pay#to=${to}&amount=9999999999999999`), /amount is damaged/);
  assert.equal(parseRequestLink(`https://oncloak.xyz/pay#to=${to}&amount=`).amount, undefined);
});
