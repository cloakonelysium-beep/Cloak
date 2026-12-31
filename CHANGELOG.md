# Changelog

Releases of the SDK (`@cloakely/sdk`) and the MCP server (`@cloakely/mcp`), and the contract baselines they point at.
Newest first. Published with `pnpm publish` from each package.

## Next, SDK

- **Governance: votes and deposits are found again on any device.** `GloamPrivate.govRestore(governor, fromBlock)` reads
  this account's actions back from the chain, so one device's records are no longer needed to bring the $CLOAK home.
- **Accounts open faster.** `loadMarkets` reads each vault's tokens side by side. `GloamPrivate.unlock` takes `standard`,
  for an embedded wallet that writes one standard signature: it opens that account without searching other forms.
- `govPosition` has `burned`: a decision deposit on a rejected or killed proposal shows there, not in `amount`.

## 1.1.2 (Dec 30, 2026), SDK and MCP

- OTC is open on mainnet. The MCP server shows its OTC tools there: block sales, deal links and wanted posts. The
  contracts are the same as in 1.1.1.
- **OTC block sales work with a private balance from start to end.** `finishPending` sends the tokens a private bid won
  to the wallet it named, and a bid with no refund due finishes cleanly.
- `bidDropPrivately` takes `deposit`: more HYPE than the bid needs, so the public deposit doesn't show the bid's size.
  The rest comes back.

## 1.1.1 (Dec 23, 2026), SDK and MCP

- Mainnet's new Ramses launch contracts: the factory, the seeder and the backup hook. The ones in 1.1.0 take no more
  launches. Ramses launches aren't open yet. Nothing else changed.

## 1.1.0 (Dec 23, 2026), SDK and MCP

**Update to this one.** Elysium mainnet runs new contracts since Dec 23 (blocks 29,989,612 to 29,990,223,
`deployments/elysium-mainnet.json`) and this release points at them. 1.0.x points at the ones they replaced, where the
relay now carries only claims, exits and refunds.

- **New addresses** on mainnet and testnet. Gloam's vault is the same, so balances in it don't move. Balances in Cloak's
  earlier launch vault move with `moveToPostQuantum` (`legacyVaults` can hold a post-quantum vault, `pq: true`).
- **Trade fees:** 0.5% on sales out of Cloak's vaults (0.25% before) and 0.25% on swaps out of Gloam's, both to the
  buyback. `quoteTrade` is net of them. Batch buys pay neither. (Testnet's first one is 0.25% until Dec 26.)
- **Trades of several notes** go through CloakRouter in one swap.
- **Changed: `CloakOtc.fill` takes the terms you agreed to** (`expected`), so a buyer changing them can't be filled by
  mistake. `acceptedTerms`, `myOffers` and `sellerOfferKey` read them back. This is the one call you may need to edit.
- **Sealed bids open through any of drand's four servers** (`DRAND_SERVERS`), so one being down doesn't hold a launch up.
  Sealing a bid asks no server at all.
- Paying an @name and short `gloamr3.` addresses, and quicker sends.
- `createLaunch`: `lpReserve` defaults to what a sold-out sale's pool uses (`poolReserve`) instead of the sale's size, so
  less supply is made only to be burned. It refuses more than 30 days of bidding (`MAX_COMMIT_SECS`) and a creator share
  over 20% of the sale, its pool and the share together (`creatorShare`, `MAX_CREATOR_BPS`).
- MCP: on mainnet, OTC tools stay hidden until OTC is announced. Launches on the Ramses backup pool trade privately too.

## 1.0.2 (Dec 13, 2026), SDK only

- Faster unlock: a first unlock checks the four signature forms side by side (22 s to under 4 s on mainnet), and every
  sync of several vaults runs them side by side.
- `exportSync`, `importSync`, `seedLeaves` and `vaults()` cover the old vaults too, so their progress is kept between visits.

## 1.0.1 (Dec 13, 2026), SDK only

- `walletCoreSubmitter` sends a call too large for one transaction (a post-quantum spend) in parts through Gloam's
  GloamProofStage, as the keeper's relay does: the whole call checked first, parts already on chain skipped, then
  `forward()`. Tested on a mainnet fork against GloamProofStage's own code.

## 1.0.0 (Dec 12, 2026)

The post-quantum baseline on Elysium mainnet (deployed Dec 12, blocks 23,463,847 to 23,464,628,
`deployments/elysium-mainnet.json`), with OTC on mainnet.


- Every vault checks Gloam's post-quantum proofs. Contracts take their plain names: CloakRouter, CloakBatcher,
  CloakBids, CloakReceive, CloakLaunchVault, CloakEcosystemVault, CloakFundsGate, CloakReceiptCheck.
- Moving balances out of the old vaults (`legacyVaults`, `legacyBalances`, `moveToPostQuantum`).
- Post-quantum receive addresses (`gloamr2.`), with the classic ones still accepted.
- Premium launches and drops with private $CLOAK holder bids, Ramses launches, CloakGovernor and CloakBuyback.
- Payment links v2 (shares, passcodes, take back).
- The MCP server marks text written by strangers (drop descriptions, link messages, request notes) as
  `untrusted_text`, cut short.

## 0.10.0 (testnet, Dec 2026)

The post-quantum baseline on Elysium testnet.

## 0.9.2 (Nov 8, 2026)

The last release on npm before the post-quantum baseline.
