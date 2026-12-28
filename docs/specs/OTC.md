# Cloak OTC: spec

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status (Dec 13): **built and live on mainnet** since the post-quantum switch (Dec 12): the token list, sale factory, deal links and wanted posts, addresses in `deployments/elysium-mainnet.json`. The text below is the original draft, kept for the reasoning. It describes a new **OTC** page where anyone can sell a block of tokens, WL or GTD spots and (later) pre-market allocations in a sealed auction or a private deal, paid from a public wallet or a private balance. NFTs keep their own page (decision 2 below, Bob, Dec 4).

> **Bob's decisions, Dec 4:**
> 1. **Every auction on Cloak gives $CLOAK holders the premium boost** (D-18): token launches, new NFT drops,
>    auctions of existing NFTs, WL/GTD spot sales and every OTC sale. Holders of at least the threshold (1M $CLOAK,
>    a timelocked setting) bid 15% higher in the ranking and pay the clearing price ÷ 1.15 if they win, proven privately. Section 3.1.
> 2. **Two pages, not one.** **NFTs** stays its own page: create a new collection, or auction NFTs you already own.
>    **OTC** is a new page: blocks of tokens, WL and GTD spots (moved from the NFT page), deal links and wanted posts.
>    Section 8.

> **Sell the block without moving the chart.** Bids stay sealed until bidding closes, hidden even from the sequencer. Every winner pays one clearing price. Buyers and sellers can both stay private.

---

## 1. Why this is mostly built already

OTC is our existing escrow drop, made general. What we have today:

| What exists | What it already does | What OTC reuses |
|---|---|---|
| `CloakEscrowDrop` + factory | Moves a seller's NFTs into escrow in the creation transaction, runs a sealed auction (drand-timelocked bids, one clearing price, WL boost, fair tie draw), delivers to winners, returns unsold items | The whole auction core: commit, reveal, settle, tie numbering, claim, refunds, non-reveal penalty, fees |
| `CloakDrop` | New collections with GTD and WL phases | Stays as the "new mint" listing type |
| `CloakSpotBook` | Sells a partner's WL/GTD spots through a drop; winners name wallets, the partner reads the list | Stays as the "spots" listing type |
| `CloakGloamBids` | Sealed bids paid from a private balance, through a one-time bid account. Works on **any auction with Cloak's bid shape** (`commit`, `claim`) | Private bidding on every OTC sale for free, as long as OTC keeps that shape |
| Payment links / `CloakGloamReceive` | Links that carry money, one-time addresses | The model for private deal links |
| `.ely` names, keeper, relay, SDK, MCP | Reveals, settles, relays | Unchanged; the keeper learns one more contract |

**The one rule for the contracts:** every OTC sale keeps the `commit(commitment, sealedBid)` / `claim(id)` shape and the view surface `CloakDrop` and `CloakEscrowDrop` share. Then the site, the keeper, `CloakGloamBids` and the MCP read and bid on every sale type with one client.

---

## 2. What can be sold

Two kinds of item, and the difference matters.

**Enforced on chain.** The contract holds the item before bidding opens and hands it over in the same transaction that pays the seller. Nobody has to trust anybody.

**Promised off chain.** The item is a promise someone else keeps (a partner whitelisting a wallet, a project delivering tokens at launch). The contract can only hold the money, so these need extra protection: a partner's sign-off, a waiting period, or seller collateral.

### Phase 1 (launch with these)

| Item | Kind | Notes |
|---|---|---|
| **Token blocks** (ERC-20): Cloak launch tokens, ecosystem tokens, any ERC-20 | Enforced | The headline OTC product. Sold in lots, one clearing price per lot |
| **NFTs you already own** (ERC-721) | Enforced | Today's `CloakEscrowDrop`, unchanged |
| **New collection drops** | Enforced (minted) | Today's `CloakDrop` |
| **WL / GTD spots** | Promised | Today's `CloakSpotBook`, with the partner sign-off in section 6 |

### Phase 2

| Item | Kind | Notes |
|---|---|---|
| **ERC-1155 items**: editions, game items, passes | Enforced | Same as NFTs, with quantities per id |
| **Locked and vesting positions** (`CloakVesting` and others) | Enforced, if the lock lets its beneficiary be changed | A team selling a vesting allocation at a discount. Show the unlock schedule on the listing |
| **LP positions** (Uniswap v3/v4 position NFTs) | Enforced | They're ERC-721s; the listing reads and shows the position's range and value. Cloak launch pools themselves are locked forever and can't be sold |
| **Creator fee rights** (a launch's 80% fee share) | Enforced, if `CloakV4Hook` lets the creator change who receives fees | A creator sells future fee income for cash today. Needs a check of the hook |
| **`.ely` names** | Enforced, if names are NFTs | Premium names by sealed auction |

### Phase 3

| Item | Kind | Notes |
|---|---|---|
| **Pre-market allocations**: tokens or airdrops that don't exist yet | Promised, backed by seller collateral | See section 7. The riskiest type; build last |

### Never allowed

The listing form, the SDK and the keeper refuse these, and the team removes listings that slip through:
- social media, Discord or exchange **accounts and logins** (against those platforms' rules, and impossible to enforce);
- seed phrases, private keys or anything that hands over control of a wallet;
- contract ownership or admin roles of live protocols (it lets a buyer take over other people's money);
- tokenized stocks and other real-world assets outside a proper legal setup (xStocks stays its own product);
- stolen or sanctioned assets, and tokens that copy another project's name or ticker.

**Token rules for ERC-20 blocks:**
- The contract measures what actually arrived and refuses tokens that charge a fee on transfer, change balances on their own (rebasing) or can pause or block transfers.
- Listings show a badge: **Cloak launch**, **Listed by Cloak** (in the ecosystem vault) or **Unverified**. Unverified tokens get a warning with the contract address in full.

---

## 3. Ways to sell

**Two pages, one auction core.** A drop and an OTC block sale run the same sealed auction underneath, but people come
to them for different things, so they stay apart (decision 2):
- **NFTs:** create a new collection (GTD and WL phases, then the sealed auction), or auction NFTs you already own.
- **OTC:** blocks of tokens, WL and GTD spots, deal links and wanted posts.

On the OTC page every card says what is sold and how:
- **What:** Tokens · WL/GTD spots (Phase 1), more in Phase 2.
- **How:** **Sealed auction**, one-to-many: everyone sees the item, the amount and the countdown, and the bids stay
  sealed. Or **Deal link**, one-to-one at an agreed price. Or a **Wanted post**, buyer-led (below).

| Format | How it works | Best for |
|---|---|---|
| **Sealed auction** (exists) | Everyone bids sealed, bids open at close, winners pay one clearing price | Blocks with several buyers, NFTs, spots |
| **Deal link** (new) | A fixed price for one buyer: a named wallet or `.ely` name, or whoever holds the link's secret code. The seller's item waits in escrow until the buyer pays, or the link expires | A deal already agreed in DMs. The fastest thing to ship |
| **Wanted post** (new, Phase 1) | Buyer-led. Anyone posts "I want $250K of TOKEN, offers open for 24 hours" and locks the payment first. Holders answer with sealed offers that only that buyer can read, and the buyer accepts one. The seller deposits and the swap settles in one transaction. Market makers answering wanted posts at scale is the old "request for quote", so it no longer needs its own format | A holder finding a buyer for a bag without selling into the pool. Buyers with size |

**Wanted posts in detail:**
- **The buyer pays first.** The payment is locked when the post goes up, so a seller never deposits into a deal with
  an unfunded buyer. Offers are free to send.
- **Sealed offers.** Each offer is encrypted to a one-time public key the buyer's post carries, and goes through the
  relay. Not even Cloak can read it. It is not sealed only by our server, as on some OTC desks.
- **One offer, several posts.** A seller can answer several wanted posts for the same token at once. The first
  buyer to accept wins, and the seller's other offers close.
- **Split fills.** A seller holding more than one post wants can fill several posts in one go.
- **Demand board.** The page lists open wanted posts by token and size, so holders see where demand is building.
  Prices stay sealed.

Options on a sealed auction:
- **Hidden reserve.** The seller's minimum price is sealed to the same drand round as the bids, so buyers can't bid exactly at the floor. If no bid reaches it, everything goes back. "Size and price stay sealed."
- **Partial fills.** Token blocks sell in lots (for example 100 lots of 20,000 TOKEN), each bid asks for a number of lots, and the seller sets a minimum number of lots per bid.
- **WL boost**, as today: the seller's community bids with a boost.
- **Allocation gates:** only wallets that prove (privately, with `CloakFundsGate`) that they hold enough of something can bid.

---

### 3.1 Premium bids for $CLOAK holders, on every auction (decision 1)

Every sealed auction on Cloak has a **holder class**, the same as premium launches and drops already have
(`CloakAuctionPremium`, `CloakDropPremium`, `docs/token/PREMIUM-BIDS.md`):

- **Who:** a bidder who proves a private balance of at least the threshold in $CLOAK (1,000,000 today), through the
  sale's holder gate (`CloakFundsGate`, Gloam's funds circuit). The proof is made for that bid's one-time account
  and that sale only, and the same $CLOAK can't back two bids in one sale.
- **What they get:** the bid ranks `boost` higher (15% today) against public and WL bids, and a winner pays the
  clearing price less that boost, never under the floor. A holder who spends the proven $CLOAK before the bids open
  counts as a normal bidder.
- **The numbers** come from `CloakPremiumConfig` at each sale's birth: more for holders waits 3 days in public, less
  is instant (D-16).
- **Where:** in the shared auction core (`CloakOtcSale`, section 5.1), so every format has it from the first day:
  token blocks, WL/GTD spots, and anything added later. Deal links (one buyer at an agreed price) and wanted posts
  (the buyer chooses) aren't auctions, so the boost doesn't apply to them.
- **Holders with $CLOAK in a public wallet** move it into their private balance once (one click), then qualify for
  every premium sale. A public balance check would be easy to game (borrowed or passed-around tokens) and would show
  who bid.

What exists today and what this needs (testnet first, D-05):

| Auction | Premium today | To do |
|---|---|---|
| Token launches | Yes (`CloakPremiumFactory`, every new launch) | Nothing |
| New NFT drops | Yes (`CloakPremiumDropFactory`, every new drop) | Nothing |
| Auctions of existing NFTs | Yes on testnet (Dec 4): `CloakEscrowDropPremium`, factory `0x0d0fb64120ac78ec281b2a42b96e14ede628bc10`, every new one | Nothing |
| WL/GTD spot sales | **No** (`CloakSpotBook` only accepts drops from the first drop factory, fixed in its code) | Reviewed with OTC (Bob, Dec 4; selling spots is off the NFT page meanwhile): a spot book that accepts drops from an approved list of factories (adding one waits 3 days in public), with the premium drop factory on it |
| OTC sales | Not built | The holder class in `CloakOtcSale` from the start |

## 4. Privacy: what is hidden and what isn't

| | Phase 1 | Phase 2 |
|---|---|---|
| **Who the buyers are** | Hidden when they bid from a private balance (`CloakGloamBids`) | Same |
| **What each buyer bid** | Hidden until close (drand). After close, bids are public, as in drops | Same |
| **Who the seller is** | Visible (their wallet creates the sale) | Hidden: the seller lists from a private balance through a one-time **seller account**, the same pattern as `BidAccount` |
| **What is for sale and how much** | Visible (the escrow holds it in public) | Same: a public escrow shows its contents |
| **The seller's reserve** | Hidden until close, if they choose a hidden reserve | Same |
| **Where the proceeds go** | To the seller's wallet, or into their private balance through `finish` | Same |

Hiding the block size too needs settlement inside the vault (matched proofs, no public escrow). That's a different design and isn't in this spec.

**Honest limits, shown on the page:**
- A sealed auction with two bidders isn't very private: after close, everyone sees both bids. Private bidding hides who placed them, not what they were.
- A WL bid has to come from the listed wallet, so it can't come from a private balance (the same rule as drops today).
- NFTs can't go into a vault. A private buyer receives them in their one-time account and moves them out with `ownerCall` (as with private drop bids).
- Timing can link people: shielding exactly the amount of a bid right before placing it is easy to connect.

---

## 5. Contracts

### 5.1 `CloakOtcSale`: one auction core, several item types

Split `CloakEscrowDrop` into the auction core (commit, reveal, settle, ties, claim, refunds, fees, which stays exactly as tested) and a small **item adapter** that does three things: take the item in, check it's held, and deliver `n` units to a winner.

| Adapter | Take in | Deliver | Units |
|---|---|---|---|
| `ERC721Items` | the listed token ids (today's code) | one token id per slot (today's rotation) | tokens |
| `ERC20Lots` | `lots × lotSize`, measured by balance before and after | `n × lotSize` | lots |
| `ERC1155Items` (Phase 2) | ids and amounts | per slot | items |
| `SpotItems` | nothing (spots are a promise) | records the winner in `CloakSpotBook` | spots |

Either one contract with an adapter chosen at creation, or one contract per item type sharing a base contract. **Recommendation: one contract per type, sharing an abstract `CloakSealedAuction` base.** It keeps each deployed contract small, it's easy to review, and it doesn't put a delegate call in the path of every sale.

Changes to the core for OTC:
- **Payment in USDC as well as HYPE.** Today the escrow takes HYPE (`msg.value`). Add an ERC-20 payment option for USDC. `CloakGloamBids` needs to approve and pay ERC-20 deposits for this.
- **Hidden reserve.** The seller commits `hash(reserve, salt)` at creation plus a drand ciphertext. The keeper opens it with the bids. If the clearing price is below the reserve, the sale fails and everything goes back. If the reserve is never opened, the sale fails too (the seller can't use a hidden reserve to see the bids and then walk away more cheaply than if they'd set a public floor).
- **Bigger supply for tokens.** `MAX_SUPPLY = 500` exists because each NFT moves in its own transfer. A token block moves in one transfer, so `ERC20Lots` can allow far more lots (for example 10,000) without any gas problem.
- **No cancelling once there's a bid.** The seller can cancel and take the item back only before the first bid. Bidders can't be strung along.

### 5.2 `CloakDealLink`: fixed-price private deals

- `create(item, price, paymentAsset, buyer | codeHash, expiry)`: escrows the item. The buyer is a wallet, or anyone who can show the secret behind `codeHash`.
- `take(id, code?)`: pays the price and receives the item in one transaction.
- `cancel(id)`: the seller takes the item back if nobody has taken it; anyone can return it to the seller after `expiry`.
- The secret code can be stolen from a link someone leaked, so the page says to send links privately. A named buyer is safer when you know the wallet.
- Private side: a buyer takes the deal from a private balance through a one-time account (Gloam's escrow pattern, as in `CloakGloamBids`). A seller creates it from a private balance through a seller account (Phase 2).

### 5.3 Rules every format follows

- **Always a way out.** Before settlement, either side can cancel and take their deposit back: the seller before
  the first bid on an auction, as in 5.1. After a deadline, anyone can unwind a deal and return every deposit. This
  includes an auction whose settlement never ran, for example because the keeper was down. No deposit can be stuck
  because one party or Cloak disappeared.
- **Gasless deposits for token sellers.** The seller signs an EIP-2612 permit and an EIP-712 "fund" message, and the
  relay sends the deposit and pays its gas. The relay can only submit what was signed; it can't redirect anything.
  The seller can still send the deposit directly. This is also what lets a Phase 2 private seller account, which
  holds no gas money, deposit at all.

### 5.4 Fees

Today `launchFeeBps` (1.5%) comes off the seller's proceeds. Proposal, to be decided (section 9):

| Sale | Fee |
|---|---|
| Token blocks, NFTs, ERC-1155 | 1% of proceeds |
| WL / GTD spots, new drops | 1.5%, as today |
| Deal links | 0.5% (they're already agreed; we're the escrow) |
| Private bids | the relay stays free; Gloam's own 0.5% applies when value leaves their vault |

Fees come from `CloakConfig`, as today, so they can change later behind the same 3-day public delay as every other rule.

---

## 6. WL and GTD spots: the partner's sign-off

Spot sales move from the NFT page to the OTC page (decision 2), and become premium (section 3.1): the new spot book
accepts drops from an approved list of factories, starting with the premium drop factory, instead of the one factory
written into today's `CloakSpotBook`. Spot sales already live stay where they are and keep working.


**On every spot listing, in plain words:** "Cloak can't guarantee this whitelist. The partner delivers the spots,
not the contract." The sign-off below is a layer on top of that notice, not a guarantee.

Today a spot sale's payment goes to the seller when it settles, and buyers trust that the partner collection will whitelist the winners. Two additions, both in `CloakSpotBook`:

1. **The partner confirms the sale.** The partner collection's wallet (named at creation) calls `endorse(drop)` before bidding opens. The listing shows **Confirmed by partner** or **Not confirmed**.
2. **Proceeds wait for the whitelist.** For a confirmed sale, the seller's proceeds unlock when the partner calls `listed(drop)` after taking the list, or 7 days after the wallet deadline, whichever comes first. If the partner flags the sale (`dispute(drop)`) in that window, the proceeds go back to the winners. A partner that never acts can't hold the money forever.

GTD spots work the same way, with a guaranteed price instead of an auction. That's the GTD phase of `CloakDrop`, sold for a partner.

---

## 7. Pre-market allocations (Phase 3)

Selling tokens that don't exist yet (a points programme, an airdrop, a presale allocation) is common, and also where people get scammed most. Only offer it with **seller collateral**:

1. The seller lists "20,000 of PROJECT's token at TGE" and puts up collateral in HYPE or USDC, at least 100% of the expected price.
2. The sale runs as a normal sealed auction. The buyers' payment stays in escrow.
3. Cloak sets the real token address when it launches, behind `CloakConfig`'s public delay, so a seller can't pick a fake token.
4. The seller has until a deadline to deliver the tokens to the contract.
   - **Delivered:** buyers get the tokens; the seller gets the payment and their collateral back.
   - **Not delivered:** buyers get their payment back **plus** the seller's collateral.

This is the most complex type, and the most exposed legally. Build it last and get legal advice first.

---

## 8. The pages

Two pages (decision 2). Both show the holder boost on every auction card and bid form ("$CLOAK holders bid 15% higher").

**NFTs** (`/app/drops`, today's page, with WL/GTD spot selling moved out):
- **Create:** a new collection (GTD and WL phases, then the sealed auction), premium.
- **Auction NFTs you own:** today's escrow drop, premium once `CloakEscrowDropPremium` is live.
- Browse: new collections and auctions of existing NFTs. A sale page: phase, countdown, the bid form (wallet, private
  balance, or privately as a $CLOAK holder), the clearing price and allocations after close, claim.

**OTC** (`/app/otc`, new):
- **Browse** tabs: **All · Tokens · Spots · Deals · Wanted · Ending soon**. Each card shows the item, the amount, the
  floor (or "Hidden reserve"), the time left, the badge, and for tokens the **pool price** and the floor's discount or
  premium against it. Old spot-sale links on the NFT page redirect to the sale's page here.
- **Sell:**
  1. **What are you selling?** Tokens · WL/GTD spots.
  2. **How?** Sealed auction · Deal link.
  3. **Terms:** amount and lots, floor or hidden reserve, payment in HYPE or USDC, bidding window, WL list and boost,
     gate.
  4. **From where?** Public wallet · Private balance (Phase 2).
  5. Review: every fee in plain numbers, and what will be public.
- **A sale:** phase, countdown, the bid form (with "Pay privately" on by default when the user has a private balance,
  and the holder option), after close the clearing price and everyone's allocation, claim.

## 9. Decisions for the team

> **Bob's decisions, Dec 9:** fees as proposed in 5.4 (1% token blocks, 1.5% spots and drops, 0.5% deal links);
> HYPE only in the first release, USDC in the next; only Cloak launches and tokens listed in Cloak's ecosystem vault
> or Gloam's vault can be sold as blocks until the audit. Hidden reserve (6): explained, decision pending.

1. Fees per sale type (section 5.4).
2. USDC payment at launch, or HYPE only first?
3. Which tokens can be listed: anything with a warning, or only Cloak launches and ecosystem-listed tokens at first? (Recommendation: Cloak launches and listed tokens only until the audit.)
4. Bid caps for OTC. Today drops share the launch caps (100 HYPE per bid, 10,000 HYPE total on testnet). Token blocks will want higher caps, which means after the audit.
5. Does `CloakV4Hook` let a creator move their fee rights? Does `CloakVesting` let a beneficiary change? Each decides whether that item can be sold.
6. Whether hidden reserves are on by default.

---

## 9b. The contracts as designed (Dec 9, not deployed)

Built on `continuous-innovation`, tested with forge (`contracts/test/CloakOtc.t.sol`, 14 tests), **nothing deployed**.
Public floor first, hidden reserve later as an option (Bob, Dec 9).

| Contract | What it does |
|---|---|
| `CloakOtcTokenList` | Which tokens OTC may sell. Adding a token waits 3 days in public, removing is instant. Starts with Cloak launches and listed tokens only (decision 3) |
| `CloakOtcFees` (base) | One fee per factory: raising waits 3 days, lowering is instant, at most 3%. Each sale or deal keeps the fee it was born with |
| `CloakOtcTokenSale` + factory | The sealed auction of a token block in lots, CloakEscrowDropPremium's auction line for line (sealed bids, WL boost, $CLOAK holders' 15% premium, one clearing price, fair tie draw, penalty for bids never opened). Escrows `lots × lotSize` at creation and refuses a token that arrives short. Up to 10,000 lots. HYPE only. Cancel only before the first bid. A token that refuses delivery refunds the winner and returns the lots to the seller. 1% fee. Same bid surface as drops, so private bids (`CloakGloamBids`) and the keeper work unchanged |
| `CloakDealLink` | One buyer at an agreed price. A named wallet, or a code link: the code is a one-time key, and taking needs its signature over the deal and the taker's own address, so a `take` copied from the mempool is useless. Seller can take it back any time before it's taken, anyone after expiry (at most 30 days). 0.5% fee |

**Bob's decisions, Dec 9 (later):**
- **Gasless deposits stay on**, with limits so they can't be used to drain the keeper:
  - a sale must be worth at least 1 HYPE at the pool price (lots × lot size × pool price), checked by the keeper
    before it pays any gas;
  - one gasless deposit per seller address per day, and an hourly gas budget shared with the relay's;
  - the gas is taken back from the sale's proceeds when it settles (a sale that sells nothing costs the keeper one
    deposit, which the minimum and the daily limit keep small);
  - only tokens on `CloakOtcTokenList`, so nobody can list a worthless token to waste the keeper's gas.
- **Private sellers use a one-time seller account**, the same pattern as private bids (`CloakGloamBids`' bid
  accounts), not a new vault.

**Built and on testnet (Dec 9):** token sales (from a wallet, or gasless with the limits above), deal links, wanted
posts with sealed offers, private bids (through `CloakGloamBids`, unchanged), private seller accounts in the SDK, the
keeper's jobs (OTC sales open, settle and deliver in its drop loop, `POST /otc/sale` for gasless sales), the SDK
(`CloakOtc`), the MCP tools and the page (`/app/otc`). Addresses: `deployments/elysium-testnet-otc.json`. Live run:
`e2e-gloam/otc-live.mjs`, **passed Dec 9 on live testnet**: a sale created, a sealed bid from a fresh wallet opened
and settled by the testnet keeper's own loop, 400,000 tCLOAK delivered, 6 unsold lots back to the seller, a code deal
taken, a wanted post's sealed offer opened, accepted and filled.

**Fees:** a token sale's 1% is paid out when the keeper settles it. Deal links and wanted posts keep their 0.5% until
somebody calls `collectFees()`, which can only pay the buyback. The keeper calls it in the weekly buyback round, right
before the split (`services/keeper/otcFees.mjs`), when the fees are worth at least 5 times the gas.

Not built yet: USDC payment (next release), the hidden reserve (later, optional), the new WL/GTD spot book, and selling
from a private balance in the page (the SDK has the seller account; the page lists from a wallet for now).

## 10. Order of work

| Step | What ships |
|---|---|
| 0 | Premium where it's missing today (section 3.1), testnet first: `CloakEscrowDropPremium` and its factory, the second spot book on an approved factory list; the NFT page creates premium escrow auctions and spot sales move to the OTC page |
| 1 | Pull the auction core out of `CloakEscrowDrop` into `CloakSealedAuction`, **with the holder class built in** (section 3.1), with `CloakEscrowDrop`'s tests passing unchanged on top of it |
| 2 | `ERC20Lots` sale + factory, tests (fee-on-transfer, rebasing and pausable tokens refused, lots, partial fills, refunds), and private bids through `CloakGloamBids` on a fork |
| 3 | `CloakDealLink` (HYPE and USDC) and wanted posts (buyer pays first, offers encrypted to the post's key, first accept wins), gasless permit deposits through the relay, the unwind-after-deadline path on every format; tests |
| 4 | The page: rename, Tokens tab, merged Sell flow, deal pages. Keeper reveals and settles the new sales |
| 5 | SDK `CloakOtc` (with the check-before-you-send list) and MCP tools, the desk's `llms.txt`, referral share |
| 6 | Hidden reserve; partner sign-off for spots |
| 7 | External audit of the OTC contracts with the rest of Cloak's own contracts; then higher caps |
| 8 | Phase 2: ERC-1155, vesting, LP and fee rights, private seller accounts, market makers on wanted posts |
| 9 | Phase 3: pre-market with collateral |

**What stays the same:** `CloakDrop`, `CloakEscrowDrop` and `CloakSpotBook` sales already live keep working where they are (tagged Legacy once their premium versions replace them); the pages read them alongside the new sales.
