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

On the core, the same limits: one note per proof, the same post-quantum proof size, the same two-step sends, and
their moves are one note per transaction too. The difference is in how the app works around that: see "How Gloam's
app makes it feel fast" below, read from their code on Dec 13.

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

## How Gloam's app makes it feel fast (read Dec 13, `vendor/gloam/app`)

A read of Gloam's own app (about 54,000 lines in its `src/lib` alone): what it does to feel fast, what Cloak already
does the same way, and what Cloak doesn't do yet. Their moves are one note per transaction too (`lib/vaultMove.ts`),
so on raw proving neither side is ahead. The difference is everything around the proving.

### What Gloam does

1. **The notes live in the browser, and the balance is read from them during render.** `lib/noteVault.ts` keeps every
   note in an encrypted store (AES-GCM, the key in IndexedDB or behind a passkey), shared between tabs with a lock.
   The balance on screen comes straight from it, with no wait. The chain is then asked only "which of these are
   spent?" in **one multicall for all notes at once** (`lib/spentCheck.ts`: "with 20 notes, that was 20 reads back to
   back before").
2. **A spend doesn't wait for a fresh sync.** The vault keeps every root it has had, so a proof against the tree this
   browser already holds is valid as long as the note is in it. The tree is synced in the background with retries
   (`hooks/useShieldTree.ts`), not before each payment.
3. **Three places for the tree, fastest first** (`lib/treeSync.ts`): the browser's own copy, then the server's public
   leaf list in one request (`/api/vault-leaves`), then walking the chain. The server answers from a kept copy at once
   and refreshes it behind (stale-while-revalidate), kept in Upstash Redis so a cold server starts warm
   (`lib/leafIndexServer.ts`). Every copy is checked against the vault's root before use.
4. **Only new blocks are read.** A cursor per account and vault for the memo board (`lib/receiveCursor.ts`), a saved
   scan of the wallet's own deposits (`lib/depositScan.ts`: 9 to 11 s on every load before, one read after).
5. **Post-quantum proving runs in a Web Worker** (`lib/pq/client.ts`), so the page never freezes while a proof is
   made. The last proof time per circuit is recorded (`lastPqProveMs`), and other background proving waits its turn
   (`provingPqNow`).
6. **New notes are saved before anything is sent, and shown as on their way** (`sweepPending`, `lib/cashOutSplit.ts`,
   `lib/vaultMove.ts`): a closed tab never loses them, the balance never counts them twice, and the person sees the
   result straight away.
7. **The balance being spent stays on screen during a flow** (`lib/heldBalance.ts`), so a payment never flashes
   "Nothing in your private balance" between the spend and the change landing.
8. **Numbers that don't jump** (`lib/portfolioValue.ts`): a placeholder while a price it needs is loading, never a
   silent $0 for an unpriced asset, never a total that appears and then changes. Prices are kept 15 minutes, so one
   empty read doesn't flip a figure back to "no price" (`hooks/useLiveMarkets.ts`), and the server caches them 20 s.
9. **Reads never just fail:** a list of public RPCs with failover, and gloam.trade's own RPC proxy as the last resort
   (`lib/readTransport.ts`, `lib/rpcProxy.ts`).
10. **Honest waiting text:** "Proving privately, this takes 10 to 30 seconds".
11. **Balance follows the person:** auto-restore on a new device (`lib/autoRestore.ts`), and wallet notes in SDK 0.15.0.

### Cloak today, side by side

| | Gloam | Cloak |
|---|---|---|
| Balance on opening | From local notes, instant | Last saved balance, instant (`balances.ts`), then a full sync of every vault behind it |
| Before a payment | Local notes, one spent multicall | **A full sync of each vault, one after another, before even checking the amount** (`GloamPrivate.coreFor`). This is the 20 to 30 seconds before "not enough balance" |
| Spent check | One multicall for all notes | Part of each vault's full sync |
| Tree | Own copy, then server list, then chain | Own copy (exported state), then the keeper's `/leaves`, then chain: the same |
| Memo board | Cursor per account | `memoFrom` in the saved state: the same |
| Post-quantum proving | Web Worker | **Main thread** (`gloamPqProvers` runs the wasm backend in the page): the page can freeze while proving |
| Proof timing | Recorded per circuit | Not recorded, no estimate shown |
| Notes in flight | Saved first, shown as on their way | Saved first (`remember`), but not shown as pending on screen |
| Balance during a flow | Held on screen | Can drop while the change lands |
| RPC | List with failover, own proxy | One public RPC |
| Moves | One note per transaction | One note per transaction, with syncs before each vault |

### What to take from it, in order (cheapest first)

1. **No sync before a payment** (point 2). In `coreFor`: check the amount from the notes already held at once, refuse
   at once if short; spend from the tree held when the note is in it and its root is one the vault knows (one
   `isKnownRoot` read); sync only when the note isn't in it yet. Where a sync is needed, sync the vaults side by side
   (`Promise.all`), not one after another. Small SDK change, biggest felt gain.
2. **One spent multicall for every held note,** on opening and before a payment (point 1).
3. **Post-quantum proving in a Web Worker** (point 5), with the proof time recorded and an estimate shown ("about 20
   seconds, from your last proof").
4. **Show what's in flight** (points 6 and 7): the change note as "arriving", the spent balance held on screen until
   the result closes.
5. **Steady numbers** (point 8): keep the last prices 15 minutes, a placeholder instead of a jumping total.
6. **A second RPC and a proxy through the keeper** (point 9), reads only.
7. The keeper's `/leaves` answering from a kept copy at once and refreshing behind, kept in Upstash (point 3), if
   measurements show it slow on a cold start.

## A solid RPC (Bob, Dec 13)

The console fills with RPC errors because every read goes from the visitor's browser straight to Elysium's one public
RPC (`rpc.elysium.kinetiq.xyz`), which limits how much one visitor can ask. A cold unlock was about 350 requests (the
three old vaults alone about 230), so a busy page meets those limits.

- **The big providers won't save us by themselves.** Elysium is a new chain: Alchemy, QuickNode, dRPC and the like
  may not serve it, and a paid key can't sit in the browser (anyone could copy it and spend our quota).
- **What works, and what Gloam does:** a read-only RPC proxy on our own server (a Vercel function at `/api/rpc`, or the
  keeper), holding a private RPC key server-side, taking read methods only (never a send), with a small cache for
  repeated reads (the head block, `nextIndex`, roots), and the public RPC as the first choice and the proxy as the
  fallback. The site already reads a fallback list (`RPC_BACKUP` in Vercel, `config.ts`): the proxy's URL goes there.
- **Fewer requests in the first place:** the Dec 13 fixes below cut a first unlock from 22 s to under 4 s, and save the
  old vaults' progress so a return visit reads about 70 requests' worth instead of 230. viem's multicall batching is
  already on. The keeper's public leaf lists now cover the old vaults too.
- **Ask Kinetiq** whether a partner or private Elysium RPC is offered to apps building on it. If so, that key goes
  behind the proxy.

## Fixed on Dec 13 (unlock speed)

Measured on mainnet with a fresh wallet:

| Step | Before | After |
|---|---|---|
| First unlock on a device (finding which of 4 signature forms holds the account) | 22.4 s, 120 requests, one form after another | 3.7 s, all four at once |
| The three old vaults, cold | about 30 s, one after another | 11 s, side by side; less once the keeper serves their lists |
| The old vaults on a return visit | 30 s every time (their progress wasn't saved) | 3.8 s from the saved progress |
| The new vaults on a return visit | 0.7 s | 0.7 s |
| After signing, before the page opens | markets, then $CLOAK's listing | both at once |

Also: every "sync all vaults" (balances, sends, cash outs) now syncs the vaults side by side instead of in turn.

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

## Measured (Dec 19, live testnet, Gloam SDK 0.16.0, `e2e-gloam/measure-fast.mjs`)

| Step | Time |
|---|---|
| Opening the account, new device, three vaults side by side | 3.5 to 3.9 s (Gloam's vault alone 4.5 to 4.9 s, 17 notes) |
| Opening again, nothing new | 1.4 s |
| A post-quantum proof (server) | 0.9 to 2.8 s |
| **"Sending" a private send through the relay** | **11.4 to 11.9 s** (17 s with the e2e library's retrying client, a test artifact) |
| Posting the sealed memo after it | 2.7 to 3.2 s |
| A cash out, end to end | 21 to 23 s, of which 17 to 18 s "Withdrawing" |

Blocks: 0.15 s on mainnet, 0.36 s on testnet. One plain RPC call: about 200 ms.

**Where "Sending" goes** (the relay's calls, timed, two sends): 8 gas estimates (about 1.15 s each), 3 sends (about
1.3 s each: viem looked up the fees and nonce for every one), balance and gas price read again and again, the staged
parts' code read, receipts (about 0.2 s each, not the problem). Scanning and proving are already fast: the time is in
round trips done one after another.

**Round 1 (`fast-shield-names`, Dec 19):** the relay's independent reads side by side (simulation, staging contract,
written parts, gas price), one gas price per request, fee caps sent with every transaction, receipts polled every
250 ms (keeper and site, was 1 s), and the site posts sealed memos in the background (`memoInBackground`, kept and
retried if the page closes).

**Measured after round 1 (Dec 19, same script, `TRACE=1 MEMO_BG=1 RELAY_POLL_MS=250`):** "Sending" 10.4 s, a small
gain. The trace showed two more causes, fixed in round 1b:

- viem sent each whole transaction (up to 85 KB) to the node first to fill in its nonce (`eth_fillTransaction`). The
  relay now gives the chain id, the pending nonce (still the chain's own count, read in turn, review O-06), gas and
  fees, so viem sends at once: about 1.5 s per transaction down to about 0.5 s.
- The gas check was made again in turn even with nothing queued ahead. Now only when another relayed call went first.
  The spent and root checks, the balance read and the nonce lookup after sending now run side by side.
- The SDK swept received payments right before every payment and cash out, a whole private transfer first (16 s
  before a cash out even started, after receiving money). Now a spend syncs without the sweep, and sweeps only when
  what's spendable isn't enough (or for "max"). The next plain sync sweeps as before. The sender of an unswept payment
  can still take it back until then, as before, so the window is only as long as the gap to the next sync.

| | Round 0 | Round 1 | Round 1b |
|---|---|---|---|
| Private send, end to end | 17.0 s | 17.0 s | **13.1 s** |
| "Sending" | 11.4 to 11.9 s | 10.4 s | **7.2 s** |
| Cash out, end to end | 21 to 23 s (30 s right after receiving) | 30.1 s | **22.2 s**, with a split first |
| One relayed transaction sent | about 1.3 s | 1.5 s | **0.5 s** |

The cash out still splits first when no note matches the amount (a private transfer, then the withdrawal). What's
left in "Sending" is mostly gas estimates (about 1.2 s each on Elysium, three per staged send). Live baseline 7/7
after these changes.

**Round 2 (`fast-shield-names`, Dec 19):**

- **No full sync before a payment.** When the last full sync is under a minute old (`spendFreshMs`, the site refreshes
  every 8 s), a payment or cash out spends from the notes held. A tree read (shared by every step of the action, not
  read three times) picks up this account's own new notes, so the change from the last payment is spendable at once,
  and nothing waits for a full sync after a payment either. If the notes held were out of date (spent from another
  device), the relay refuses before anything goes out, and the payment syncs and goes again by itself
  (`e2e-gloam/fast-stale.mjs`, two devices of one account, live).
- **Prover files fetched ahead.** Once an account is open and the page is idle, the site fetches and checks the
  post-quantum prover and the transfer and cash out circuits (about 5 MB, kept by the browser), unless the browser
  asks to save data. The first payment no longer waits for them.
- **Received money shows at once.** The balance refresh reads every vault without sweeping and shows the balance
  straight away, with received payments as "+amount arriving" on the Portfolio. The sweep runs behind it and the
  balance takes the money in when it lands (`e2e-gloam/fast-arriving.mjs`: arriving shown after a 4.5 s read on a new
  device, swept 12 s later). Before, the whole refresh waited for every sweep.
- **Overlapping syncs are safe.** A sync now takes off its lists only what it handled, so a payment, a background memo
  post and a sweep running together can't drop a note just received (a race the old code could already hit).

| | Start of the day | After round 2 |
|---|---|---|
| A private payment, end to end | 17.0 s | **9.3 to 9.9 s** |
| Wait before the first step | 1.1 to 2.2 s | **0.9 s** |
| Cash out, a note of the exact amount | 21 to 23 s | **8.7 s** |
| Cash out, after receiving money | 30 s | no sweep first, **8.7 s** plus a split when no note matches |
| Money received, on screen | after its sweep (10 s or more) | **at the next refresh, as arriving** |

What's left is mostly the relay: about 7.5 s of "Sending" is gas estimates (about 1.2 s each on Elysium) and the
staged proof parts, each sent and waited for in turn. Next ideas there: a part's gas from its size instead of an
estimate, and the parts sent back to back with one wait.

**Testing costs (Dec 19).** These live runs used up two testnet top-ups. Small test payments to the test account's
own address broke its balance into many tiny notes, and a private trade goes out as one relayed trade per note, so one
test buy became about six trades (about 0.005 HYPE of gas each). From now on the baseline runs on a local copy of
testnet first (`e2e-gloam/fork-baseline.mjs`: the same contracts, notes, proofs and relay code, gas in fake HYPE), and
it buys from one note that covers the trade. Live runs only when a change needs the real chain.

## Order of work

1. Measure (above).
2. No sync before a payment, and side-by-side syncs where one is needed (Gloam section, item 1). Then the one spent
   multicall and the "enough or not" answer from the notes held (point 1).
3. Post-quantum proving in a Web Worker with a measured estimate, overlapped and parallel proving, early prover load,
   progress and resume (point 3 and the Gloam section, item 3).
3b. What's in flight on screen, the balance held during a flow, steady prices (Gloam section, items 4 and 5).
4. Smarter note picking (point 4).
5. Gloam 0.15.0 and wallet notes (point 5).
6. The "move many" contract, reviewed and audited before mainnet (point 2), then "tidy up".
7. Keeper's public memo and spent lists (point 6), if the measurements still show the scan as slow.
