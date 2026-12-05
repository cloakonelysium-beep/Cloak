# $CLOAK documentation

The reference for everything about $CLOAK: what's decided, what's built, how each contract works, and where it's
deployed. Start here.

## Decisions and plan

| Doc | What it's for |
|---|---|
| [`DECISIONS.md`](DECISIONS.md) | Every decision, numbered and dated, newest first. Wins over the other docs until they're updated |
| [`../TOKEN-BUILD.md`](../TOKEN-BUILD.md) | The build list: done, to build, testnet, before mainnet |
| [`CLOAK-TOKEN.md`](CLOAK-TOKEN.md) | What $CLOAK is: supply, launch, the burn engine, holder utility |
| [`../CLOAK-TOKENOMICS.md`](../CLOAK-TOKENOMICS.md) | The reasoning, comparisons and alternatives behind it |
| [`X-ARTICLE.md`](X-ARTICLE.md) | The announcement draft |

## Contract specs

One spec per contract: what it does, what nobody can do, its settings, its limits and its tests.

| Contract | Spec | Code | Status |
|---|---|---|---|
| `CloakBuyback` | [`BUYBACK.md`](BUYBACK.md) | `contracts-gloam/src/CloakBuyback.sol` | built and tested |
| `CloakBurner` | [`BURNER.md`](BURNER.md) | `contracts-gloam/src/CloakBurner.sol` | built and tested |
| `CloakGovernor` | [`../GOVERNANCE.md`](../GOVERNANCE.md) | `contracts-gloam/src/CloakGovernor.sol` | built and tested |
| `CloakPremiumConfig` | [`PREMIUM-BIDS.md`](PREMIUM-BIDS.md) | `contracts/src/CloakPremiumConfig.sol` | built and tested |
| `CloakDropPremium` | [`PREMIUM-BIDS.md`](PREMIUM-BIDS.md) | `contracts/src/CloakDropPremium.sol` | built and tested |
| `CloakAuctionPremium`, `CloakPremiumFactory` | [`PREMIUM-BIDS.md`](PREMIUM-BIDS.md) section 5 | `contracts/src/CloakAuctionPremium.sol`, `CloakPremiumFactory.sol` | built and tested |
| `CloakRouterV4Montra` | the contract's own notes | `contracts-gloam/src/CloakRouterV4Montra.sol` | built, fork-tested |
| `TestCloak` | the contract's own notes | `contracts-gloam/src/TestToken.sol` | testnet's $CLOAK |

## Security

| Doc | What it's for |
|---|---|
| [`ACCESS-REVIEW.md`](ACCESS-REVIEW.md) | Every state-changing function, who can call it and the worst it can do, the changes the review made, and open questions |
| [`MAINNET-FORK.md`](MAINNET-FORK.md) | The new stack on a fork of mainnet: the rehearsal and the stress run (8 people at once), what they found and fixed |
| [`TESTNET.md`](TESTNET.md) | The testnet runbook, addresses, and the battle-test checklist that must pass before `main` (D-08) |

## Deployments

| Network | Runbook and addresses | Record |
|---|---|---|
| Elysium testnet (99801) | [`TESTNET.md`](TESTNET.md) | `deployments/elysium-testnet-token.json` |
| Elysium mainnet (99901) | $CLOAK itself is live: [`MAINNET-TOKEN.md`](MAINNET-TOKEN.md) (address, pool, holder rewards). Cloak's $CLOAK contracts follow testnet (D-05, D-08) | |

## How $CLOAK's money moves

```
 every fee Cloak earns ─► CloakBuyback ─┬─ 40% HYPE ──────────────────────────► treasury
                                        └─ 60% buys $CLOAK ─┬─ 75% ─► CloakBurner ─► burned
                                                            └─ 25% ───────────────► treasury
 governance deposits that are burned ─────────────────────────────► CloakBurner ─► burned
```
