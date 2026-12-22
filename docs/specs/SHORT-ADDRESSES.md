# Short addresses: the only address people see

Status (Dec 22): **built, testnet only.** Bob, Dec 22: names and short addresses don't go to mainnet yet. Decided
Dec 19: short addresses are what people see.

**How it works now**
- **The user signs nothing and needs nothing on Base.** The first time they press "Copy my address" (or make a request
  link that pays them), Cloak's relay writes their public keys on Base and pays for it. That takes a few seconds, once.
- **On the first ask, not on first open** (a change from the plan below). The write is public, and one that always
  came right after a deposit would tie the private address to the wallet that made it.
- **Checked, not trusted.** The app reads Base itself before it shows the short address.
- **When it can't be written** (no ETH on Base in the relay's wallet, the day's budget used, Base down), the app gives
  the full address and says so. Both pay the same account, so nobody is left unable to get paid.
- **Limits:** whole `gloamr2` addresses only, each written once, 10 new ones a caller a day, 0.0003 ETH a day
  (`SHORT_ADDRESS_DAILY_ETH`). One write costs about 0.000003 ETH. The relay's status shows `shortAddresses`.
- **Paying one** works on Send, request links, the SDK's `send` and the agent tools (which take `@name` too).
- **Where:** `services/keeper/shortAddress.mjs`, `ensureShortAddress` in the SDK, `useMyAddress` on the site. Tests:
  `shortAddress.test.mjs`, `gloamnames.test.mjs`, `e2e-gloam/baseline-mcp.mjs`, and a run on a local copy of Base.

**To switch it on for mainnet:** ETH on Base for the mainnet relay's wallet, `SHORT_ADDRESSES=1` on that service,
`NAMES_AND_SHORT` in `apps/web/src/config.ts`, and `namesAndShort` in `packages/mcp/src/server.ts`.

The rest is the plan as written on Dec 19.

## 1. What a short address is

A Cloak private address today is a post-quantum Gloam address: `gloamr2.` and about 1,674 characters. Nobody can read
it, check it by eye, or fit it in a tweet.

Gloam SDK 0.16 adds a short form: `gloamr3.` and 28 characters, 36 in all (for example
`gloamr3.AZhKiG93vdHDrgWELKSCUfYrg1Gy`, Duke's). It is worked out from the long address alone, with no read and nothing
stored (`shortReceiveTag`).

It only **pays** once the long address's keys are written on chain, once:

- **Where:** Base mainnet, Gloam's `GloamProofStage` at `0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2` (store 1, the
  only store in SDK 0.16).
- **How:** one transaction, `shortReceiveTagStageCall(tag)`. It writes the 1,249 bytes of keys as a small contract at
  an address fixed by the keys themselves (CREATE2). Anyone may send it, from any wallet. It holds no funds, and
  writing the same keys twice does nothing.
- **Paying one:** the payer's app reads that contract's code from Base, checks it makes a whole `gloamr2` address
  (`receiveTagFromPartCode`), and seals the payment to the long address (`resolveReceiveTag`). Nothing is proved or
  sent until that check passes.

## 2. What it costs

Measured Dec 19 on Base, read only (`estimateGas` for a fresh address): **about 335,000 gas at 0.006 gwei, about
0.000002 ETH**, plus Base's small L1 data fee for the 1.25 KB of keys. Roughly **a cent or two per account, once**.
A few dollars of ETH on Base covers hundreds of accounts.

## 3. The plan

1. **Write on first open.** When a private account opens for the first time (wallet, Google or passkey), the app asks
   Cloak's keeper to write its short address on Base. The keeper's Base wallet pays. The user needs no Base wallet and
   signs nothing more. The write can't move anyone's money: it only publishes keys that are meant to be public.
   - The keeper checks first (`shortReceiveTagWritten`) and skips addresses already written (Gloam users, a second
     device).
   - It has a small daily budget, and writes only well-formed `gloamr2` keys.
2. **Short everywhere, long nowhere (Bob, Dec 19).** Portfolio, Receive, the copy buttons, QR codes, payment requests,
   links and the MCP tools show only the short address. The long address leaves the UI completely, with no "show
   full address" link. An account whose short address isn't written yet shows "Setting up your address" until the
   write lands (seconds), never the long one.
3. **Paying.** Send already takes short addresses (built Dec 19, `resolvePayee`), and keeps accepting long ones pasted
   from elsewhere, since Gloam users still share them. Only what Cloak *shows* changes.
4. **QR codes** get small: 36 characters instead of a dense code for 1,674.

## 4. Trade-offs

- **Base must be reachable to pay a short address.** Paying needs one read from Base. If Base's public RPCs are down,
  short addresses can't be paid until they're back. Cloak keeps a list of Base RPCs to try in turn. With the long
  address gone from the UI there is no fallback on screen, so the error says to try again in a moment.
- **Only Gloam-compatible apps understand it.** Cloak and Gloam today. That's no real loss: only those apps can pay a
  private Gloam address anyway.
- **Privacy.** Nothing new is revealed: the address is meant to be public. The write does show on Base roughly when an
  account was first opened, and that Cloak's keeper wrote it. A random delay of a few minutes before the write blurs
  the timing.
- **A dependency on Gloam's store.** Written keys never change and can't be removed, so a short address keeps working
  as long as Base does. If Gloam adds another store (another chain), the SDK reads it from the address's first byte.

## 5. Short addresses and names

A short address is free and works for everyone at once. A Gloam name (`@bob`) is readable and can be said out loud,
but costs $GLOAM every year on Robinhood Chain (NAMES.md). Plan: the short address is the default for every account,
and a name, if someone owns one, is shown next to it. Send takes all three: short, long and `@name`.

## 6. What gets built (after the audit)

| Part | Work |
|---|---|
| Keeper | A Base wallet and client; `POST /short-address` (the long address in, checked, written once, with a budget and a random delay) |
| SDK | `ensureShortAddress(tag)`: written already, or ask the keeper; `privateAddress()` returns the short form once written |
| Site | Short address everywhere an address is shown; "Setting up your address" until written; small QR codes; long address removed from every screen |
| Tests | Unit (only `gloamr2` keys accepted, already-written skipped), a Base fork test of the write, and a payment to a short address on the local testnet copy |

## 7. Open questions

1. Who funds the Base wallet: Cloak's keeper (proposed), or Gloam's relay if it offers writes for partners.
2. Testnet accounts: written on Base mainnet too (the same store serves every network), at the same cost. Fine, or
   only mainnet accounts?
