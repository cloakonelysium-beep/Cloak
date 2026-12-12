# Research 20: HyperFlow HI, and buying AI privately (with a build spec)

Status: **research plus a build spec. Nothing built here.** Written Dec 12, 2026. The build belongs to **Privacy on Elysium** (the user's call).

Sources:
- HyperFlow HI's site bundle (`hi.hyperflow.fun`);
- their docs (`docs.hi.hyperflow.fun`, including the privacy policy and terms);
- their public API (`api-hi.hyperflow.fun/public/*`);
- Elysium mainnet (chain 99901), read directly at block ~22.97M.

Anything marked **unverified** still needs checking.

## 1. What HyperFlow HI is

An AI model reseller on Elysium.
- **One API, many labs.** One OpenAI-compatible API key reaches models from OpenAI, Anthropic, Google, xAI, DeepSeek, Moonshot and others. The base URL is `https://api-hi.hyperflow.fun/v1`.
- **Credits.** You top up a credit balance with **USDC on Elysium** (1 credit = $1). Each request is charged at the model's "best offer".
- **Marketplace.** It's billed as "the open market for intelligence". Today HyperFlow is the only seller; third-party selling is "coming soon".
- **Discounts.** Only 1 of 21 models is discounted today (`openai/gpt-6-astra`, 20%). Everything else is at retail.
- **Sign-in.** By email or by wallet, both through Privy. Email sign-in makes an embedded wallet for you.
- **Withdrawals.** Credits **can't be withdrawn yet** (docs and terms).
- **Holds.** Every request holds its maximum cost from your balance first, then charges what it actually used.
- **Their privacy policy says:**
  - They don't store prompt or answer content.
  - They keep request metadata (time, model, key, tokens, cost, status) for 90 days.
  - Requests go to the model's provider under that provider's terms.
  - Sign-in data sits with Privy.
  - Top-ups are public on chain.
- **The rest of HyperFlow:** a trading terminal, an aggregator, perps, and coming HIP-3/HIP-4 and agents. **$HI** (`0xc75f…8d69`) is the token for all of it.

## 2. Traction (their public stats, Dec 12)

| | Value |
|---|---|
| Wallets, ever | 28 |
| USDC topped up, ever (on chain) | **$74.49** in 7 top-ups from 5 payers. The payment contract holds exactly $74.49 |
| Credits spent, ever | $38.49 |
| Calls / tokens, ever | 9,560 / 133.2M |
| Last 24 h | 46 calls, 2.68M tokens, **44.7% success rate**, 17.9 s average response |
| Model mix, 24 h | Claude Sonnet 5.5 ≈ 98% |
| $HI staking | **Paused, 0 staked** |

**In short:** it's live and works, but it's tiny and still unreliable. Tokens far exceed the dollars topped up, so promo credits are likely (**unverified**).

## 3. The contracts (Elysium mainnet, read on chain)

From `GET /public/config` and the site bundle:

| Contract | Address | Notes |
|---|---|---|
| Payment | `0x9398D5B93Bb6B87D7acED339343978e7bf5bAbff` | UUPS proxy; implementation `0x002292f5…bd5c`. USDC is the only accepted token |
| Credit rate | `0xa38f8618f605adDA9728BEAf6a9E3Bd634F6D0a7` | `rateOf(USDC)` = 1e6, so 1 USDC = 1 credit |
| $HI | `0xC75f783646739542C1E3680FD64424A0c4088D69` | |
| Staking | `0x39a3E4ca2A208791c2510D130141Af0eF9fB93C6` | Stake $HI, earn USDC; 14-day epochs. **Paused** |
| Fee distributor | `0x72412c40DF6700248b3373B9A3e015F8FE86Cc3B` | |
| Staking reserve | `0xe43020F393Ba699E9F3ff7a02F8ae44DC4d3b0E0` | |
| USDC | `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65` | **The same USDC Cloak uses.** Has permit |

**How a top-up works:**
- The call is `buy(token, amount, bytes32 accountId)`; `buyWithPermit` adds a permit.
- It emits `Bought(accountId, payer, token, amount, credit)`. **The account and the payer are separate fields.**
- `accountId` is the account's UUID with the dashes removed, as 32 ASCII bytes. For example, `ce9da516528c497b8d30d53a63c4f97a` (one account topped up 4 times from one payer).

**Withdrawals are already in the contract:**
- `claimWithdrawal(bytes32, address, address, uint256, uint256, bytes[])`, signed by validators against an EIP-712 domain ("HyperFlow", version 1).
- One validator is set (`0x66bd…bcf0`), with a threshold of 1.
- `/public/config` already names a `withdrawToken` (USDC).
- The exact field order of the signed withdrawal is **unverified**: the typehash `0xf4930026…` didn't match my guess.

**Admin:**
- One address, `0xd158de1be62e4c8ef793f0d1f74223fedcb3c5b6`, is owner, admin and pauser of the payment contract, and owner of every other contract above.
- It is **a plain wallet (no code), not a multisig**, and there's no timelock.
- So it can upgrade the payment contract at will.
- `sweep` is off today, but an upgrade can change that.

## 4. What "buying AI privately" can and can't mean

There are three places a user can be linked to their AI use:

| Link | Who sees it | Can Cloak hide it? |
|---|---|---|
| **The money:** which wallet paid for which account | Everyone (on chain) | **Yes.** Pay from the private balance through a one-time payer |
| **The login:** which person owns the account | HyperFlow and Privy | **Mostly.** Sign in with a fresh wallet derived on the device, never an email |
| **The content and the connection:** prompts, answers, IP address | HyperFlow, the model provider, and anyone on the network path | **No.** It's policy, not cryptography. Tell users plainly; suggest a VPN or Tor for the API calls |

The honest one-liner is **"pay for AI without your wallet or your name on it."** Not "private AI".

## 5. Build spec, for Privacy on Elysium

### 5.1 Goal

From a Cloak private balance, a user gets a HyperFlow HI account they can use, with:
- no public link between their wallet and the account;
- no email.

### 5.2 The AI identity (the same for both phases)

- **The key.** Derive it on the device from the private account seed:

  `aiKey_i = HKDF(seed, "cloak-ai-identity-v1" || provider || i)`

  `provider` = `"hyperflow"`. `i` is an index, so the user can retire one identity and start a clean one.
- **Signing in.** The user signs in to HyperFlow with **that key's wallet** (Privy wallet login), never with email or their main wallet.
  - The app shows the identity's address and a "new identity" button.
  - How Privy's wallet login is driven from an injected key (an EIP-1193 shim) is for the builder to check. **Unverified.**
- **Recovery.** The same seed and index give the same identity on any device. There's nothing to back up beyond the private account.
- **Storage.** The API key HyperFlow issues is shown once. Store it encrypted under the private account (AES-GCM, as the device cache does) and never send it to Cloak's servers.

### 5.3 Phase 0: no new contracts (build first)

The identity pays for itself:
1. A private withdrawal from Gloam's vault sends **USDC** to the identity's address.
   - Use standard-size pieces (e.g. 5 / 10 / 25 / 50) to avoid an amount fingerprint.
   - Add a small **HYPE** withdrawal for gas.
   - Use the existing withdraw-in-pieces flow and keeper.
2. After a random delay (minutes to hours, the user's choice), the app has the identity call `buyWithPermit(USDC, amount, accountId, …)`.
   - Get `accountId` from HyperFlow's own app or API while signed in as the identity.
3. Show the balance through HyperFlow's API with the stored key.

**Why first:**
- The payer **is** the logged-in wallet, so it doesn't depend on HyperFlow crediting third-party payers.
- It touches no vault-bound contract, so it adds nothing to the BN254 hold (note 18).
- It uses only Gloam withdrawals that exist today.
- When mainnet happens is still Bob's call.

**What stays visible:**
- The identity's address shows it received from the vault, then paid HyperFlow. That says "some Cloak user bought AI", not who.
- The timing between withdrawal and top-up is a weak link; the delay helps.

### 5.4 Phase 1: a one-time payer contract (only after checks A and B in 5.6)

This removes the HYPE gas step and the identity's on-chain footprint. The identity never holds funds.

**The contract (working name `CloakAIPay`)** follows the CloakBids escrow pattern:
- **The payer address.** One-time CREATE2 payer accounts, each derived from a key that fixes:
  - the note (nullifier, amount);
  - the HyperFlow payment contract;
  - `accountId`;
  - a fallback Cloak receive address;
  - a timeout.
- **Binding.** The vault's unshield proof names that address as `to`. A copier who changes the account ID gets a different address, and the proof fails.
- **`pay(key)`:** anyone (the relay) can call it. It runs `approve` then `HyperFlow.buy(USDC, amount, accountId)`, then resets the approval to 0. No owner signature is needed, because everything is fixed in the key.
- **If `buy` reverts** (paused, token dropped, contract upgraded): the money stays in the payer account.
  - `finish(key, deposits, sig)` puts it back as notes, with the same signature rules as CloakBids.
  - After the timeout, anyone can push it to the fallback.
- **The target.** The HyperFlow payment address is fixed in the key, not read from storage.
  - Changing it means a new key, so a HyperFlow upgrade can't redirect an old payer.
  - Their upgrade risk still applies after `buy`; see 5.7.
- **No owner, no admin, nothing upgradable.**

**Why not reuse seats:** `CloakBids` seats take only HYPE (`s.asset != address(0)` reverts). HyperFlow takes only USDC. A USDC payer is a small new contract; that's cleaner than HYPE→USDC swaps through `ownerCall`.

**Vault binding:**
- It binds to a vault, so it's on the **redeploy list** at the move to hash-based vaults (note 18, section 2).
- Write it against `IGloamVault` only, and deploy it with the new vaults rather than twice.

### 5.5 Later, once HyperFlow turns on withdrawals

- Unused credit could come back to a **Cloak receive address**, and so into the private balance.
- Add it only once the signed withdrawal format is known and the `to` field is free.

### 5.6 Checks before Phase 1 (cheap, do first)

- **A. Does HyperFlow credit `accountId` whoever pays?**
  - Ask HyperFlow, or do a $1 `buy` from a second address into a test account.
  - That test is a real payment, so the user or Bob does it, not an agent.
- **B. Is `accountId` stable for an account, and readable by its owner?** (It looks like the workspace UUID.)
- **C. Minimum top-up.** Size the standard pieces from it.
- **D. Testnet:** HyperFlow exists only on mainnet (every config, dev included, points at 99901).
  - For D-21 testing, deploy a **mock payment contract** with the same `buy` and `Bought` on Elysium testnet.
  - Test the real one on a mainnet fork.

### 5.7 Product rules

- **Credits can't be withdrawn, and the contract is upgradable by one plain wallet.** So:
  - Cap a single top-up in the UI (suggest $50).
  - Show "credits stay with HyperFlow and can't be withdrawn yet" before the user confirms.
- **The disclosure, word for word near the button:** "Cloak hides who paid. HyperFlow and the AI model still see your prompts."
- **One identity per purpose.** All top-ups to one account are linked on chain by `accountId`. Offer "new identity" freely.
- **No partnership claims** until HyperFlow agrees. Using their public contract and API needs no permission. Saying "integrated with" does.

### 5.8 Out of scope

- Proxying prompts through Cloak. It makes Cloak see the content, and is worse, not better.
- Selling capacity on HyperFlow.
- $HI staking.

## 6. Questions for HyperFlow (a short DM)

1. Is a top-up credited to `accountId` whatever address pays?
2. Is `accountId` the workspace ID, and can a user read it from the API?
3. What's the minimum top-up?
4. When do withdrawals open, and can the user choose the `to` address?
5. Any plan to move the owner key to a multisig or timelock?
6. Do you log IP addresses on API calls?
7. Open to a referral or partner arrangement?

## 7. Verdict

- **The idea is good, the partner is small.** The private-payment part is real and cheap to build. Phase 0 needs no new contracts.
- **The risks are on HyperFlow's side:**
  - one admin wallet that can upgrade everything;
  - non-withdrawable credits;
  - about 45% success rate yesterday;
  - $74 of lifetime top-ups.
- **Order:**
  1. DM HyperFlow (section 6).
  2. Phase 0 in Privacy on Elysium, behind the $50 cap and the disclosure.
  3. Phase 1 only after checks A and B, and with the hash-based vaults.
