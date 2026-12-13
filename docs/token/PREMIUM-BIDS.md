# Premium bids for $CLOAK holders: specification

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status: **live on mainnet** since the post-quantum switch (Dec 12, `CloakPremiumConfig` `0x2d12…d69b`), and on testnet. Decision: D-02 (15% boost for holders of at least 1,000,000 $CLOAK, proven privately, on token launches and NFT
drops; contracts cap the boost at 30%; every delicate number behind a 3-day public timelock).

## 1. What a holder gets

A holder's bid **ranks as if it were 15% higher, and pays the clearing price ÷ 1.15** (about 13% less):

- it ranks as `price × 1.15`;
- if it wins, it pays `clearing price ÷ 1.15`, never less than the creator's floor.

Everyone else's bid works exactly as before.

## 2. How a holder proves it, privately

Nobody shows a wallet or a balance. The bid comes from a private bid account (the one-time account Cloak's private
bids already use), and that account proves it holds at least the threshold:

1. When a premium sale is created, it opens its own gate in `CloakFundsGate` (already on mainnet): $CLOAK, the
   threshold copied from `CloakPremiumConfig`, closing **one second before bidding closes**.
2. The holder makes a funds proof (Gloam's circuit, final keys) that up to four of its unspent $CLOAK notes hold at
   least the threshold, **made for that bid account and that sale only**. Anyone may send it (the relay does). The
   same notes can't qualify a second account in the same sale.
3. The account bids with `commitHolder`. It's refused unless the account is in the gate with its notes unspent.
4. When the bid is opened (after bidding closes), the sale confirms the holding for good. If the notes were spent in
   the meantime, the bid **counts as a public bid**: no boost, nothing lost.

What it shows: that some bid account holds at least the threshold, never how much or whose. Like every funds proof, it
shows the notes' nullifiers, so a watcher sees when those notes are later spent.

**Lending.** A holder could make a proof for someone else's bid account. Each 1M $CLOAK can back only one account per
sale, so lending can't multiply the boost. That's accepted.

## 3. The settings: `CloakPremiumConfig`

Code: `contracts/src/CloakPremiumConfig.sol`. Tests: `contracts/test/CloakDropPremium.t.sol` (`CloakPremiumConfigTest`).

| | |
|---|---|
| `boostBps` | the boost, 1,500 (15%) at launch; 0 turns premium off; at most 3,000 (30%) |
| `threshold` | the $CLOAK a bid account must hold, 1,000,000 at launch |
| `token`, `gate` | $CLOAK and `CloakFundsGate`, fixed at deploy |
| Owner | Cloak's owner wallet (two-step handover) |

**One rule for changes:** anything that gives holders **less** (a lower boost, a higher threshold, premium off) applies
**at once** (`tighten`). Anything that gives them **more** (a higher boost, a lower threshold) is **queued and waits 3
days in public** (`queue`, then anyone calls `applyQueued`). Tightening clears a queued change.

Every sale copies the settings when it's created, so a change never touches a sale already running.

## 4. NFT drops: `CloakDropPremium`

Code: `contracts/src/CloakDropPremium.sol` (`CloakDropPremium` and `CloakPremiumDropFactory`). It's `CloakDrop` line
for line plus the holder class, so reviewing it means diffing the two files (about 55 lines each way).

- A third kind of bid next to public and WL: **holder**, with its own demand per price level (`demandHolder`).
- `commit(...)` is unchanged, so the app's existing drop bids and Cloak's private bids work as they are.
  `commitHolder(commitment, sealedBid)` places a holder bid.
- Settlement walks the public, WL and holder levels together from the highest score down. Ties at the clearing score
  are drawn by the same lottery.
- A holder winner pays `holderUnitPrice()`: clearing ÷ (1 + holder boost), never under the floor. WL and public
  winners pay as before.
- `HolderBid(id, confirmed)` is emitted when a holder bid is opened.

Tested (11): the drop opens its own gate with the right token, threshold and close; only holders bid as holders; a
holder outranks and pays less; never under the floor; a spent holder counts as public; the first second of reveals
confirms; public, WL and holder bids ranked together; claims and books balance; premium off; later changes don't touch a
live drop; the existing `commit` still works. The proof itself is Gloam's circuit, already tested with
`CloakFundsGate` in `contracts-gloam`; these tests use a stand-in gate with the same rules.

## 5. Token launches: `CloakAuctionPremium` and `CloakPremiumFactory`

Code: `contracts/src/CloakAuctionPremium.sol` and `contracts/src/CloakPremiumFactory.sol`. They're `CloakAuction` and
`CloakFactory` plus the holder class; review them by diffing against those files. `Params` is unchanged, so
`CloakV4Hook` and the seeders take the premium auction as they are.

- `commit(...)` is unchanged; `commitHolder(commitment, sealedBid)` places a holder bid (same gate and confirm rules as
  drops).
- Public and holder bids have their own demand per price level (`demand`, `demandHolder`). Settlement walks both
  together by score from the highest down. Above the clearing score bids fill; at it they share pro rata, as before.
- **Prices.** Per token, public winners pay `clearingScore ÷ 10,000` and holder winners pay
  `clearingScore ÷ (10,000 + boost)`, never under the creator's minimum price (`costAtClearing`). Every winner pays at
  most its own bid's price (fuzzed).
- **The pool** opens at the public price, or at the holders' price if only holders won (`clearingPrice`).
- **The raise** is what was actually paid: public tokens at the public price plus holder tokens at the holders'
  (`soldPublic`, `soldHolder`). The holders' discount comes out of the creator's proceeds; the launch fee and the
  pool's share are taken from what was really raised.
- **A new launch stack.** `CloakV4Hook` names one launch factory, once, so premium launches need a new hook deployment
  (same code) pointed at `CloakPremiumFactory`. Old launches keep their factory and hook. The site, keeper and SDK read
  the new factory alongside the old one.

Tested (7): with no holder bids it's exactly `CloakAuction` (fuzzed side by side, 5,000 runs: clearing, sold, raise,
proceeds, fee, and every bid's tokens, refund and penalty); a holder outranks a higher public bid and pays clearing ÷
1.15; never under the minimum, and the pool opens at the holders' price when only holders won; a spent holder bids as
the public; only holders bid as holders; premium off; and mixed bids fuzzed (5,000 runs): every claim succeeds, every
winner pays at most its own price, what's paid covers the raise, and proceeds, fee and dust sweep all go through.

### End to end on the real hook and gate

`contracts-v4/test/CloakPremiumV4.t.sol` (3): on the real Uniswap v4 PoolManager and `CloakV4Hook`, with the real
`CloakFundsGate` (only Gloam's proof check stubbed), a premium launch opens its own gate, a holder proves into it,
outranks a public bid and pays clearing ÷ 1.15, and the hook opens the pool at the public price, unchanged; a holder
whose notes are spent before opening loses the boost; one set of notes can't back two bid accounts.

### Found Dec 3: the launch vault trusts one factory

`CloakLaunchVault` admits a launch's token into private balances the moment the launch settles, **but only for the
launch factory it was built with** (`factory`, immutable). A launch from `CloakPremiumFactory` would settle, open its
pool and pay out as designed, but its token wouldn't get private balances or private trading on its own: that would
take a 3-day vault listing per token (and the router recognizes launch tokens by that admission).

Options (decided Dec 3: option 1, as a small release with router V5, `docs/specs/VAULTS-AND-ROUTER.md` section 3.3):

1. **Premium launches ship with router V5:** a new launch vault that
   admits launches from a list of factories, with the router and escrows that point at it. Recommended.
2. Deploy premium launches now, public trading only, private trading added per token after 3 days.
3. Test the auction mechanics on testnet now (they don't depend on the vault), and decide 1 or 2 before mainnet.

Premium **drops** don't depend on the launch vault (NFTs), so they can go to testnet as they are.

### Premium drops end to end (Dec 3)

- **SDK.** `CloakDrops` takes the premium drop factory as a sixth argument and lists its drops with the others;
  `create({ premium: true })` makes one; `get()` returns `holder` (gate, gate id, boost, threshold, and the holder price
  once settled); `bidAsHolder()` places a holder bid from a wallet already in the gate. A premium drop's bids carry the
  holder flag, so `bids()` and `revealAll()` read them with the premium ABI (`isPremium()`). For private bids,
  `gloamHolderDropBid()` (core) and `GloamPrivate.bidDropPrivately({ holder: true })` (the app's account): the one-time
  bid account enters the drop's holder gate with a funds proof from the private $CLOAK, sent by the relay, then places
  `commitHolder`. A `dropBid` record finishes it after settlement: the bid account claims, sends each NFT to the wallet
  named at bid time (a vault holds no NFTs), and the HYPE refund comes back as a note.
- **Keeper and MCP.** Both read `premiumDropFactory` (SDK deployments, or `PREMIUM_DROP_FACTORY` for the keeper) and
  open, settle and claim premium drops like any other.
- **App.** A premium drop shows the holder boost, a "Privately as a $CLOAK holder" choice in the bid box (the NFT wallet
  kept in this browser), the holder price once settled, and a button to finish this browser's private bids.
- **End to end** (`e2e-gloam/part24-premium-drop.mjs`, a fork of testnet, 20 checks, about 4 minutes): the premium
  config and drop factory over the live drops config and the real tCLOAK; a Gloam stack with tCLOAK listed and a
  `CloakFundsGate` on Gloam's final funds key. Alice holds 1.5M tCLOAK privately and bids 2 at 0.02 HYPE as a holder
  through `bidDropPrivately` with a real funds proof (sent by the relay); Bob bids 2 at 0.022 publicly; 3 for sale. A
  wallet outside the gate is refused. Alice's bid ranks as 0.023 and wins both, Bob fills the last; Alice pays
  0.01913 HYPE each (0.022 ÷ 1.15). `finishPending` claims, sends both NFTs to her named wallet and returns the refund
  as a note; her tCLOAK never moves.

### Every auction of existing NFTs is premium (Dec 4, testnet, D-19)

`CloakEscrowDropPremium` (`contracts/src/CloakEscrowDropPremium.sol`) is `CloakEscrowDrop` plus `CloakDropPremium`'s
holder class, line for line; its factory `CloakPremiumEscrowDropFactory` is on testnet at `0x0d0fb64120ac78ec281b2a42b96e14ede628bc10`. The NFT page's
"Auction NFTs you own" makes every new one there. 15 tests, among them a side-by-side fuzz against `CloakEscrowDrop`
with no holders (same clearing score, sales and allocations). End to end on a fork of testnet with real proofs:
`e2e-gloam/part29-premium-escrow.mjs`. It also found and fixed a bug older than premium: a private bid that won an
auction of existing NFTs never sent them on (the app looked for the tokens on the auction instead of the collection).

### Every new NFT drop is premium (Dec 4, testnet)

The drop create page makes new NFT drops on the premium drop factory (`create({ premium })`), like launches. WL spot
sales stay on the drop factory, because `CloakSpotBook` only accepts that factory's drops; auctions of existing NFTs
(escrow drops) have no premium version. The MCP server's `create_launch` makes premium launches too.

### Premium launches end to end (Dec 4)

Router V5's stack (Dec 4) put the premium factory and its hook on testnet, with launch vault 2 admitting their tokens.

- **Every new launch is premium** (D-18): the create page makes launches on `CloakPremiumFactory`. The SDK's `Cloak`
  takes it as a fifth argument, lists its launches first, and reads them with the premium ABI where the bid differs
  (`isPremium`, `readBid`); `holderTerms` gives the boost, threshold and gate; `bidAsHolder` bids from a wallet in the
  gate.
- **Private holder bids** from the launch page: `GloamPrivate.bidPrivately({ holder: true })`. The bid account enters
  the gate with a funds proof from the private $CLOAK (sent by the relay), then places `commitHolder`. A holder bid is
  one bid paid from one HYPE note: the gate never lets the same notes back two accounts in one sale, so it can't be
  split the way a plain private bid is.
- **Found Dec 4: the first `CloakGloamBids` can't bring premium tokens back.** Its `finish` deposits into the one vault
  it was built with (launch vault 1), and premium launches are admitted to launch vault 2. The fix is the same
  contract deployed a second time, on launch vault 2 (`0x629ef526b0844c541940161d333ea1d85aa41156`, Dec 4), which the SDK uses for
  premium launches (`premiumBids`). No contract change. Moving the tokens out and back in publicly would have linked
  the bidder to the bid, so that was not an option.
- **Keeper:** lists premium launches (opens and settles them like any other) and admits each settled one to launch
  vault 2 (`gloamLoop`, `admitLaunches2`). The trade page lists launch vault 2's tokens, traded through router V5.
- **End to end** (`e2e-gloam/part28-premium-launch.mjs` (retired, `e2e-gloam/RETIRED.md`), a fork of testnet, real proofs): tCLOAK's queued listing made
  due on the fork (its timelock entry moved, so drand's real time still opens the bids), a premium launch through the
  SDK, Alice's private holder bid of 600,000 at 10 units against Bob's public 600,000 at 11 (1,000,000 for sale):
  Alice's ranks as 11.5 and fills in full, Bob fills the rest, Alice pays 0.005739 HYPE (11 units x 600,000 / 1.15).
  The keeper's code opens, settles and admits; Alice's app brings 600,000 back as a note in launch vault 2 and the
  refund as HYPE; she sells half and buys some back through router V5. Her tCLOAK never moves.

## 6. Before mainnet

- End-to-end on testnet with real funds proofs through the relay (`docs/token/TESTNET.md`). Drops: done on a fork of
  testnet (part 24). On testnet itself it waits for tCLOAK's listing in the test vault, which the live funds gate reads.
- [x] The keeper opens holder bids like any other (reveal is unchanged).
- [x] The app: a "Bid as a $CLOAK holder" option that makes the proof and uses `commitHolder` (drops; launches follow
  the premium launch deploy).
- the access review (kept privately) covers these contracts.
