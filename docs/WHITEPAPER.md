# Cloak: how it's engineered

Cloak v2, live on Elysium mainnet (chain `99901`). This paper explains what Cloak does, how each part works, and why
it was built that way. Every number here is checked against `docs/RULES.md`, which has the full list of rules with the
contract each one lives in. Last revised Nov 29, 2026.


> **Post-quantum baseline (mainnet since Dec 12, testnet since Dec 11).** This paper was written for the contracts
> before the switch, and the mechanisms are unchanged. What the switch changed (`docs/POSTQUANTUM-MIGRATION.md`):
> every vault checks Gloam's post-quantum proofs (a spend too large for one transaction is written in parts through
> `GloamProofStage`), Cloak's vaults sit on Gloam's post-quantum vault, and the escrows take plain names (`CloakRouter`,
> `CloakBatcher`, `CloakBids`, `CloakReceive`). The mechanisms below are unchanged; holder gates and receipts stay on
> Gloam's Groth16 final keys.

## Contents

1. The problem
2. Design principles
3. Sealed-bid launches
4. The launch's market (Uniswap v4)
5. Private balances on Gloam
6. Private actions: swaps, batch rounds, bids, sends, links, receive addresses
7. Money in from other chains
8. Fees and revenue
9. Keys, roles and governance
10. The keeper and the relay
11. Running on free hosting
12. Testing and review
13. Engineering decisions, and why
14. Honest limits
15. Where things live

---

## 1. The problem

Elysium is Kinetiq's EVM chain on Hyperliquid's stack: fast blocks (about 0.1 to 0.3 s), gas paid in HYPE, and a
single sequencer that orders every transaction, first come, first served. Two things follow.

- **Launches turn into bot wars.** On a bonding curve or a first-come sale, whoever lands first gets the best price.
  With sub-second blocks a human can't compete, and the sequencer sees every transaction in plaintext.
- **Every trade is public.** A wallet's buys, sells and balance are visible to anyone, forever.

Cloak fixes both: **launches nobody can snipe, and trades nobody can trace.** Bids stay sealed until bidding closes,
hidden even from the sequencer, and every winner pays one price. After the launch, anyone can hold, buy, sell and send
the token from a private balance, with the wallet never appearing.

## 2. Design principles

- **Nobody can move users' money, Cloak included.** No function in any Cloak contract moves user funds. Notes leave a
  vault only with their owner's proof; auction money goes only to bidders, the creator and the fee recipient.
- **Use audited privacy, don't invent it.** Every proof is a Gloam proof on Gloam's circuits and final ceremony keys,
  checked by Gloam's verifiers. Cloak never changes them. Gloam's vault was audited by Kann.
- **One home per asset.** Each asset lives in exactly one vault, so there's never a question of where a balance is or
  a reason to move it between vaults.
- **Fair by construction, not by policy.** Ordering, priority fees and timing give no price advantage, because every
  winner pays the same price.
- **Loosening is slow and public, tightening is instant.** Any change that adds risk waits 3 days on chain in public;
  any change that removes risk takes effect at once.
- **Every exit stays open.** Withdrawals never close, even when something is paused. Every escrow has a timeout exit.
- **Upgrades sit next to the old.** New escrows are added beside old ones, which keep working. Balances never move.
- **Mainnet first.** Every new feature goes to mainnet, behind caps, rather than living only on testnet.
- **Budget zero.** Free hosting (Vercel, Render), so the code is built to be cheap to run (section 11).

## 3. Sealed-bid launches

`CloakFactory` creates a launch: the token (`CloakToken`), its auction (`CloakAuction`) and, if the creator keeps a
share, its vesting (`CloakVesting`).

```
 COMMIT ──────────▶ REVEAL ──────────▶ SETTLE ──────────▶ CLAIM
 hash + HYPE       anyone opens       one clearing      tokens + refund,
 + drand lock      a bid              price, pool       whenever you like
```

**Commit.** A bid is a hash of (auction, bidder, price tick, quantity, salt) plus a ciphertext of the same, locked to a
future **drand** round with timelock encryption (tlock). The bidder deposits HYPE with it.
- Before the round, nobody can read the bid: not other bidders, not the sequencer, not Cloak.
- **The deposit hides the size.** A bidder can lock more than the bid costs; the extra comes back at claim. The app
  rounds deposits up to 1, 2 or 5 × 10ⁿ, so a deposit shows only an order of magnitude.

**Reveal.** Once the drand round passes, its key is public, so **anyone** can decrypt every bid and call `reveal`. The
keeper does it for everyone, so a bidder can close the laptop after bidding. A reveal is checked against the hash, so
nobody can change a bid. The drand round must open after bidding closes and at least 30 s before the reveal window
ends; the window is 5 minutes to 7 days.

**Settle.** The contract walks the price ticks (1 to 256, `minPrice + t × tickSize`) from the top down until revealed
demand covers the sale. That tick is the **clearing price**. Everyone above it fills in full and pays the clearing
price, the clearing tick fills pro rata, and lower bids get everything back. If demand never covers the sale, everyone
fills at the lowest revealed tick.

**Claim.** Pull-based: bidders claim tokens and refunds, and the creator withdraws the raise, whenever they like.
Nothing expires. A recipient that can't take HYPE can't block anyone else.

**The rules around it:**
- **Unrevealed bids** lose the creator's penalty, at least 20% and at most 50% of the deposit, burned. This prices the
  one trick sealed bids allow today (W-03, priced by a 20% burn on unopened bids; a later auction version can close it with EIP-2537, section 14): a bidder with their own script can post a commitment beside a ciphertext that
  won't open, then decide after seeing every other bid whether to reveal. The launch page shows how many sealed bids
  the beacon couldn't open.
- **Launch floors:** the pool gets at least 50% of the net raise; a creator may set a minimum raise (Cloak requires
  none). A launch under its minimum, or with no revealed bid, fails: every deposit back in full, no fee, no pool.
- **Creator share:** at most 20% of the sale, its pool and the share together, always vesting linearly over at least 30 days.
- **The token:** fixed supply minted once, 18 decimals, no owner, no mint, no tax, no blacklist. Unsold tokens, and
  any pool reserve the pool didn't use, go to `0x…dEaD`.
- **Beta caps:** 100 HYPE per bid and 10,000 HYPE per launch until the audit.
- **Launch fee:** 1.5% of a successful raise (ceiling 3%), nothing if it fails.

Bids can also be paid from a private balance (`CloakGloamBids`, section 6), so the bidder's wallet never touches the
auction. NFT drops use the same sealed bids: `CloakDrop` sells a new collection, `CloakEscrowDrop` auctions NFTs that
already exist, and `CloakSpotBook` sells whitelist spots.

## 4. The launch's market (Uniswap v4)

At settlement, `CloakV4Hook` opens a native HYPE / token pool on Uniswap's official v4 PoolManager at **exactly the
clearing price**, so there's no first-block arbitrage.

- **Locked forever.** The pool's liquidity (the creator's pool share of the net raise, plus matching tokens) is one
  full-range position the hook holds for good. Nobody can pull it.
- **Anti-snipe fee.** The swap fee starts at 10% when the pool opens and falls to 0.3% over 5 minutes. Bots that race
  the listing pay the creator for it.
- **Fee split.** 80% of trading fees to the creator, 20% to Cloak's treasury (read live from the config, so moving the
  treasury never needs a new hook). If the treasury can't be read, the creator gets everything, so collecting never
  sticks.
- **A normal pool.** Wallets, trackers and aggregators see a standard Uniswap v4 pool, and the token trades anywhere.
  Private trades use the same pool (section 6).

`CloakV4Market` presents a launch's pool to Cloak's contracts and SDK as a market: native HYPE in and out, reserves and
a time-weighted price.

## 5. Private balances on Gloam

Cloak v1 had its own vaults and circuits. **v2 keeps none of them.** It runs on Gloam's shielded vault, the audited
privacy layer on Elysium, and adds what launches need around it.

**How a private balance works.** Money in a vault exists as notes: Poseidon commitments in a Merkle tree, readable only
by their owner. Spending a note means proving, in zero knowledge and on the user's device, that you own some note in
the tree, without saying which. Only the first deposit is public ("some wallet put 1 HYPE in the vault").

**Three vaults, one home per asset:**

| Vault | Run by | Holds |
|---|---|---|
| Gloam's main vault | Gloam | HYPE, USDC and the tokens Gloam lists (KNTQ) |
| `CloakLaunchVault` | Cloak | Cloak launch tokens. It's Gloam's vault code plus one function, `admitLaunch`, which admits a settled Cloak launch at once with fixed caps |
| `CloakEcosystemVault` | Cloak | Other projects' tokens Cloak lists |

- **Both Cloak vaults run on Gloam's engine, keys and verifiers,** deployed the way Gloam deploys theirs: under
  Gloam's `VaultOwnerGuard`, which can never swap a verifier. The launch pauser can stop admissions but can't touch
  funds.
- **The ecosystem vault's listing rules are fixed at deploy:** only the owner wallet lists, from a launchpad whose code
  Cloak vetted or a token vetted on its own; a plain native-HYPE v4 pool with no hook; at least 250 HYPE of liquidity
  in range (floor 100) and 50,000 HYPE of market cap (floor 10,000); caps of 0.1% of supply per deposit and 1% in total.
- **Caps.** Gloam's vault starts small (on Nov 13: HYPE 12 per deposit and 600 in total, USDC 500 and 25,000, KNTQ
  1,400 and 70,000). The app splits bigger deposits, trades and bids into parts that fit, so caps never limit what a
  user can do.
- **Notes are bearer notes.** Whoever holds a note's secret can spend it, so a payment can be spent back by its sender
  until the recipient's app sweeps it. The app sweeps on every open and shows the pending balance. Recipient-bound notes
  are on Gloam's roadmap.

## 6. Private actions

Every private action follows Gloam's escrow pattern: a note is spent to a one-time escrow address (CREATE2, bound by the
proof), the action runs, and the output comes back into a vault as a new note. Each escrow has no owner, no admin and
a timeout exit. A relayer sends the transaction and pays its gas, so the user's wallet never appears.

- **Private swaps (`CloakRouterV4`).** Buys and sells across the three vaults, through up to three Uniswap v4 pools
  with no hook or Cloak's hook: USDC to a launch token goes USDC → HYPE → token in one private swap. The router picks
  each asset's vault, so nobody can point a swap elsewhere. The swap's leftover is owed back to the trader as a note.
  `CloakLaunchSwapV4` is the single-pool venue on the launch vault.
- **Batch rounds (`CloakGloamBatcherV4`): hiding size.** An instant swap still shows its size on the public pool. In
  batch mode:
  - the amount is split into standard sizes (1, 2 or 5 × 10ⁿ) that everyone uses;
  - orders wait in a 60 s round, and buys and sells cross each other first at the round's time-weighted price, with
    only the net hitting the pool;
  - a round won't settle if the pool is more than 2% off the round's average, and one that can't settle is refundable
    after 10 minutes.
- **Private bids (`CloakGloamBids`).** Sealed bids paid from a private balance; winnings come back into the launch vault.
- **Private sends.** A transfer inside a vault to a `cloak:` address. Nobody sees who paid whom or how much.
- **Payment links.** A link's secret (and optional passcode, stretched with scrypt) opens a small private account; the
  sender pays it, and whoever opens the link sweeps it to a wallet or into their own private balance. Links can be
  split into shares or taken back.
- **Withdrawals in pieces.** A withdrawal can go out over time in different, ordinary-looking amounts. Each piece is
  proved up front (Gloam keeps every root valid) and the keeper sends it at its time; it can send or drop a piece,
  never change it.
- **Receive addresses (`CloakGloamReceive`).** A normal address anyone can pay, from a wallet or an exchange. The
  owner's app moves what arrives into the private balance through the relay. It's also where bridges deliver.
- **Proofs about a balance.** `CloakFundsGate` (allocation gates) and `CloakReceiptCheck` (receipts), with verifiers
  exported from Gloam's final keys.

## 7. Money in from other chains

Everything lands at one of the account's receive addresses on Elysium, never at the wallet.

- **Relay** (live, mainnet): a one-time deposit address on the source chain, or the connected wallet signing on its
  own chain, from 20 chains. Before anything is shown or signed, the SDK checks the source, the destination, that the
  recipient is exactly the receive address, and that any approval is exact. Cloak takes no fee on bridging.
- **Pay by card (Spicenet)**: live on mainnet. Spicenet's escrow on Elysium pays
  USDC to a fresh receive address, 10 to 500 USDC per payment. The page credits only what the Elysium receipt shows
  arrived, never the callback's number, and allows one deposit at a time so nothing gets lost between browsers.
- **The privacy cost**, said on the page: the bridge sees both ends, and amounts and timing can be matched.

## 8. Fees and revenue

| Source | Rate | Paid in |
|---|---|---|
| Successful launch | 1.5% of the raise | HYPE |
| Launch pool trading | 20% of the pool's fee (0.3%, more in the first 5 minutes) | HYPE and the token |
| Private sales out of Cloak's vaults | 0.5% of what the sale brings (`CloakTradeFee`, ceiling 1%) | HYPE or USDC |
| Private swaps out of Gloam's vault | 0.25% (`CloakBuyFee`, ceiling 1%) | what goes in, or the HYPE it brings |
| Gloam's 0.5% on value leaving their vault | half of it on Cloak's flow, from Gloam monthly | HYPE or USDC |

- **Cloak's vaults charge no withdrawal fee** on mainnet. Cloak's fee is taken in HYPE or USDC by the router and batch
  rounds instead, so Cloak never holds launch or outside tokens.
- **The relay is free for users.** Cloak pays the gas. What it costs and how to bring it down is in
  `docs/FEE-OPTIMIZATION.md`.
- **Revenue funds the $CLOAK buyback** (`CloakBuyback`, `docs/token/BUYBACK.md`): 40% to the treasury, 60% buying
  $CLOAK, of which 75% is burned. Live on testnet, on mainnet with the post-quantum switch. Until launch fees are
  pointed at it, they go to the treasury (`docs/token/CLOAK-TOKEN.md`, section 5).

## 9. Keys, roles and governance

**Four mainnet wallets, each with its own seed:**

| Wallet | Address | What it does |
|---|---|---|
| Owner | `0x430c0A8547674ac2Fc09ad55eaF71FaAfB6bDf16` | Owns the launch rules (`CloakConfig`) and the trade fee, controls both vault guards, is the launch pauser and the ecosystem approver. Holds only gas |
| Treasury | `0xBB5Df281F605B886C3a4E73ECD6560847719936b` | Receives every fee. Never signs for the protocol |
| Keeper | `0x4039F9dD5198108e417A6e568D53b4A8Fd0F5442` | The hot key on Render. Reveals, settles, relays. Holds no role; if it leaks, only its gas is at risk |
| Deployer | `0xBCB87773362387812532a1403d8F75D4E13F259d` | Used once on deploy day, handed every role to the owner, now empty |

Checked on chain on Nov 29: the owner holds every role with nothing pending, the treasury is set everywhere, and the
deployer holds nothing.

**How rules change:**
- Tightening (lower a fee or a cap, close deposits, pause) is instant.
- Loosening (raise a fee or a cap, a new verifier, a new launch factory, a new asset) is queued on chain, waits 3 days
  in public, and lapses if it isn't executed within 14 days.
- Ownership moves in two steps (transfer, then accept).
- The owner is one software wallet today; it moves to a 2-of-3 Safe, which then makes every change need two signers.

## 10. The keeper and the relay

One service (`services/keeper`) per network, replaceable by anyone (`node services/keeper/index.mjs`, every setting in
`render.yaml`).

- **What it does:** reveals bids once their drand round passes, settles launches and drops, admits settled launches to
  the launch vault, settles batch rounds, collects fees, sends queued withdrawal pieces, serves the vaults' leaf lists,
  and relays private actions.
- **What it can't do:** change, steal or redirect anything. Every field is bound by the proof. It can delay or refuse,
  and it sees the user's IP. Anyone may reveal or settle in its place, and racing it is harmless.
- **The relay follows Gloam's rules:** every call simulated, spends and roots checked before the gas estimate, a send
  record per spend with a lock held on an unknown outcome, and budget shares (new sends up to 80% of the hour's budget,
  memos up to 92%, exits and refunds all of it; one sender at most 60%). So the top of the budget is always there for
  getting money out. 20 relay requests per IP per minute.

## 11. Running on free hosting

Cloak runs on Vercel's and Render's free plans, so the code is built to use little bandwidth.

- **Private balances read only new blocks.** `GloamTree` keeps the Merkle tree between syncs; a sync with nothing new
  costs a few calls, flat as the chain grows. A batch is accepted only if it brings the tree to the vault's own leaf
  count, so a lagging node can't leave a gap.
- **One sync per refresh**, shared by every balance read.
- **Reloads and new devices skip history.** The sync state is saved on the device, sealed with the account's key; a new
  device starts from one download of the leaf list from the keeper (`GET /leaves`, with ETags).
- **The keeper sleeps when idle.** It pings itself only while it has work that can't wait for a visitor (a launch, an
  open round, a queued piece, a watched address, a recent relay). The next site visit wakes it.
- **A lighter hashing library.** The site points Gloam's `circomlibjs` import at a stand-in on `poseidon-lite`, tested
  identical on thousands of inputs, saving about 1 MB per unlock.
- **Log reads survive the RPC's 10,000-log cap** by splitting their range in halves.
- **Polling pauses in hidden tabs.** Backup RPCs with failover for the site and the keeper.

## 12. Testing and review

- **Contracts:** Foundry suites for `contracts/` (launches and drops), `contracts-gloam/` (vaults and escrows) and
  `contracts-v4/` (the hook and v4 venues, on the real PoolManager). CI runs all three weekly and on demand.
- **End to end:** the `e2e-gloam` parts run on anvil, on forks of testnet and mainnet, and live, with real proofs on
  Gloam's final keys, including the real site in a browser. The whole mainnet deploy was rehearsed on a fork of mainnet
  against Gloam's real vault (`part22-mainnet-fork.mjs`) before it ran.
- **SDK and MCP:** offline test suites (SDK 56, MCP 7 on Nov 29).
- **Reviews:** two outside reviews (Nov 6 to 8), an overnight stress test (Nov 8 to 9), an engineering review (Nov 10)
  and an audit of GLOAK (Nov 13). Every finding is fixed or decided; the log is in `SECURITY.md`.
- **Verified:** all 24 mainnet contracts are source-verified on the Elysium explorer, each matched byte for byte
  against Cloak's builds first.
- **Outside audit:** [Shieldara](https://shieldara.xyz) audited Cloak's own contracts and [Phage Security](https://phagesecurity.com) reviewed them (December 2026). The fixes are
  confirmed. Newer code is still being checked. Scope: `docs/AUDIT-SCOPE.md`.

## 13. Engineering decisions, and why

| Decision | Why |
|---|---|
| **Run on Gloam's vault instead of Cloak's own** (Nov 8 to 9) | A shared vault means a bigger anonymity set, and Gloam's circuits and keys are audited and final. Cloak v1's vaults and circuits were removed from v2 entirely |
| **Launch tokens in Cloak's own launch vault** | Gloam lists new assets through a 3-day timelock; a launch must trade privately the moment it settles. `admitLaunch` is the one addition to Gloam's code |
| **One home per asset, no graduation on mainnet** | Moving a token between vaults costs users a step and splits its anonymity set. Graduation returns after the beta, for tokens Gloam lists |
| **Uniswap v4 with a hook instead of Cloak's own pair** | The hook gives the anti-snipe fee, the fee split and locked liquidity, while the pool stays standard for wallets and trackers |
| **Cloak's own fixed WHYPE (`CloakWHYPE`)** | Elysium's WHYPE is an upgradeable proxy; the routers need one that can't change under them |
| **No withdrawal fee on Cloak's vaults; 0.25% on sales instead** (Nov 10) | Cloak never ends up holding launch or outside tokens, and buys aren't charged twice on top of Gloam's 0.5% |
| **0.5% on sales, and 0.25% on swaps out of Gloam's vault** (Dec 23) | A post-quantum proof costs far more gas than the ones it replaced, and Cloak pays it. Buys now pay a small fee on top of Gloam's 0.5%, which reverses the rule above |
| **No aggregator** | An aggregator sends arbitrary calldata with users' money in it, the hardest escrow to make safe. Up to three v4 pools covers the pairs that matter; a small venue per DEX can be added |
| **Batch rounds refuse rather than clamp** outside their price band | A round that can't settle at a fair price refunds; it never settles at a bad one |
| **Clamp a top-up on an order's escrow** (R-01) | Before, anyone could send 1 wei to an order's escrow and lock it for good. Now the extra is the sender's loss |
| **Minimum no-reveal penalty 20%, burned** (W-03) | Prices the option to withhold a bid that won't open, without rewarding anyone for it |
| **Reveal window 5 minutes to 7 days** (W-08) | Long enough for the keeper and drand, short enough that money isn't locked for years |
| **Deadlines from the chain's clock** | A device whose clock ran behind had every swap refused as expired |
| **Accept W-01 for the beta** | One wallet with about 10,000 HYPE can fill a launch's cap at the minimum price. It pays at least the creator's floor, and it disappears when the caps lift after the audit |
| **One owner wallet at launch, a Safe next** | There was one person to sign. Timelocks limit what a stolen key can do; the Safe removes the single point |
| **Cloak's own test vault on testnet** (Nov 13) | Gloam has no vault on Elysium testnet. Cloak runs an unmodified copy of Gloam's open-source vault, testnet only, never labelled as Gloam's |
| **The keeper pings itself only while it has work** | A cron ping would burn the free plan's minutes and keep it awake for nothing |
| **Mainnet first, behind caps** | Testnet-only features never get real users; caps limit the risk instead |

## 14. Honest limits

- **Hidden:** who traded, what each account holds, which trades belong together, and in batch mode each trader's size.
  Private sends hide the amount.
- **Visible:** an instant trade's size and direction on the public pool, a batch round's net, and the amounts of
  deposits and withdrawals.
- **Batch privacy needs company.** Alone in a round, your orders add up to your trade.
- **Timing can link you.** Shielding 1 HYPE and buying with exactly 1 HYPE right after is easy to connect.
- **The relay** can refuse or delay a call and sees your IP. It can't change anything. Anyone can run one.
- **Sealed bids rely on drand.** A threshold of its members colluding could open bids early. Proving on chain that a
  sealed bid opens to its commitment needs BLS12-381 (EIP-2537), which Elysium has (checked Nov 29); a later auction
  version can use it (W-03, `SECURITY.md`).
- **The sequencer** can delay or reorder transactions, and has a theoretical say in the NFT drops' tie draw (E-1, Low, accepted;
  a later drop factory can seed it from drand).
- **Newest code not audited yet.** Shieldara audited Cloak's own contracts and confirmed the fixes, and Phage Security
  reviewed them. The caps stay on until the contracts marked pending on `/security` are checked too.

## 15. Where things live

| Path | What |
|---|---|
| `contracts/` | Launches and drops: `CloakConfig`, `CloakFactory`, `CloakAuction`, `CloakToken`, `CloakVesting`, `CloakDrop`, `CloakEscrowDrop`, `CloakSpotBook` |
| `contracts-v4/` | `CloakV4Hook`, `CloakV4Market`, the v4 venues, and the GLOAK experiment |
| `contracts-gloam/` | Cloak's contracts around Gloam's vault: the launch and ecosystem vaults, router, trade fee, batcher, bids, receive, gates |
| `vendor/gloam/` | Gloam's repository, pinned. Never edited |
| `packages/sdk/` | `@cloakely/sdk`: launches (`Cloak`) and private balances (`GloamPrivate`) |
| `packages/mcp/` | `@cloakely/mcp`: an MCP server so AI agents can launch, bid and trade privately |
| `services/keeper/` | The keeper and relay |
| `apps/web/` | The site (Vite and React) |
| `e2e-gloam/` | End-to-end runs and the deploy scripts |
| `deployments/` | Every deployment record, mainnet and testnet |

Related reading: `docs/RULES.md` (every rule and number), `docs/GLOAK-EXPERIMENT.md` (the private-only token),
`docs/CLOAK.md` ($CLOAK), `SECURITY.md`, `docs/AUDIT-SCOPE.md` and `docs/ROADMAP.md`.
