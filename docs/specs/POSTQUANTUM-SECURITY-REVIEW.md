# Security review: post-quantum addresses and what changed with them

Date: Dec 7, 2026. Branch: `postquantum`, then `continuous-innovation` (testnet only; nothing here is on mainnet).

## Scope

Every source change from `3922081` (testnet before the post-quantum work) to now. That's SDK 0.12, the post-quantum
receive key, memo splitting, the memo scan, retired addresses, the dense QR, and the Volume page fix, in:

- `packages/sdk/src/core/gloam.ts`, `gloamPrivate.ts`, `gloamBids.ts`, `gloamGovern.ts`, `gloamSwap.ts`, `types.ts`;
- `packages/sdk/src/private/links.ts`;
- `packages/mcp/src/server.ts`;
- `services/keeper/gloam.mjs` (the relay);
- `apps/web/src`: `Portfolio`, `Pay`, `Claim`, `Links`, `Volume`, `qr`, `recipient`, `state`.

The review looked for anything that loses or misdirects money, drops a note's ticket, weakens sealing, or lets someone
outside the account make it do work it shouldn't.

## Findings

| # | Finding | Severity | Status |
|---|---|---|---|
| PQ-01 | Memos split over several posts lost everything after the first | High (on testnet only) | Fixed |
| PQ-02 | Bid and governance memos were dropped on any failure | Medium, from before | Fixed |
| PQ-03 | The pay and claim pages kept the previous link after a new one was pasted | Medium, from before, **on mainnet too** | Fixed on testnet |
| PQ-04 | A swap's memo was dropped if neither post went out | Low, from before | Fixed |
| PQ-05 | The relay now posts up to 8 memos per payment | Low | Accepted |
| PQ-06 | Junk post-quantum tickets cost the scanner a decapsulation each | Low | Accepted |
| PQ-07 | The post-quantum key is only as strong as the wallet that signs | Info | Documented |
| PQ-08 | Dense QR codes use low error correction | Info | Accepted |

### PQ-01: memos split over several posts lost everything after the first (High, fixed)

- **What:** with post-quantum tickets (about 2.3 KB each), a payment with 4 or more notes doesn't fit the board's
  8,192 bytes, so `post()` splits it over several memos for the same commitment. That happens with a bid refund or a
  governance release split at a vault's per-deposit cap. But the relay took **one memo per commitment** and answered
  409 "already relayed" to the second. `postSafe` treated "already relayed" as "it went out before" and returned. So
  every memo after the first was silently dropped.
- **Effect:** the notes in the dropped memos weren't lost on chain. But nobody could find them by scanning: the payee,
  or this account's other devices for its own change. A payee would never see the payment.
- **Fix:**
  - The relay keys memos by commitment and the memo's hash. It posts up to 8 distinct memos per payment, and refuses
    only an exact repeat or a ninth.
  - `post()` skips a group that's an exact repeat and carries on.
  - On any other failure, `post()` throws with the tickets still to go. `postSafe` and the retry on later syncs keep
    only those.
- **Tests:**
  - `postquantum.test.mjs`: a second memo fails once, only the rest is kept, and the retry posts only that.
  - `part3-relay`: several memos for one payment, a repeat and a ninth refused, and 5 post-quantum tickets landing as
    2 memos through a real relay.

### PQ-02: bid and governance memos were dropped on any failure (Medium, from before, fixed)

- `gloamBids` and `gloamGovern` called `post(...).catch(() => null)`. A failed memo (the relay busy, the budget spent)
  dropped every returned note's ticket. The notes stayed known on the device that made them, but another device
  restoring the account wouldn't find them.
- **Fix:** both use `postSafe`, which keeps the memo and retries it on later syncs.

### PQ-03: pay and claim pages kept the previous link after a new one was pasted (Medium, from before, on mainnet too)

- **What:** a request or claim link carries everything after `#`. Pasting a second link into a tab that already has
  the pay page open changes only the hash, so the page doesn't reload. It went on showing the first link's recipient
  and amount, and **paying would pay the first recipient** while the address bar showed the second.
- **Fix:** both pages reload when the hash changes.
- **Verified:** in a browser, link A then link B in the same tab shows only B's recipient.
- **Mainnet has the same code.** This is an urgent-fix candidate for main, with Bob's approval: two small
  `useEffect`s, nothing else.

### PQ-04: a swap's memo was dropped if neither post went out (Low, from before, fixed)

- A swap posts its memo under whichever of its two notes landed (the out note or the refund). If both posts failed,
  the tickets were dropped. The device that swapped still tracked both notes.
- **Fix:** they're queued for both commitments. Only one ever lands, and the other expires after its 3 days.

### PQ-05: the relay now posts up to 8 memos per payment (Low, accepted)

- Before PQ-01's fix, one real payment got one relayed memo. Now it can get 8, so someone could make the relay spend
  up to 8 memos' gas per payment they make.
- **Why that's acceptable:**
  - every memo still needs a commitment that's in a vault, so the spammer pays a real deposit or transfer per payment;
  - the relay's hourly memo budget and per-sender share cap the total;
  - each memo is priced by its real gas estimate.

### PQ-06: junk post-quantum tickets cost the scanner a decapsulation each (Low, accepted)

- Opening a post-quantum ticket that isn't ours runs ML-KEM-768 decapsulation before failing. That's cheap (on the order of a
  millisecond in JavaScript, not measured here). Someone could post many junk tickets to slow everyone's scan a little.
- **Why that's acceptable:**
  - each memo costs the poster gas (a 4.5 KB memo measured 205k, so a full 8 KB one is roughly 350k);
  - the scan skips anything it can't open (Gloam's poison-memo fix, mirrored here, tested in `part35`);
  - candidates are capped (O-13).

### PQ-07: the post-quantum key is only as strong as the wallet that signs (Info, documented)

- The ML-KEM-768 seed is HKDF-SHA256 over the wallet signature, under its own label. Anyone who can make that
  signature can rebuild the key. It's the same trust as the note seed, and the reason there's nothing to back up.
- The app says "post-quantum sealing", never "quantum-safe".

### PQ-08: dense QR codes use low error correction (Info, accepted)

- Above 600 characters, codes use level L, so a smudged or partly covered code fails sooner. Scanning on real phones
  is still to do.

## Checked and fine

- **Sealing never downgrades.**
  - A broken `gloamr2` is refused by `checkPayee`, by `GloamCore.send` (`assertReceiveTag`) and by Gloam's sealing.
  - Nothing in the SDK calls `classicReceiveTag`.
  - Tested in unit tests and in `part35`, where nothing is posted.
- **Retired addresses** still get paid, with the warning. Accounts keep receiving on them, so nothing sent to an old
  address is lost.
- **The scan** skips unreadable memos and tickets, and never stops on one (`part35`'s poison memos).
- **Own copies** (change, link packs, self tickets) are sealed post-quantum, so spend authority isn't exposed to a
  future quantum attacker.
- **Saved state and v1 locked links** still key on the classic address, so nothing resets and no locked link breaks.
  This is tested against main's SDK byte for byte.
- **Volume:** a saved copy is used only if it has the shape the page draws.
- **The MCP's `private_send`** still refuses anything that isn't a valid `cloak:` address before proving, and returns
  the warning for a retired one.

## Not covered here

- **The contracts:** see `docs/specs/POSTQUANTUM-CONTRACTS.md`.
- **Gloam's SDK itself:** reviewed by Gloam (`d197d7f3`).
- **Logins:** Bob's.
