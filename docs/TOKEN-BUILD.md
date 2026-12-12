# $CLOAK build: what's done and what's left

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Internal, on `cloak-token`. Nothing here is deployed. **Everything below waits for $CLOAK to be in Gloam's vault**
(their public 3-day listing timelock), so it all switches on together, "soon", with no public date.

Every decision is logged, numbered and dated, in the decision log (kept privately, with Bob); the specs and deployments are indexed in
`docs/token/README.md`.

Decisions (Bob, Dec 2): the ecosystem reserve is the treasury; all revenue goes to `CloakBuyback` first; testnet first
for everything (buyback and governance included); every contract, deployment and decision documented for reference.

Decisions (Bob, Nov 30):
- Utilities in this order: 1) private governance, 2) premium sealed bids, 3) GTD and whitelist holder lists for NFT
  drops (later, once its rules are proven).
- Premium bids: **15% boost for holders of at least 1,000,000 $CLOAK**, on token launches and NFT drops. A boosted bid
  ranks as price × 1.15 and pays clearing ÷ 1.15. The contracts cap the boost at 30%.
- Holders prove it **privately**: a zero-knowledge proof of holding at least the threshold in Gloam's vault
  (the `CloakFundsGate` approach), bound to the bid. No public snapshots.
- Every delicate number (boost, threshold, governance deposits and periods) is changeable only after a **public
  3-day timelock**, and can follow a governance vote.
- Burns: the token's own `burn()` first (lowers total supply), the dead address as the fallback.
- Contract changes are fine at today's low volume: launches and drops can move to new contract versions.

## Done (tested, not deployed)

- [x] **`CloakGovernor`** (`contracts-gloam/src/CloakGovernor.sol`): private conviction voting from private balances
  only. Spec: `docs/GOVERNANCE.md`. 28 unit and fuzz tests, 4 invariants over 25,600 random calls each.
- [x] **`CloakRouterV4Montra`** (`contracts-gloam/src/CloakRouterV4Montra.sol`): private swaps through $CLOAK's own
  Montra pool. Fork-tested on mainnet with Montra's real hook: buy, sell, USDC → HYPE → token in one swap.
- [x] **`CloakBurner`** (`contracts-gloam/src/CloakBurner.sol`): no owner; nothing leaves except by burning. `burn()`
  for anyone burns the whole balance with the token's `burn()`, and whatever that doesn't remove goes to the dead
  address. It counts as burned from supply only what the supply and its balance both show went away, and keeps the
  totals (`burnedFromSupply`, `sentToDead`, `rounds`) for the token page. Any source just sends $CLOAK to it.
  11 tests (a token with and without `burn`, a `burn` that does nothing, half, or moves instead of burning, no return
  value, a failed transfer, re-entry, fuzzed rounds).
- [x] `CloakGovernor`'s burned deposits go to `CloakBurner` (constructor takes the burner), and `circulating()` leaves
  out what waits in the burner. The invariant run now burns at random too: what reached the burner equals what's
  waiting there plus what it burned, and the supply fell by exactly what it burned.
- [x] `TestCloak` (`contracts-gloam/src/TestToken.sol`): the test $CLOAK. Capped at 1,000,000,000 like mainnet, half to
  the deployer, the rest from a faucet (100,000 a day per address); anyone burns their own.
- [x] **`CloakBuyback`** (`contracts-gloam/src/CloakBuyback.sol`, spec `docs/token/BUYBACK.md`): all revenue lands
  here first. 40% of HYPE to the treasury, 60% buys $CLOAK in its pool in small pieces (per-buy, per-day and depth
  limits, a gap between buys, within 1% of the median of 30 minutes of samples); 75% of each buy to `CloakBurner`,
  25% to the treasury. Other tokens: 40% to the treasury, 60% sold for HYPE by the keeper (HYPE can only come back).
  No owner. Tested on the real v4 PoolManager (`contracts-v4/test/CloakBuyback.t.sol`).
- [x] All existing suites still pass: `contracts` 128, `contracts-v4` 267 (+5 Montra fork tests). Dec 2: `contracts-gloam` 175
  (171 plus the governor's 4 invariants over 25,600 calls each), `CloakBuybackTest` 20 on the real v4 PoolManager.

## To build

**Contracts**
- [x] **Holder proof**: `CloakFundsGate` itself (already on mainnet). Each premium sale opens its own gate for $CLOAK
  at the threshold, closing a second before bidding closes; the proof is made for the bid account and that sale only,
  and the same notes can't back two accounts in one sale. Spec: `docs/token/PREMIUM-BIDS.md`.
- [x] **Timelocked settings**: `CloakPremiumConfig` (`contracts/src/CloakPremiumConfig.sol`). Less for holders at once,
  more after 3 days in public; sales copy the numbers at birth. 6 tests.
- [x] **Premium bids for NFT drops**: `CloakDropPremium` and its factory (`contracts/src/CloakDropPremium.sol`),
  CloakDrop plus a holder class. 11 tests.
- [x] **Premium sealed bids for token launches**: `CloakAuctionPremium` and `CloakPremiumFactory`, CloakAuction plus
  a holder class; identical to CloakAuction with no holder bids (fuzzed side by side), books balance with them
  (fuzzed). 7 tests; the `contracts` suite is 152. Needs a new `CloakV4Hook` deployment pointed at the new factory.
- [x] **App, SDK and keeper for premium drops** (Dec 3): "Privately as a $CLOAK holder" on the drop page (the funds
  proof for the bid account, then `commitHolder`), the premium drop factory read next to the others, private drop bids
  finished after settlement (NFTs to a named wallet, refund back as a note). End to end on a fork of testnet with real
  funds proofs: `e2e-gloam/part24-premium-drop.mjs`. Details: `docs/token/PREMIUM-BIDS.md` section 5.
- [x] **Premium launches end to end** (Dec 4, D-18): new launches are made on `CloakPremiumFactory` (the create page,
  `Cloak.createLaunch({ premium })`); the SDK lists and reads them (`isPremium`, `readBid`, `holderTerms`,
  `bidAsHolder`); a private holder bid from the launch page (`GloamPrivate.bidPrivately({ holder })`, one bid account,
  one note); the keeper opens, settles and admits them to launch vault 2; won tokens come back there through a second
  `CloakGloamBids` bound to launch vault 2 (`0x629ef526b0844c541940161d333ea1d85aa41156`, deployed Dec 4); the trade
  page lists launch vault 2's tokens. End to end on a fork of testnet: `e2e-gloam/part28-premium-launch.mjs` (retired, `e2e-gloam/RETIRED.md`).

**App and SDK**
- [x] One $CLOAK entry per network in the SDK (`deployments[chain].cloak`). The test $CLOAK is listed in Cloak's test
  vault (executed Dec 6, `0x3318e2f6…`).
- [x] **$CLOAK in payment links, private sends and private balances** (Dec 3). `CLOAK` is a link token (claim and
  request links; a request for a token the app doesn't know is refused, never read as HYPE). The app adds $CLOAK as a
  private asset the moment a vault lists it, read from the chain (`apps/web/src/cloakAsset.ts`), so testnet turns on
  by itself when the listing executes. On testnet its plain HYPE pool also makes it tradeable privately through the
  current router. End to end on a fork of testnet with the real listing executed: `e2e-gloam/part25-cloak-asset.mjs`
  (hold, send, a request link, a claim link to a wallet, buy and sell privately: 9 checks). Mainnet: off until a vault
  lists $CLOAK.
- [x] **Router V5** (Dec 3, `docs/specs/VAULTS-AND-ROUTER.md` section 7), in place of `CloakRouterV4Montra`, which won't be
  deployed: `CloakRouterV5`, `CloakRouterSettings` (Montra's hook is a setting, not code), `CloakLaunchVault2` (premium
  launches go private), `CloakEcosystemVault2`, `CloakQuoterV5`, and the SDK route finder (`core/routerV5.ts`). Tested on
  a mainnet fork through $CLOAK's own Montra pool. **Deployed on testnet Dec 4** (`deployments/elysium-testnet-router-v5.json`,
  0.0039 HYPE, every setting read back; the SDK's testnet entry `gloam.v5`, rows on /security).
- [x] **Private trades through router V5 on testnet** (Dec 4). `GloamPrivate` takes `routerV5` (and opens launch vault 2
  and ecosystem vault 2 as accounts); every trade then goes through it, from the vault the router names for each asset.
  The testnet app uses it, and the keeper's relay takes it (`GLOAM_ESCROWS` and `GLOAM_EXTRA_VAULTS` in render.yaml).
  End to end on a fork of testnet against the live router, through the relay (`e2e-gloam/part27-router-v5-live.mjs`,
  11 checks): HYPE to a v2 launch token and back, HYPE to tCLOAK and back, a launch token to tCLOAK in one swap.
- [ ] $CLOAK through Montra's pool on mainnet: needs router V5 on mainnet (D-08: after testnet battle-testing and Bob's
  sign-off).
- [x] SDK calls for governance (`packages/sdk/src/core/gloamGovern.ts`): propose, decision deposit, vote, revote,
  remove, release, position, proposals, and the anyone-calls (finish, expire, advance, collectHolderRewards). A test
  checks every call against the compiled contract's ABI. End to end with real proofs and the relay: on testnet.
- [x] $CLOAK's mainnet entry in the SDK (`deployments[99901].cloak`: token, Montra pool, supply), kept out of the
  tradeable assets until `CloakRouterV4Montra` and Gloam's listing exist.
- [x] SDK calls for the holder proof: `joinFundsGate`, `gloamHolderBid` (launches and drops), `proveReceipt`.
- [x] The governance page (`apps/web/src/pages/Govern.tsx`, `/app/govern`, under "$CLOAK" in the menu): "Coming
  soon" until the governor is in the SDK's record for the network; then proposals, private votes with a lock picker,
  decision deposits, proposing, and "Your locks" (take back, bring back). Live use is checked on testnet.
- [x] **`/token` page** (`apps/web/src/pages/token`; Bob reviews before mainnet), in the spirit of gloam.trade/token: $CLOAK's contract and supply, total burned, the
  burn button (`CloakBurner`), every buyback and burn round with its transaction, revenue sources and the split
  (40 / 60, 75% of the 60 burned), the ecosystem reserve, and how governance and premium bids use $CLOAK.
- [x] **`/security` page** (`apps/web/src/pages/security`, Dec 3): every Cloak contract on mainnet named, with its address and explorer link (source-verified),
  who controls what (owner wallet, guards, timelocks), audit status and scope, the review log (from
  `SECURITY.md`), and how to report a vulnerability. Kept in step with `deployments/` and `SECURITY.md`.

**Testnet first (ASAP, Bob's request, Nov 30): for testers and the X article's "[Testnet contract addresses]"**
- [x] `TestCloak` on Elysium testnet (faucet: 100,000 a day per address), listed in Cloak's test vault (a 3-day queue).
  Deployed Dec 3; listed Dec 6, 12:10 UTC (`0x3318e2f6…`, block 34461888): 2,500,000 per deposit, 200,000,000 in all.
- [x] Deploy to testnet: `CloakGovernor`, `CloakBurner`, the premium drop factory and its holder gate (Dec 3), and
  router V5's stack with premium launches' factory and hook (Dec 4). `CloakRouterV4Montra` is replaced by router V5.
  The buyback's keeper is the Render keeper (`setKeeper`, Dec 4, `0xc6d57d12…`). tCLOAK listed in the test vault
  Dec 6 (`0x3318e2f6…`).
- [ ] The governance page and the token page (supply, burns, the burn button) on testnet.oncloak.xyz: built, live
  there once `continuous-innovation` is merged to main.
- [x] Publish the testnet addresses: deployment records, the SDK's testnet entry, /security's testnet section, and one
  list (`docs/token/TESTNET-ADDRESSES.md`).

**Before `main` (D-08)**: every line of the battle-test checklist in `docs/token/TESTNET.md`, on the deployed
testnet contracts, and the access review (kept privately) redone with nothing open. Then Bob signs off.

**Before mainnet**
- [ ] **Legacy tags the day new contracts replace old ones on mainnet** (Bob, Dec 4): on /security (the `legacy` status and
  `replacedBy` in `apps/web/src/pages/security/data.ts`) and in README's mainnet table, each with what replaced it.
  Testnet's are tagged (README, `docs/token/TESTNET-ADDRESSES.md`).
- [ ] **Relay key, before Jan 9** (Relay's keyless quote retires; Relay itself says Feb 23, 2027, so Jan 9 leaves room):
  set `RELAY_API_KEY` in Vercel (both environments), and the same day the firewall rate-limit rule on
  `/api/relay-quote` (the token security review, kept privately).
- [ ] **DeFi Llama, the same day**: add the new mainnet addresses (launch vault 2, ecosystem vault 2, router V5 and its
  trade fee, the premium factories and hooks) next to the old ones in `defillama/` and open the update pull requests.
  Keep the old addresses while they hold funds, so the TVL history doesn't drop.
- [x] End to end on anvil and a mainnet fork with real proofs, a stress run, and a written security review of every new
  contract. The review is written (the token security review, kept privately, Dec 4: no critical, high or medium findings; S-1
  fixed, S-2 an open question for Bob). The anvil and testnet-fork runs pass. The mainnet-fork rehearsal and the
  stress run (8 people at once) pass, Dec 4 (`docs/token/MAINNET-FORK.md`).
- [ ] Caps on what the governor holds until an outside audit.
- [x] The keeper's relay allowlist gains the governor and the new router (testnet, render.yaml: `GLOAM_ESCROWS`,
  `GLOAM_EXTRA_VAULTS`). Mainnet's keeper follows with mainnet.
- [x] Validate the X article against this build (Dec 4): it is out of date on supply, buyback timing, the holder
  boost and what is live. Already posted; the differences are listed at the top of `docs/token/X-ARTICLE.md` for later posts and replies.
