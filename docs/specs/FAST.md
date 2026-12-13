# Fast: making balances, payments and moves feel instant

Bob, Dec 13. Opened after the first real move on mainnet: 1 HYPE moved out of an old vault as a string of 0.1s, then
0.01s, one after the other, over several minutes. Anything that checks or spends money from a vault should know at
once whether the person has enough, and spend without long waits. This file is the plan. Nothing here is built yet,
and nothing here changes the frozen audit commit: it comes after the audit freeze.

(`OPTIMIZATION.md` is the bot-attack note, kept separately. This one is about speed.)

## Why it's slow today

Four things add up. The first is the one Bob saw.

1. **Every note is spent on its own.** Gloam's spend proof takes one note in and makes two out (the payment and the
   change). There is no proof that joins two notes into one, and Gloam's circuits are fixed (rule: never change them).
   So a balance made of ten 0.1 notes needs ten proofs and ten transactions to move or pay out in full, one by one.
   That's what the move did: one note per transaction, through Gloam's move router.
2. **Post-quantum proofs are big and slow.** A post-quantum spend carries a proof of about 150 KB, made in the
   browser, and goes in two steps through GloamProofStage, since Elysium takes at most 95,000 bytes in one
   transaction. The old vault's proofs (Groth16) are a few hundred bytes and take a second or two. A move needs one of
   each per note: the old note's unshield and the new note's post-quantum deposit.
3. **Balances are found by scanning.** To know what you hold, the app rebuilds each vault's tree, reads every
   payment message on the memo board, tries to open each one with your keys, and checks which of your notes are
   already spent. It does this for every vault it knows: Gloam's post-quantum vault, Cloak's two new vaults and the
   three old ones, so six scans on a cold start. The tree part is already incremental and seeded from the keeper's
   public leaf list (`gloamTree.ts`, `GET /leaves`), so that part is fast after the first load. The memo scan and the
   spent check are what's left.
4. **Steps wait for each other.** A move syncs both vaults again before each vault's notes, proves, sends, waits,
   then posts the new note's memo, then starts the next note. Nothing overlaps.

## How Gloam compares

Gloam's app has the same limits from points 1 and 2: one note per proof, the same post-quantum proof size and the
same two-step sends. For the tree it does what we do: a public leaf list for cold starts
(`gloam.trade/api/vault-leaves`), checked against the vault's own root. Gloam 0.15.0 adds **wallet notes** (a private
balance rebuilt from a wallet signature or a passkey) and a wallet scan built for them, which is the base for most of
the fast balance work below. So Gloam isn't faster at the core. The gains are in how the app around it works, and
that's ours to build.

## The plan, in order of payoff

### 1. Know the balance at once (no scan before a payment)

- **Keep your own notes on the device**, encrypted with a key from your account signature: each note's amount, asset,
  vault, commitment and the block it was found at. On opening the app, show that balance straight away, marked
  "checking" for a second.
- **Check only what changed:** one multicall that asks the vault whether each of your notes' nullifiers is spent, and
  a read of only the memos posted since the last block you saw. Seconds, not a full rescan.
- **Before any payment, send or cash out,** answer "enough or not" from the kept notes and that one spent check. If
  there isn't enough, say so before anything is proven. The full scan keeps running in the background and corrects
  the number if it finds more.
- **After every action, update the kept notes yourself:** the spent note out, the change note in. The app already
  knows both, so it doesn't need a rescan to show the new balance.
- This is the payment links fix (one read of the one vault that matters) made general.

### 2. Moves: one post-quantum proof for many notes

- Today a move is one old note → one new note, so ten notes cost ten post-quantum proofs, about 60M gas in all (6.06M
  a note).
- **A "move many" contract:** it takes several old-vault notes (each with its small, fast Groth16 proof), cashes them
  out to itself, and deposits the sum into the new vault as **one** new note with **one** post-quantum proof. For ten
  notes, about 10M gas instead of 60M, and one slow proof instead of ten.
- It also leaves the user with one big note in the new vault instead of ten small ones, which makes every later
  payment faster (see point 4).
- It's a new contract, so it needs its own review and the audit's look, and Gloam's agreement that the old vault's
  cash out fee applies per note as it does today. Built after the audit freeze, tested on a fork with real old-vault
  notes.

### 3. Don't make the user wait for each step

- **Prove the next note while the last one is being sent.** Proving and sending don't depend on each other between
  notes.
- **Prove two notes at once** in separate browser workers, where the device has the memory. Post-quantum proving is
  memory-heavy, so measure before raising it beyond two.
- **Load the provers early.** Start downloading and warming the prover files when the app opens, not when the person
  presses the button.
- **Sync once per run**, not before each vault's notes.
- **Show real progress:** "Moving note 3 of 10, about 30 seconds each", and let it carry on if the person leaves the
  page and comes back (the notes made so far are already remembered).

### 4. Fewer, bigger notes from now on

- Every payment leaves change, and some deposits are split by vault limits, so balances drift into many small notes.
  Each one is one more proof later.
- **Pick notes smartly:** for a payment, use the fewest notes that cover it, biggest first, and prefer spending
  small notes when the amount allows it, so dust gets used up instead of piling up.
- **A quiet "tidy up" offer:** when someone has many small notes, offer to combine them into one (through the same
  "move many" idea on the new vault, once built), at a moment that suits them, with the gas shown first.

### 5. Wallet notes (Gloam 0.15.0)

- Upgrade to Gloam's SDK 0.15.0 after the freeze, then turn on wallet notes: your private balance can be rebuilt from
  your wallet's signature or a passkey on any device, with Gloam's wallet scan. Fewer lost balances, faster recovery,
  and the base for point 1 on a new device. It overlaps with `BROWSER-RECOVERY.md`; that spec gets folded in.
- Gloam 0.15.0 also has a ready plan for staged sends from your own wallet, which closes the open item in the
  post-quantum guide (big spends sent without the keeper's relay).

### 6. The keeper can help, without seeing anything private

- The keeper already serves the public leaf list. It can also serve the public memo list and the list of spent
  nullifiers per vault, so a cold start is a few downloads instead of thousands of log reads. All of it is public
  chain data, the same for everyone: the request names no user and no note, and every item is checked against the
  chain before it's used.

## What to measure first

Before building, time each part on mainnet with a real account of many notes, so the work goes where the seconds are:

| Step | Measure |
|---|---|
| Cold start, each vault | tree, memo scan, spent check, in seconds |
| Warm start | the same, with the kept notes |
| One move | old proof, post-quantum proof, stage writes, send, memo post |
| One send and one cash out | proof, stage writes, send |
| Prover load | first download, warm start |

Desktop and phone both. Then build in the order above, measuring again after each.

## Order of work

1. Measure (above).
2. Instant balance from kept notes, and the "enough or not" check before every payment (point 1).
3. Overlapped and parallel proving, early prover load, progress and resume (point 3).
4. Smarter note picking (point 4).
5. Gloam 0.15.0 and wallet notes (point 5).
6. The "move many" contract, reviewed and audited before mainnet (point 2), then "tidy up".
7. Keeper's public memo and spent lists (point 6), if the measurements still show the scan as slow.
