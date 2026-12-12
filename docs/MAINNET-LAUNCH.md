# Mainnet launch day: the post-quantum baseline

The steps in order, each with who does it and how to undo it. Everything before step 1 is done and tested (Dec 11):
the deploy rehearsed on a mainnet fork (16 of 16 checks), every flow on that fork with real post-quantum proofs on
Gloam's live vault (29 of 29), the security review (`docs/SECURITY-REVIEW-DEC11.md`).

## Before

- Bob's go-ahead.
- The deploy wallet (`0xBCB8…259d`) holds about 0.02 HYPE: the rehearsal cost 0.0046, and the rest is margin.
- A fresh rehearsal against today's chain, clean:

  ```bash
  node e2e-gloam/deploy-baseline-mainnet.mjs --rehearse
  ```

  ```bash
  SCRATCH=/tmp NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-baseline-flows.mjs
  ```

## The steps

| # | Step | Who | Undo |
|---|---|---|---|
| 1 | Deploy: `CLOAK_MAINNET_GO=1 DEPLOYER_PK=… node e2e-gloam/deploy-baseline-mainnet.mjs`. Writes `deployments/elysium-mainnet.json` | Claude, with the deploy wallet's key from the environment | Nothing points at it yet |
| 2 | The owner wallet accepts what it's offered: `acceptVaultOwnership` on both new guards, `acceptOwnership` on both new CloakConfigs (listed under `ownerStillToAccept` in the record) | Bob, the owner wallet (`0x430c…`) | None needed |
| 3 | Verify every contract on the explorer (`e2e-gloam/verify-baseline.mjs`, pointed at mainnet) | Claude | None needed |
| 4 | The SDK's mainnet entry: `node scripts/mainnet-record.mjs --write`, rebuild, SDK tests | Claude | Revert the commit |
| 4b | The site's pages: Docs reads the SDK's entry by itself; the /security page's mainnet group is static (`apps/web/src/pages/security/data.ts`), so it's regenerated from `deployments/elysium-mainnet.json` the way `scripts/security-testnet.py` does testnet's, with today's vaults and escrows marked legacy | Claude | Revert the commit |
| 5 | The keeper: `node scripts/keeper-env.mjs mainnet` gives every setting; secrets `KEEPER_PK`, `RPC_BACKUP` and `GLOAM_API_KEY` in Render; remove `GLOAM_LAUNCH_VAULT2`, `GLOAM_ECOSYSTEM_VAULT2` and their `_BLOCK`; deploy without the build cache | Bob in Render, or Claude with the Render key | Revert the Render settings |
| 6 | The site: merge to `main` (the mainnet Vercel project builds it). Check unlock, Volume, Trade, Launch and the move card | Bob approves the merge | Revert the merge |
| 7 | First real runs, small, in order (section 12b of `POSTQUANTUM-MIGRATION.md`): shield, send and cash out 1 HYPE; a $CLOAK buy and sell; move a small balance out of Gloam's old vault and the ECASH out of Cloak's old launch vault; one cash out through Gloam's partner relay, seen on Gloam's dashboard | Bob or Claude, with small amounts | Each is a normal user action |
| 8 | Old Cloak vaults: deposit limits to zero (`lowerDepositLimit` through each old guard) | Bob, the owner wallet | Raised again through the 3-day timelock |
| 8b | Send Gloam the contracts to add on its relay side: `node scripts/keeper-env.mjs mainnet --gloam` (router, batcher, bids, receive, funds gate, governor). Gloam asked for them once live (Duke, Dec 11). Until Gloam adds them, Cloak's keeper sends those calls, so nothing waits | Bob, to Duke | None needed |
| 9 | npm: `@cloakely/sdk` and `@cloakely/mcp` 1.0.0 | Claude | A patch release |
| 10 | Announce | Bob | |

## What users see

- One private balance, as before.
- Anything in an old vault shows on Portfolio under "Legacy vault, move it", with a button. Today that's Gloam's old
  vault (about 4.7 HYPE of deposits) and about 10 ECASH in Cloak's old launch vault. The old ecosystem vault is empty.
- New launches are premium. Earlier launches stay listed and tradeable, and are admitted to the new launch vault by the keeper.

## Limits to know

Gloam's post-quantum vault caps, Gloam's to raise:

| Asset | Per deposit | Total, all users |
|---|---|---|
| HYPE | 12 | 600 |
| $CLOAK | 10M | 100M |
| USDC | 500 | 25,000 |
| KNTQ | 1,400 | 70,000 |

At 0.5 gwei the relay pays about 0.003 to 0.007 HYPE per private action, and 0.026 for a 6-order batch sale. Keep
the keeper wallet topped up.
