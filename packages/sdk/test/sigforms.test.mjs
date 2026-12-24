// node --test packages/sdk/test/sigforms.test.mjs
// One wallet, more than one valid signature: the account must be found whatever form the wallet writes, new accounts
// come from one standard form, and a wallet that signs differently each time is refused.
import assert from "node:assert/strict";
import test from "node:test";
import { createPublicClient, http, recoverTypedDataAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import {
  ACCOUNT_TYPED_DATA,
  GloamPrivate,
  UnstableSignatureError,
  canonicalSignature,
  gloamKeysFromSignature,
  sameSigner,
  signatureForms,
  signatureInForm,
} from "../dist/index.js";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const acct = privateKeyToAccount(generatePrivateKey());
const typed = ACCOUNT_TYPED_DATA(99801);
const sig = await acct.signTypedData(typed);

/** The same signature with s flipped to its twin and v adjusted: what a "high s" wallet writes. */
function twin(s) {
  const r = s.slice(0, 66);
  const sv = BigInt(`0x${s.slice(66, 130)}`);
  const v = parseInt(s.slice(130, 132), 16);
  return `${r}${(N - sv).toString(16).padStart(64, "0")}${(v === 27 ? 28 : 27).toString(16)}`;
}

test("every form of the signature is valid for the same wallet", async () => {
  const forms = signatureForms(sig);
  assert.equal(forms.length, 4); // as signed (= low s, 27/28), low s 0/1, high s 27/28, high s 0/1
  for (const f of forms) assert.equal((await recoverTypedDataAddress({ ...typed, signature: f.sig })).toLowerCase(), acct.address.toLowerCase(), f.form);
});

test("the standard form is low s, v 27/28, whatever form went in", () => {
  const high = twin(sig);
  assert.notEqual(high, sig);
  assert.equal(canonicalSignature(high), canonicalSignature(sig));
  assert.equal(canonicalSignature(sig), sig); // viem writes the standard form already
  assert.equal(signatureInForm(high, "as-signed"), high);
  assert.equal(signatureInForm(sig, "high-s/27"), high);
  const v01 = signatureInForm(sig, "low-s/0");
  assert.ok(["00", "01"].includes(v01.slice(130)));
  assert.equal(canonicalSignature(v01), sig);
});

test("two forms of one signature are the same signer; two different signatures are not", async () => {
  assert.ok(sameSigner(sig, twin(sig)));
  assert.ok(sameSigner(sig, signatureInForm(sig, "low-s/0")));
  // a random-signing wallet: same key, a different nonce each time
  const other = await sign({ hash: `0x${"11".repeat(32)}`, privateKey: generatePrivateKey(), to: "hex" });
  assert.ok(!sameSigner(sig, other));
});

test("each form makes a different account, which is the bug", () => {
  assert.notEqual(gloamKeysFromSignature(sig).pqReceiveTag, gloamKeysFromSignature(twin(sig)).pqReceiveTag);
});

// unlock, with a fake wallet and the vault reads replaced (which account "has something" is set per test)
const cfg = { publicClient: createPublicClient({ transport: http("http://127.0.0.1:1") }), chainId: 99801, gloamVault: { pool: "0x0000000000000000000000000000000000000001", poolBlock: 0n }, provers: {} };
function wallet(sigs) {
  let i = 0;
  return { account: acct, signTypedData: async () => sigs[Math.min(i++, sigs.length - 1)], get asked() { return i; } };
}
function withActive(tags, run) {
  const orig = GloamPrivate.prototype.hasActivity;
  GloamPrivate.prototype.hasActivity = async function () {
    return tags.includes(this.cores[0].keys.pqReceiveTag);
  };
  return run().finally(() => (GloamPrivate.prototype.hasActivity = orig));
}
const tagOf = (s) => gloamKeysFromSignature(s).pqReceiveTag;
const store = () => {
  let v = null;
  return { get: () => v, set: (f) => (v = f), get value() { return v; } };
};

test("unlock: an existing account made from the high-s form is found though the wallet now writes low s", () =>
  withActive([tagOf(twin(sig))], async () => {
    const forms = store();
    const p = await GloamPrivate.unlock(wallet([sig, sig]), cfg, { forms });
    assert.equal(p.cores[0].keys.pqReceiveTag, tagOf(twin(sig)));
    assert.equal(forms.value, "high-s/27");
  }));

test("unlock: a brand-new account is made from the standard form, even from a high-s wallet", () =>
  withActive([], async () => {
    const p = await GloamPrivate.unlock(wallet([twin(sig), twin(sig)]), cfg, { forms: store() });
    assert.equal(p.cores[0].keys.pqReceiveTag, tagOf(sig));
  }));

test("unlock: an account made as signed stays where it is", () =>
  withActive([tagOf(sig)], async () => {
    const p = await GloamPrivate.unlock(wallet([sig, sig]), cfg, { forms: store() });
    assert.equal(p.cores[0].keys.pqReceiveTag, tagOf(sig));
  }));

test("unlock: a wallet that signs differently each time is refused, nothing is made", () =>
  withActive([], async () => {
    const other = await sign({ hash: `0x${"22".repeat(32)}`, privateKey: generatePrivateKey(), to: "hex" });
    await assert.rejects(GloamPrivate.unlock(wallet([sig, other]), cfg, { forms: store() }), UnstableSignatureError);
  }));

test("unlock: once the form is known on a device, one prompt and no search", () =>
  withActive([tagOf(twin(sig))], async () => {
    const forms = store();
    forms.set("high-s/27");
    const w = wallet([sig]);
    let searched = false;
    const orig = GloamPrivate.findAccount;
    GloamPrivate.findAccount = async (...a) => ((searched = true), orig(...a));
    try {
      const p = await GloamPrivate.unlock(w, cfg, { forms });
      assert.equal(p.cores[0].keys.pqReceiveTag, tagOf(twin(sig)));
      assert.equal(w.asked, 1);
      assert.equal(searched, false);
    } finally {
      GloamPrivate.findAccount = orig;
    }
  }));

test("unlock: when the search couldn't read the chain, the form isn't remembered, so the next sign-in looks again", async () => {
  const orig = GloamPrivate.prototype.hasActivity;
  const forms = store();
  try {
    GloamPrivate.prototype.hasActivity = async () => {
      throw new Error("RPC down");
    };
    await GloamPrivate.unlock(wallet([sig, sig]), cfg, { forms });
    assert.ok(!forms.value);
  } finally {
    GloamPrivate.prototype.hasActivity = orig;
  }
  await withActive([tagOf(twin(sig))], async () => {
    const p = await GloamPrivate.unlock(wallet([sig, sig]), cfg, { forms });
    assert.equal(p.cores[0].keys.pqReceiveTag, tagOf(twin(sig)));
    assert.equal(forms.value, "high-s/27");
  });
});
