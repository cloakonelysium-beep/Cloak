# Payment links v2: claimed or not, in a second

Status (Dec 13): **live on mainnet and testnet**. The original status: **built and tested on branch `payment-links`, security pass done (section 7)** (Bob, Dec 6, 2026). This follows D-21: build on the branch, test
on the branch, security-test on the branch, then testnet, then mainnet only with Bob's approval.

## 1. The problem

Opening a payment link takes about **30 seconds** before the page can say anything. That holds even for a link claimed
long ago. Measured on mainnet, Dec 5, for a fresh link:

| Step | Time |
|---|---|
| Loading markets | 2.5 s |
| Reading Gloam's vault history | 10.5 s |
| Reading launch vault history | 8 s |
| Reading ecosystem vault history | 8 s |
| For a claimed link, the "who claimed it" lookup | about 3 s more |

It's the visitor's own browser doing this, not the keeper.

**Why it's slow.**
- **A link today is the key to a small throwaway account** (`k=` in the link, `core/gloamLinks.ts`). The sender pays
  that account through sealed memos. So the link doesn't say which note holds the money.
- **So opening it means searching.** The page reads every vault's whole history and every memo on the memo board,
  trying to unlock each one, to find this link's notes. Then it checks whether they were spent.
- **Every visitor starts from zero,** and nothing is shared between them.
- **It reads three vaults** when a link's money can only be in Gloam's.
- **A claimed link reads everything twice:** the "who claimed it" lookup calls `history()` again.
- **Claiming runs another full sync** before it spends: `sweep()` calls `sync()` on every vault.

## 2. How Gloam does it (read from `vendor/gloam`, Dec 6)

A Gloam claim link **is the note**: about 30 letters and digits (`gloam.trade/c#…`, `packages/sdk/src/shortLink.ts`).
It carries:
- a 16-byte seed, from which the note's secret is made;
- the amount;
- the vault and token, as a small id from a fixed table;
- a checksum, so a link cut short is refused instead of misread.

**Opening it** (`app/src/components/app/MoveView.tsx`):
1. Work out the commitment `Poseidon(secret, amount, asset)` and the nullifier `Poseidon(secret, commitment)` on the
   device. No network is needed.
2. **One call, `isSpent(nullifier)`.** If it's true: "This payment has already been claimed". Nothing else is read.
3. Only for an unspent note: read the vault's tree (needed for the claim proof), and `commitmentSeen` to tell "not paid
   yet" from "ready".
4. Memos are never scanned. The link says which note to look at.

Cloak's SDK already does single-note links Gloam's way: `GloamCore.createClaimLink`, `claimLink` and `links`, with a
copy of each note sealed to the sender's own account, so any of their devices can take a link back. The site doesn't
use it yet.

## 3. The design: a v2 link names its notes

**3.1 What a v2 link carries** (`oncloak.xyz/claim#v<base62>`, letters and digits only, as today):
- **A version byte.**
- **The seed:** 16 random bytes. 128 bits is the whole security of a link, the same bar as Gloam's.
- **The token:** HYPE, USDC or $CLOAK. The vault is always Gloam's, read from the deployment record.
- **The shares and amounts:** `n` equal shares of `x` (a red envelope), or one note of `x`.
- **The funding block:** where the reading of the tree may start for a claim proof, and a display hint.
- **Optional:** the message, the sender's name, a lock flag, a riddle (`hint`), and the 4-byte passcode check, as
  today.
- **A checksum:** the first 2 bytes of `keccak256` of everything before it.

**3.2 The notes.**
- Share `i`'s secret is worked out from the seed: `secret_i = field(keccak256("cloak-link-v2" || seed || i))`.
- A locked link first turns the seed into `scrypt(passcode, seed)` (N = 2^15, as today). Only the right passcode
  makes the right secrets, and the check catches a wrong one on the device.
- Commitment and nullifier are Gloam's own: `Poseidon(secret, amount, asset)` and `Poseidon(secret, commitment)`.
  The notes are ordinary Gloam bearer notes, so nothing changes in Gloam's vault, circuits or keys.

**3.3 Making a link.** The sender pays each share with `transferOne(note, amount, { secret: secret_i })`. That's the
path `createClaimLink` already uses:
- It's one private send per share, as today.
- A copy of each note is sealed to the sender's own account, so the sender's other devices can take it back.

**3.4 Opening a link.**
1. Parse the link, unlock it if it's locked, and work out every share's commitment and nullifier on the device.
2. **One multicall:** `isSpent(nullifier_i)` and `commitmentSeen(commitment_i)` for every share.
3. Answer right away:
   - **All spent:** "already claimed".
   - **Some spent:** "k of n left".
   - **None seen:** "not paid yet". The page looks again every few seconds, as today.
   - **Otherwise:** "ready", with the amount.
4. **Who claimed:** the vault's `Transferred` and `Unshielded` events, filtered by the known nullifiers. These are
   indexed lookups, not a scan.

**3.5 Claiming a share.**
1. Pick an unspent share (the smallest first, as today).
2. Read the Gloam vault's tree for its Merkle path. That's the only read that grows with the vault's history. It
   starts at the vault's first block, because the path needs every leaf, and it runs only on a claim, never just to
   look.
3. Spend it through the relay, as today: into the claimer's private balance (a transfer to their receive tag) or to a
   wallet (an unshield). The fee comes from the share. **No memo scan, and no sync of the other vaults.**
4. **If someone takes the same share a moment earlier,** try the next one (as today).

**3.6 Taking a link back.** "Your links" works out each link's nullifiers from its saved seed (the record is kept
encrypted, as today), and shows its state from the same multicall. Taking it back spends what's left into the sender's
balance.

**3.7 Old links keep working.** A link without the `v` prefix is a v1 link and opens the v1 way, with two fixes for
everyone:
- **Search only Gloam's vault.** Every v1 link token lives there. This cuts about 16 seconds of the 30.
- **"Who claimed" reuses the first read** instead of syncing again.

## 4. What changes, where

| Part | Change |
|---|---|
| `packages/sdk/src/private/links.ts` | v2 encode and parse (`buildClaimLinkV2`, `parseClaimLink` reads both) |
| `packages/sdk/src/core/gloamLinks.ts` | v2 secrets (with and without a passcode), the state multicall, claim and take back without a sync |
| `apps/web/src/links.ts` | v1: Gloam's vault only, one read; v2: state and claim |
| `apps/web/src/pages/Links.tsx` | new links are v2 |
| `apps/web/src/pages/Claim.tsx` | v2 opens and claims; v1 as before, faster |
| tests | SDK unit tests (format, secrets, checksum, passcode); an e2e on a testnet fork, making, opening, claiming, taking back, and a split link raced by two claimers |

Nothing changes on chain: no contract, no circuit and no key.

## 5. Security

- **Who can claim:** whoever has the link, as today. The seed is 128 bits. A locked link also needs the passcode,
  with scrypt on every guess and the check stopping a wrong code on the device.
- **What the link reveals to whoever holds it:** its notes' commitments, and so which deposits they are. Anyone with
  the link could already find those by searching, so nothing new is exposed. The URL fragment never reaches a server.
- **The sender** knows the secrets, so they can take a link back until it's claimed (as today). A claimer racing the
  sender just finds the share spent.
- **A changed or cut link** is refused by its checksum.
- **The `isSpent` and `commitmentSeen` reads are public view calls.** They tell an RPC provider no more than today's
  `getLogs` reads did. The provider could already see which vault was read, and now it sees which nullifiers were
  asked about. That's a small trade, and the same one Gloam makes. Wallets claiming through the relay are unchanged.

## 6. Order of work

1. v1 quick wins (Gloam's vault only, one read for "who claimed"). Small, and it helps every link now.
2. SDK v2: the format, secrets and state, with unit tests.
3. SDK v2: funding, claim and take back without a sync.
4. Site: Links (create) and Claim (open, claim) on v2. "Your links" status.
5. An e2e on a testnet fork, then a security pass on the branch, then testnet (D-21).

Later, if Gloam agrees: single-note Cloak links in Gloam's own short format (their table already has Elysium ids), so
a Cloak link opens on gloam.trade and the other way round.

## 7. Built, tested, and the security pass on the branch (Dec 6)

**Built:**
- **SDK:**
  - the v2 format (`buildClaimLinkV2`; `parseClaimLink` reads both versions);
  - `linkV2Base`, `linkV2Check`, `linkV2Notes`, `openLinkV2`, `linkV2State` and `linkV2Keys`;
  - `GloamCore.payToSecret` and `spendBearer`.
- **Site:** new links are v2. The claim page and "Your links" read a v2 link in one round and claim or take back with
  no sync.
- **v1 links:** they read Gloam's vault only, once.

**Tests:**
- `packages/sdk/test/links-v2.test.mjs`: 8 tests. They cover the format round trip and length, the checksum, v1 still
  parsing, the share secrets, Gloam's own commitment and nullifier, passcode spellings, and the state read.
- **SDK suite:** 76 pass.
- **`e2e-gloam/part33-links-v2.mjs`** (anvil, Gloam's final keys, through the relay):
  - a locked 3-share link opens in **166 ms**, scrypt included;
  - one share goes to a gas-less wallet and one into a private balance, about 1 s each;
  - claiming the same share twice is refused;
  - the sender takes the last one back, and the link then reads spent;
  - an unpaid link reads "not paid yet";
  - a share paid twice is refused by the vault.
- **In a browser:** a locked v2 envelope shows its sender, share, message and riddle, and refuses a wrong answer on the
  device.
- **Regression:** the site builds, the MCP server passes 7 and the keeper passes 3.

**The security pass:**

| # | Question | Finding |
|---|---|---|
| L-1 | Can someone claim without the link? | No. Each share's secret comes from a 128-bit seed (and the passcode, if locked). Commitments and nullifiers on chain reveal nothing about it (Poseidon). |
| L-2 | Can a claim be redirected or copied from the mempool? | No. The unshield proof binds the recipient (`_requireUnshieldProof(…, to, amount)`) and the transfer proof binds its new commitments, so a copied proof pays the same place. Only the first spend of a nullifier lands. |
| L-3 | Can a share be paid out twice? | No. The vault refuses a spent nullifier. A second claim, or a claim racing the sender's take-back, gets "already spent" (tested). |
| L-4 | Can a share be funded twice by mistake? | No. The vault refuses a commitment it has seen (`DuplicateCommitment`, tested), so a retried funding fails instead of paying twice. |
| L-5 | A changed or cut link? | Refused by its 2-byte checksum, plus strict bounds: 1 to 20 shares, a positive amount, sane varints, text lengths inside the record, nothing left over. A forged link with other amounts names notes that don't exist, so it reads "not paid yet". |
| L-6 | Guessing a locked link's passcode | As in v1: a 32-bit check lets a guesser test offline, but each guess costs a full scrypt (N = 2^15). A strong passcode is the protection, as the Links page already says. |
| L-7 | What a link reveals to whoever holds it | Its notes' commitments, so which deposits they are. A v1 link's holder could already find them by searching. The funding transfer shows nothing about the sender, as before. |
| L-8 | What the RPC sees | `isSpent` and `commitmentSeen` calls for these notes, instead of v1's full log reads. The provider learns which notes a visitor asked about: a small trade, and the one Gloam makes. Using the relay for claims is unchanged. |
| L-9 | The throwaway spender's keys | They come from the link's base, so anyone with the link has them. It only ever holds empty change notes: a share is spent in full. Nothing of value sits under those keys. |
| L-10 | A funding that stops halfway | As in v1: the record is saved before any money moves. "Your links" shows what landed ("k of n"), the claim page counts only shares that landed, and take back returns them. |

**Display note, not security:** when the sender covers the claim fee, each share's note holds the share plus the fee.
So a v2 link shows that slightly larger amount, with the relayer fee below it, instead of v1's "covered by the sender".
The claimer ends up with the same. A later polish could carry a "fee covered" flag in the link.

**Next (D-21):** merge into the CI branch when Bob says so. Testnet takes it from there (the site and keeper deploy
from the CI branch once Bob's Vercel and Render steps are done), then the testnet security pass, then mainnet with
Bob's approval. Later, if Gloam agrees: single-note links in Gloam's own short format.
