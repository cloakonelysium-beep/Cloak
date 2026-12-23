# The new stack on a fork of Elysium mainnet

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status: **passes** (Dec 4, 2026, branch `continuous-innovation`). Nothing here touched mainnet: every run is a local
anvil fork of mainnet, with real Groth16 proofs, real drand rounds, Gloam's real vault and Montra's real $CLOAK pool.

Scripts, in `e2e-gloam/`:
- `mainnet-v5-stack.mjs` (retired, `e2e-gloam/RETIRED.md`) deploys the new stack with the settings planned for mainnet (below) and reads every setting
  back.
- `part30-mainnet-v5.mjs` (retired, `e2e-gloam/RETIRED.md`) is the rehearsal: one person through every path.
- `part30b-buyback-montra.mjs` covers the buyback's limits on Montra's pool.
- `part31-mainnet-stress.mjs` (retired, `e2e-gloam/RETIRED.md`) is the stress run: 8 people at once through one relay.

Run them with `node e2e-gloam/<script>`. They need anvil (Foundry) and the public mainnet RPC.

## What is deployed on the fork

These are the mainnet settings:
- **Premium launches:** 15% boost for holders of 1M $CLOAK, on the live funds gate, owned by the owner wallet.
- **Factories:** the premium drop and escrow-drop factories.
- **Launch vault 2:** the premium factory only, 0% fee, owned by its guard.
- **Ecosystem vault 2:** 0% fee, owned by its guard. The owner wallet controls both guards.
- **Router V5:**
  - routes through the premium hook and Montra's hook, with Montra's $CLOAK pool allowed;
  - a trade fee on sales out of Cloak's vaults, paid to the buyback (0.25% in this run, 0.5% since Dec 23);
  - Cloak's own WHYPE.
- **The buyback:** on Montra's $CLOAK pool, at most 0.1 HYPE per buy and 0.5 HYPE a day.
- **A second bids contract** for launch vault 2.

Gloam's vault lists $CLOAK on the fork through Gloam's own guard. On mainnet that is Gloam's decision (D-14).

## Rehearsal (part 30): passed in 407 s

- **Private trades out of Gloam's vault, each landing as an exact private note:**
  - HYPE to USDC, and USDC to KNTQ (two pools);
  - KNTQ to HYPE;
  - HYPE to $CLOAK and back, through Montra's hooked pool.
  - Trades out of Gloam's vault pay no Cloak fee.
- **A premium launch:**
  - a wallet outside the holder gate can't bid as a holder;
  - the holder bid went through the relay, and the holder's wallet appears nowhere;
  - drand opened both bids, and the holder bid at 10 outranked a public bid at 11 and filled in full;
  - the keeper's loop admitted the token to launch vault 2;
  - the app finished the bid as private notes, and the holder's $CLOAK never moved.
- **Launch vault 2:**
  - a sale out of it paid the trade fee to the buyback;
  - a buy back into it worked.
- **Buyback:** the budget split 60% to the buyback, the rest to the treasury. A buy on Montra's pool burned the $CLOAK
  it bought.
- **Buyback limits (part 30b):** of six buys in a row, five went through, and the sixth was refused by the daily cap.

## Stress (part 31): 13 of 13 held in 1162 s

Setup:
- 8 people (4 of them $CLOAK holders) acting at the same moment;
- one relay wallet, as the keeper runs it;
- every check compares each person's private balance with what the chain says they should have.

| Check | Result |
|---|---|
| 8 shields at once | 8/8 landed, 8/8 balances exact, 22 s |
| 8 trades at once, HYPE out (USDC, $CLOAK, KNTQ) | 8/8 exact, 61 s |
| 8 trades at once, back to HYPE | 8/8 exact, 50 s |
| The relay's nonces | 131 transactions from one wallet, none stuck or replaced |
| 8 private bids at once (4 with holder proofs) | 8/8 placed through the relay, 40 s |
| 8 public bids | 8/8 placed |
| The keeper opens every bid from drand | 16/16 in 3.2 s |
| Every app knows whether its bid landed | 16 reported, 16 on chain |
| Holder bids stay holder bids | 4/4 |
| Settled and admitted to launch vault 2 | by the keeper's loop |
| The sale's books | 4,000,000 allocated of 4,000,000 sold, 0 wei of rounding |
| 8 apps finish their bids at once | 8/8 finished, 8/8 exactly their allocation as a note |
| 8 sales out of launch vault 2 at once | 8/8 landed, the trade fee reached the buyback |

**Refusals for a moved price.** When several people trade the same pool at once, the later trades meet a new price.
- **The rule:** a trade allows 1% of movement by default. Past that, the router refuses it (`OverInput`), or the relay
  refuses it before sending.
- **In this run:**
  - Three people buying $CLOAK at once moved Montra's pool about 0.6%.
  - Eight people selling a new token at once moved its pool about 10% per sale.
  - That made 15 refusals across the run.
- **Every refusal left the balance exactly as it was.** Each person tried again at the new price, as they would in the
  app, and every trade went through.

## What the runs found and fixed

- **A keeper nonce collision under concurrent sends.** The keeper's wallet now sends one at a time
  (`services/keeper/sendQueue.mjs`).
- **The relay sending a trade whose price had moved while it waited in line.** It now re-checks each call in its turn
  and refuses with a clear message instead of sending one that would revert and cost gas.
- **A stale shared read of the vault's history**, which made a split look missing. A read asked for while another runs
  now gets a fresh follow-up read (`gloamTree.update`). The exact-note step retries its sync.
- **Quotes on Montra's hooked pool.** The SDK read the dynamic-fee flag as the fee, so the private $CLOAK trade failed.
  It now quotes through exact-output iterations (`hookedQuote`).
- **A swap record left behind after a refused trade.**
  - What happened: the trade's note stayed in the balance, and a later bid spent it. "Finish" then tried to rescue a
    swap that never happened, and failed every time.
  - The fix: it now sees nothing reached that swap's escrow and closes the record (`finishSwap`).
- **anvil 1.5.1 deadlocks on a fork under many requests at once.** This is a tool problem, not a Cloak one: every
  thread was parked on a lock, and even `eth_chainId` went unanswered. The stress run hands anvil one request at a
  time. The 8 people still act at once, so Cloak's own concurrency is what's tested.

## Before mainnet

These runs are the rehearsal for the mainnet deploy. They don't replace it. Still needed:
- Bob's approval (D-05, D-08);
- Gloam listing $CLOAK in its vault;
- the outside audit of the premium auctions, router V5 and the new vaults.
