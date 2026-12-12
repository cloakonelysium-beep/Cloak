# Gloam partner fees: counting Cloak's activity and getting our half

Status: **agreed with Gloam on Dec 11, 2026** (answers below). The report script is built
(`scripts/gloam-partner-report.mjs`). Bob signed Cloak up and has the keys. The note we sent Gloam is
`docs/specs/GLOAM-PARTNER-NOTE.md`.

## What Gloam agreed (Dec 11)

1. **The rule, with the monthly report as the record.** A withdrawal from Gloam's Elysium vault is Cloak's when
   Cloak's keeper sent it or it called one of Cloak's contracts. Cloak gets half of the vault's withdraw fee on each,
   in the asset it was taken in.
2. **Paid monthly, in each asset, to Cloak's Gloam address on Elysium.** Cloak sends that address with the first
   report.
3. **Back pay from block 6,038,202 on the same rule.** Cloak sends the report and the script, Gloam reruns it and pays.
   **Confirmed by Gloam Dec 11:** all 62 withdrawals checked on chain, totals stand (0.131986656127855069 HYPE,
   0.019222 USDC, 0.012794712506873116 KNTQ, matching `reports/gloam-partner/backpay-to-22095174.md`), to be sent to
   Cloak's Gloam address on Elysium.
4. The partner account is approved once the "Cloak" sign-up comes through. Gloam is adding Elysium payout addresses
   to the dashboard.
5. **Once Cloak's routers are redeployed on the post-quantum vault, Gloam checks them and adds them to what its relay
   accepts**, so Cloak's swaps count on Gloam's dashboard too. Gloam asked for the addresses once live (Dec 11):
   `node scripts/keeper-env.mjs mainnet --gloam`, step 8b of `docs/MAINNET-LAUNCH.md`.
6. **Both vaults count:** the post-quantum vault `0x10c4b04c78c9d4713877f36f0ded13ac61f487e1` (Gloam's Elysium vault
   since Dec 9) and the old vault `0x89d3042390204f57b8b4F8949D3c2203E4002164`, which still pays out money that hasn't
   moved. The script reads both.
7. **Post-quantum withdrawal proofs (about 150 KB) are over Elysium's transaction size limit.** Cloak's keeper sends
   them in parts through `GloamProofStage` (`0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2`) or `@gloamtrade/sdk` 0.14.0
   or later; Gloam's relay already does. Planned in `docs/POSTQUANTUM-MIGRATION.md` section 2b. A staged send's
   transaction goes to `GloamProofStage.forward(target, …)`, so the script counts it under the contract named as
   `target` (Dec 11).
8. Gloam has no Elysium testnet vault. Base Sepolia has a post-quantum test vault Cloak can use.

## The deal and the problem

Gloam's vault keeps a fee on every withdrawal: 0.5% on Elysium (`withdrawFeeBps` 50). Cloak and Gloam agreed that
Gloam pays Cloak **half of the fee on activity that comes through Cloak**.

Nothing counts that activity today, so Gloam has paid nothing since Cloak went live in November. Gloam's partner
program (gloam.trade/docs/partners) counts a partner's activity in three ways, and none of them sees most of Cloak's:

| Gloam's way of counting | What it needs | Cloak today |
|---|---|---|
| API key | The partner sends users' proofs through **Gloam's relay** with its key | Cloak sends through its own keeper |
| Link code (`p=`) | Users open Gloam's app from the partner's link | Cloak's users stay in Cloak |
| Matched on chain | Past withdrawals **paid to** the partner's own proven addresses | Cloak's withdrawals pay the user's address, and its swaps pay a one-time escrow. Gloam's own code says swaps can't be matched |

Gloam's matching also deliberately never stores who sent a transaction, so it won't credit "what Cloak's keeper sent"
unless Gloam agrees to it.

## Which activity carries a fee

Gloam earns only when money leaves its vault. So only those count for money:

| Activity | Gloam's fee | Half to Cloak |
|---|---|---|
| Withdrawal to a wallet, relayed by Cloak's keeper | 0.5% | Yes |
| Swap, batch round, sealed bid or launch-vault trade through Cloak's contracts (each takes a note out of Gloam's vault into a Cloak escrow) | 0.5% | Yes |
| Deposit into the vault | Free | Nothing to split (counts as volume only) |
| Private send inside the vault | Free | Nothing to split |

## Plan 1: one counting rule, settled monthly (covers everything, now)

**The rule we propose to Gloam:**

> A withdrawal from Gloam's vault is Cloak's when its transaction was **sent by Cloak's keeper**, or **called one of
> Cloak's contracts**. Gloam pays Cloak half of the vault fee on each.

Both facts are public on chain, so anyone can check the list. Nothing about the users is needed or kept.

**What counts as Cloak's:**
- **Keeper wallets:** the mainnet keeper `0x4039f9dd5198108e417a6e568d53b4a8fd0f5442`, and any keeper wallet Cloak
  uses later, each listed in `deployments/` with the date it started.
- **Cloak's contracts:** every Cloak contract that takes notes out of Gloam's vault, read from `deployments/*.json`
  (the source of truth for addresses). On mainnet today: the router `0x13de…03b3`, launch swap `0xa0ae…7818`, batcher
  `0xabc1…b16a`, bids `0x0334…1758`, receive `0xe2a8…ef9e`. After the post-quantum redeploy, the new ones are added
  on the day they go live.
- **Gloam's vaults:** the old Elysium vault `0x89d3…2164` and the post-quantum vault `0x10c4…87e1`, from each one's
  deploy block.

**What the fee is:** never estimated. Every withdrawal emits `WithdrawFee(nullifier, asset, fee)` from the vault, and
the report uses that exact fee, in the asset it was taken in (HYPE, $CLOAK, USDC, KNTQ).

**What isn't counted:** a Cloak user who builds and sends a withdrawal from their own wallet, outside the keeper and
Cloak's contracts. It looks like anyone else's on chain. This is rare, and the report says so.

### The report script

`scripts/gloam-partner-report.mjs` (read-only, no key needed):

1. Reads every `Unshielded` and `WithdrawFee` log from each Gloam vault on Elysium, for the period asked.
2. Reads each log's transaction: its sender and the contract it called.
3. Keeps those that match the rule, joins each withdrawal with its fee by nullifier and transaction.
4. Writes a CSV and a short summary to `reports/gloam-partner/<period>.csv`:
   - per row: date, block, transaction hash, why it's Cloak's (keeper or which contract), asset, amount, Gloam's fee,
     Cloak's half;
   - totals per asset, and the HYPE value of each at the period's end price (for reading only, payment is in the
     asset).
5. Prints how to check it: the same script, the same period, anyone's RPC.

Run it on the 1st of each month for the month before. **Back pay** is the same script run once from Cloak's launch
block (6,038,202) to the day monthly reports start.

**First read (Dec 9, HYPE only, old vault, block 6,038,202 to 20,799,724):** 44 withdrawals relayed by the keeper,
52.70 HYPE, plus 8 through Cloak's contracts, 0.09 HYPE. At 0.5% that is about 0.26 HYPE of Gloam fees, about 0.13
HYPE to Cloak. $CLOAK, USDC and KNTQ come on top. The script replaces these estimates with the exact `WithdrawFee`
figures.

## Plan 2: send plain withdrawals through Gloam's relay

**Built Dec 9, off until the post-quantum move** (`services/keeper/gloamPartner.mjs`, tests in
`gloamPartner.test.mjs`). It switches on when the keeper has both `GLOAM_API_KEY` (Render secret) and
`GLOAM_PARTNER_VAULT`. Two facts from Gloam's code decide when it can do anything:

- Gloam's partner relay (`/api/v1/relay`) serves only Gloam's **current** vault on each chain. On Elysium that is the
  post-quantum vault (`0x10c4…87e1`). Cloak's users' notes are in the old vault, so their cash outs can't go through it
  until Cloak moves. `GLOAM_PARTNER_VAULT` gets set with the move.
- Gloam has **no vault on Elysium testnet** (its SDK's `ELYSIUM_TESTNET.pool` is empty), so its relay can't be tried
  there. Cloak's testnet vault is Cloak's own copy. The first live check is a small mainnet cash out after the move.

Each answer: Gloam sent it (the keeper returns Gloam's hash and pays no gas), Gloam refused it (the keeper sends it
itself), or no answer (nothing is sent, the caller tries again, and finds the note spent if Gloam's send landed). Only
`unshield` goes this way, never a partner fee.

- The keeper sends Cloak's plain withdrawals through `POST https://gloam.trade/api/v1/relay` (action `unshield`) with
  Cloak's API key. **Gloam's relay pays the gas**, so the keeper no longer does. Each withdrawal shows on Gloam's
  dashboard, credited to Cloak, with its vault fee: a second record beside the monthly report.
- **Fallback:** if Gloam's relay refuses (limits, outage, `relay_off`, `spend_cap`), the keeper sends the withdrawal
  itself, as today. A refusal never loses a withdrawal: Gloam's relay only sends or refuses, it can't redirect.
- Gloam's limits to respect: 300 requests a minute per key, the relay's hourly gas cap per partner.
- Swaps, batches, bids and receive stay on Cloak's keeper until Gloam's relay accepts Cloak's routers (asked in the
  note to Gloam). Plan 1 covers them meanwhile.
- **Built on the post-quantum baseline**, tested on testnet with a test key (`gloam_test_`) first, like everything in
  that release.

## Plan 3: report deposits (volume only, optional)

- The site tells the keeper the transaction hash of each deposit made in Cloak, and the keeper reports it to
  `POST /api/v1/deposits` within 24 hours. No fee, it only shows Gloam the money Cloak brings in.
- The same record fixes Cloak's own Volume page (below).

## Cloak's Volume page

The live page counts **every** deposit and withdrawal in Gloam's vault since Cloak went live, Gloam's own users
included. On Dec 9 that was about 196 HYPE shielded, of which only 49.95 HYPE (swap outputs and refunds) is
certainly Cloak's, and 192 HYPE withdrawn, of which 52.79 HYPE is certainly Cloak's.

**Decision (Bob, Dec 9): every figure stays as it is. The numbers never go down.**

- The page keeps counting the whole vault, as today. Nothing is relabelled or removed.
- One figure is added, under the withdrawals line: **withdrawn through Cloak**, counted with the Plan 1 rule (keeper or
  Cloak contracts), so it always equals the partner report. Under withdrawals, not deposits (Bob, Dec 9): a deposit
  made from a person's own wallet in Cloak's app looks like anyone's on chain, a withdrawal through Cloak never does.
  Built Dec 9: 52.79 HYPE of 191.73 HYPE withdrawn.

**Across the post-quantum move:**

- The page sums events over a list of contracts, each from its own deploy block. The move only **adds** the new
  vaults, routers and escrows to that list. The old ones stay in it for good, so their history keeps counting.
- Moving a balance from an old vault to a new one is not new volume. Moves through Gloam's move router (and Cloak's
  own move flow) are left out of "shielded" and "withdrawn", so they don't count twice.
- "HYPE in the vaults" is a balance, not an all-time total. It adds the old and new vaults, so a move doesn't change
  it.
- The page's saved snapshot keeps the last numbers on screen while new ones load, so a slow read never shows 0.

## Keys and safety

- The API key lives only in Render's secrets for the keeper. Never in the site, the repository or a chat.
- Gloam shows the key once and keeps only a fingerprint. Rotate it in the dashboard if it is ever exposed.
- **No partner fee (Bob, Dec 9).** Gloam's program lets a partner add its own fee on top: 0 to 1% on deposits and
  withdrawals, a flat $0 to $1 on USDC private payments, nothing on swaps. Cloak charges none: every setting stays at
  0. Cloak's income from Gloam is only the half of Gloam's vault fee that was agreed.

## How Cloak sends things: the hybrid (Bob, Dec 11)

The agreed rule pays on both routes (keeper-sent, or calling a Cloak contract), so the route is chosen for cost and
reliability alone. Nothing reverts:

| Activity | Sent by | Why |
|---|---|---|
| Plain cash outs from Gloam's post-quantum vault | Gloam's partner relay, with Cloak's key (Plan 2) | Gloam pays the gas, staged proof writes included (about 16M a cash out). Counts on Gloam's dashboard by itself |
| Swaps, batches, bids, governance, payments (Cloak's contracts) | Cloak's keeper, until Gloam's relay accepts Cloak's redeployed routers; then through Gloam's relay where it does | Gloam agreed to add the routers after the post-quantum redeploy |
| Cash outs and moves from the old vault | Cloak's keeper | Gloam's partner relay serves the new vault only |
| Anything Gloam's relay refuses or can't take at the moment | Cloak's keeper, automatically | Users never wait on another service |
| What Cloak is owed | The monthly report, covering every route | The record, as agreed |

Already built this way (`services/keeper/gloamPartner.mjs`, off until `GLOAM_API_KEY` and `GLOAM_PARTNER_VAULT` are
set, with the keeper as fallback). It switches on with the post-quantum baseline.

## Counting at month end, without double counting (Dec 11)

**The one fact everything rests on:** every withdrawal is one transaction, sent once, by one sender. So each is
counted by its transaction hash, once, whichever list it appears in.

**Who sends what, and which list it lands in:**

| Route | When | On Gloam's dashboard | Found by Cloak's script (the rule) |
|---|---|---|---|
| A. Gloam's partner relay, with Cloak's key | Plain cash outs from Gloam's post-quantum vault, first choice | Yes, Gloam's relay counts it to Cloak | No: Gloam's relayer sent it and it calls Gloam's vault, not a Cloak contract |
| B. Cloak's keeper, after Gloam's relay **refused** a cash out | Gloam answered with an error (a limit, its relay off, a check). A refusal sends nothing | No | Yes: sent by Cloak's keeper |
| C. Gloam's relay **didn't answer** (timeout, network) | The keeper can't know if Gloam sent it, so it sends nothing and the app tries again. The retry finds the note spent if Gloam's send landed, or goes by route A or B | Whichever route finally sent it | Whichever route finally sent it |
| D. Cloak's keeper, every call to a Cloak contract | Swaps, batches, bids, governance, payments, and everything from the old vault | No | Yes: sent by Cloak's keeper, and it calls a Cloak contract |
| E. Gloam's relay calling a Cloak contract | Only once Gloam adds Cloak's redeployed routers to its relay | Yes | Yes: it calls a Cloak contract. **The only overlap.** Counted once by hash |
| F. A user's own wallet calling a Cloak contract | Rare (the site sends through the keeper), allowed | No | Yes: it calls a Cloak contract |

A note can only be spent once on chain, so the same withdrawal can never land twice by two routes. The only way one
transaction shows in both lists is route E, and the merge counts it once.

**How a staged post-quantum send is matched:** its last transaction goes to `GloamProofStage.forward(target, …)`. The
script reads `target` and counts it under that contract. The write transactions before it move no money and aren't
counted by anyone.

**At month end (the 1st, for the month before):**
1. Export the month from Gloam's partner dashboard (Reports) as CSV.
2. Run `node scripts/gloam-partner-report.mjs --month 2026-12 --dashboard <the export>.csv`. It:
   - finds every withdrawal the rule counts (routes B, D, E, F), from the chain;
   - reads every transaction hash in Gloam's export, checks each on chain, adds those the rule didn't find (route A),
     and marks those both found (route E) as counted once;
   - takes every fee from the vault's own `WithdrawFee` record, in the asset it was taken in, never from either list.
3. Send Gloam the `.md` (the totals per asset and Cloak's half), the `.csv` (every transaction once, with its route)
   and the command. Gloam reruns it against its own export and the chain and gets the same rows.

**What the keeper keeps for checking:** its counters of Gloam sends, refusals and no-answers (`/health` →
`partner`), never the key.

## Order

1. Bob: partner account, approval of the name "Cloak", Cloak's Elysium Gloam address for fees, a live key and a test
   key. Done, waiting for Gloam's approval of the name.
2. Send Gloam the note (`GLOAM-PARTNER-NOTE.md`) and agree the rule. **Done, agreed Dec 11.**
3. Run back pay from block 6,038,202 and send Gloam the report, the script and Cloak's Elysium Gloam address. **Done,
   Gloam confirmed the totals Dec 11 and is sending them.** Then the
   first monthly report on the 1st of January, for December.
4. The Volume page adds a "through Cloak" figure. Every existing figure stays, and keeps counting after the
   post-quantum move.
5. Plans 2 and 3 with the post-quantum baseline, on testnet first.

## Open questions

None with Gloam (all answered Dec 11). Cloak's payout address (Bob, Dec 11) is in `deployments/elysium-mainnet-partner.json` (`payoutAddress`) and printed in every report:

`gloamr1.MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEnRp8IEoUV8We-HMgRTUlxz1v4J-xD9-KVbO0ISFCKQy1u533xbH5vwt7eeAbpZsFwHVSacmMjtuLpXjGpo2drQ`
