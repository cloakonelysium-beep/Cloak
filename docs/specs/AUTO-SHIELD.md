# Auto-shield: money sent to a receive address goes private on its own

Status (Dec 18): **design only.** Bob, Dec 18: build after the audit. Option 1 (shield what's waiting whenever the app
opens) comes first and needs no design. This note is option 2: shielding while the user is offline.

**Option 1 built (Dec 19, `fast-shield-names`).** On every sign-in the app finds the account's receive addresses from
its keys (`findReceived` in the SDK, BROWSER-RECOVERY.md option B, a gap of 50), adds any this device didn't know to its
list, and moves whatever is waiting into the private balance. While the app is open it checks the known addresses once
a minute (skipped while the tab is hidden). One collection runs at a time across sign-in, the minute check and the
Receive page. Tested on a local copy of testnet with real proofs and the relay (`e2e-gloam/fork-autoshield.mjs`, 7 of
7): a payment to address #4 made on one device is found and moved in by another that knew no addresses. The scan takes
about 2.8 s for 50 addresses on live testnet, read only, in the background. Its limit: an address handed out after a
run of more than 50 unused ones is found only by the device that made it (shown in the test).

## 1. The problem

A Cloak account has public receive addresses (`CloakReceive`, one box per `(ownerKey, n)`). Anyone can pay one. Today
the money sits in the box until the owner opens the app and shields it. Until then it's public, and the owner has to
remember to do it.

A contract can't shield on its own. A vault deposit needs a proof made with the note's secret, and that secret never
leaves the owner's device. So "auto" can't mean the chain or the relay making the note. It has to mean the owner's app
making notes **ahead of time** and someone else putting money into them later.

## 2. Why this works with today's contract

`CloakReceive.shield(ownerKey, n, vault, asset, amount, commitment, proof, signature)` already does what's needed:

- The owner key signs `shieldDigest(box, vault, asset, amount, commitment)`. There's no nonce, deadline or block
  number in it, and the shield proof binds only the commitment, asset and amount. So a signed deposit can be made
  today and sent weeks later.
- **Anyone may send it.** The money can only become the owner's note: the signature names the commitment, and a
  copier can't swap in another.
- If the box holds less than `amount`, it reverts with `NothingThere` and nothing moves.
- A vault refuses a commitment it has seen, so each prepared deposit works once.

**No contract change.** That keeps it out of the audit's scope. It's SDK, keeper and app work only.

## 3. How it works

**Preparing (in the app, while it's open).**
1. The user turns on auto-shield for a receive address.
2. The app makes a set of notes in **standard sizes**, for example 4 × 10 HYPE, 4 × 1 HYPE, 4 × 0.1 HYPE. Every size
   is at most the vault's per-deposit cap (12 HYPE in Gloam's vault today). For each note the app:
   - makes the note and keeps its secret on the device, as any deposit does (`remember` before sending, so a sync
     finds it whatever happens);
   - makes the shield proof;
   - signs the shield digest with the box's owner key;
   - makes the note's memo ticket (the encrypted record that lets the user's other devices find the note), as
     `selfTicket` does today.
3. The app sends the **packages** (box, `ownerKey`, `n`, vault, asset, amount, commitment, proof, signature, memo) to
   the relay. None of them can spend anything.

**Watching (the keeper).**
- Native HYPE sent to an address leaves no log, so the keeper reads the balance of every enrolled box, all in one
  multicall, about every 30 seconds.
- When a box holds at least the smallest prepared size, it picks packages **largest first** until what's left is
  smaller than every remaining package. Example: 12.35 HYPE arrives with packages of 10, 1 and 0.1. It shields
  10 + 1 + 1 + 0.1 + 0.1 + 0.1, and 0.05 waits.
- It waits a **random 1 to 20 minutes** before sending, and sends each package as its own transaction, spread out.
- After each deposit lands, it posts that note's memo, as the relay already does for other deposits.

**Topping up.** Each time the app opens, it:
- sees which notes arrived (they're its own, so the normal sync finds them);
- shows what's left ("ready for 2 × 10, 4 × 1, 1 × 0.1");
- tops the set back up;
- shields the leftover dust the old way (option 1).

## 4. Privacy

**Public already today:**
- the receive address;
- every payment to it;
- each deposit from it (amount and commitment).

Auto-shield adds nothing to that list.

**What standard sizes and the delay buy:**
- Shielding the exact amount seconds after it arrives makes it trivial to match the payer to the deposit. A 12.35 HYPE
  payment would show up as a 12.35 HYPE deposit.
- With standard sizes, it shows up as several deposits in round sizes, mixed in time with everyone else's.

**What the relay learns:**
- which commitments belong to which box, but only for deposits it sends, and those become public when they land;
- the unused packages, which reveal nothing about the user's private balance.

Two rules keep it that way:
- **One box, one set of packages.** The relay never learns that two boxes belong to one account, because each box has
  its own owner key. The app must never send packages for two boxes in a way that ties them together, such as one
  request carrying both, or the same session.
- **Packages aren't secret, but are kept private.** If the relay's store leaked, it would show which future
  commitments go with which box. That's no worse than what the chain shows once the deposits land, but there's no
  reason to publish it early.

## 5. Safety

- **The relay can't steal.** Every package deposits into the owner's own note. The worst the relay can do is not send
  them (the money stays in the box, as today) or send them at a bad time (weaker timing privacy).
- **Packages can't be taken back.** A signed package works for as long as its commitment is unused. That's harmless,
  since it can only make the owner's note. But if the owner wants to sweep a box publicly (`sweep`, for a token no
  vault takes), a package could race it. The app turns auto-shield off for that box first, which tells the relay to
  drop its packages, and only then offers the sweep.
- **Caps.**
  - A size is never above the vault's per-deposit cap.
  - If the vault's total cap is full, the deposit reverts and the money stays in the box. The keeper backs off for
    that box and the app says so.
  - If Gloam changes a cap, the app remakes the packages on its next open.
- **Gas abuse.**
  - Each package is one relayed deposit. Someone could pay a box tiny amounts to make the relay spend gas, but the
    smallest size (0.1 HYPE) puts a floor on that.
  - Auto-shield gets its own hourly budget in the relay (a new `SHARES` entry), with a per-box daily cap.

## 6. What gets built

| Part | Work |
|---|---|
| SDK | `prepareAutoShield(box, sizes)`: makes the notes, proofs, signatures and memos. `autoShieldStatus(box)`. `topUpAutoShield(box)`. `stopAutoShield(box)`, which drops the packages and tells the relay |
| Keeper | Package store (per box, encrypted at rest). Balance watcher (multicall). Picker (largest first). Random delay. Sender through the existing `shield` relay path. Memo poster. Budget share and per-box cap |
| App | An "Auto-shield" switch on each receive address. What's ready and what's arrived. Top-up on open. Turn off before a public sweep |
| Tests | SDK unit tests (picking, sizes under caps). Keeper tests (budget, back-off, dust, a box with no packages). An end-to-end run on testnet: pay a box with the app closed and see the notes land |

## 7. Open questions for Bob

1. **Sizes.** 10, 1 and 0.1 HYPE, four of each? More sizes hide amounts better, but cost more proofs up front.
2. **HYPE only at first?** Tokens work the same way, but each token needs its own set of sizes.
3. **Delay.** A random 1 to 20 minutes, or longer for better privacy?
4. **Who pays gas.** The relay, as for other private actions? It's one deposit per package, about the cost of a normal
   shield.
5. **Dust.** Below the smallest size, leave it for the next app open (as proposed), or let the user sweep it?
