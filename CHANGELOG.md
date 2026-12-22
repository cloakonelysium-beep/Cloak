# Changelog

Releases of the SDK (`@cloakely/sdk`) and the MCP server (`@cloakely/mcp`), and the contract baselines they point at.
Newest first. Published with `pnpm publish` from each package.

## Unreleased

- `legacyVaults` can hold a post-quantum vault (`pq: true`): `legacyBalances` and `moveToPostQuantum` read and spend its
  notes with post-quantum proofs. Without it, an old vault's notes are Groth16 ones, as before.
- CloakBuyback (next deploy): a third allowed sell hook, and the fee share of a launch that opened on Ramses goes to the
  treasury whole. The keeper's weekly round sells the tokens fees arrive in.
- `createLaunch`: `lpReserve` defaults to what a sold-out sale's pool uses (`poolReserve`) instead of the sale's size, so
  less supply is made only to be burned. It refuses more than 30 days of bidding (`MAX_COMMIT_SECS`) and a creator share
  over 20% of the sale, its pool and the share together (`creatorShare`, `MAX_CREATOR_BPS`).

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
