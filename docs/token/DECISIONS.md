# $CLOAK decision log

Every decision about $CLOAK, newest first, with the date, who made it and what it changes. A later entry overrides an
earlier one. Where another doc disagrees with this log, this log wins until that doc is updated.

| # | Date | Decided by | Decision | Changes |
|---|---|---|---|---|
| D-10 | Dec 2, 2026 | Claude, for Bob to confirm | **$CLOAK's holder rewards on locked $CLOAK go to the buyback.** The token pays holders HYPE (found on chain, `MAINNET-TOKEN.md`). The governor holds everyone's locked $CLOAK, and splitting its rewards among private voters would show who they are, so `forwardHolderRewards()` sends them to `CloakBuyback` as revenue. | `CloakGovernor` takes `rewardsTo` (the buyback) and can receive HYPE. The burner and the buyback never hold $CLOAK between transactions. |
| D-09 | Dec 2, 2026 | Bob | **$CLOAK is live on Elysium mainnet** at `0x5ded55d1b995088658fd9cd7c4df7d7005a8d877` (Montra, https://montramarkets.xyz/token/0x5ded55d1b995088658fd9cd7c4df7d7005a8d877). Its supply is **1,000,001,010**, not 1,000,000,000, on purpose: it's the name in numbers: the ASCII codes of "cloak" add up to 522 (c 99 + l 108 + o 111 + a 97 + k 107), and 522 in binary is 1000001010, read as 1,000,001,010. Its pool: native HYPE / $CLOAK behind Montra's hook `0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC`, dynamic fee, tick spacing 200, pool id `0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156`. | Mainnet settings for the buyback, the router and the governor take this address and pool. Supply figures in the docs read 1,000,001,010. |
| D-08 | Dec 2, 2026 | Bob | **Nothing merges to `main` until it's battle-tested on testnet.** Every state-changing function is called on the deployed contracts by the right role and the wrong one, every rule is pushed to its edge, and the results are written down. The checklist is in `docs/token/TESTNET.md`; the function-by-function review is in `docs/token/ACCESS-REVIEW.md`. | `cloak-token` stays a branch until the checklist is done and Bob signs it off. |
| D-07 | Dec 2, 2026 | Bob | **The ecosystem reserve is the treasury.** There's one treasury address, and the 25% of bought $CLOAK that isn't burned goes there. | `CloakBuyback` has one `treasury`. "Ecosystem reserve" in older docs means the treasury. |
| D-06 | Dec 2, 2026 | Bob | **All revenue goes to `CloakBuyback` first.** It sends 40% to the treasury and buys $CLOAK with 60%. Of what it buys, 75% goes to `CloakBurner` and 25% to the treasury. Nothing reaches the treasury except through it. | Every fee recipient (launch fee, trade fee, pool share, Gloam's share, drops, Montra) is pointed at `CloakBuyback`. |
| D-05 | Dec 2, 2026 | Bob | **Testnet first, for everything.** The buyback, the burner, governance, premium bids and every page run on Elysium testnet (chain 99801) before anything goes to mainnet. | Each mainnet step waits for its testnet run, recorded in `docs/token/TESTNET.md`. |
| D-04 | Dec 2, 2026 | Bob | **Documentation for reference.** Each contract gets a spec (what it does, what nobody can do, its limits), each deployment a record and a runbook, and each decision an entry here. | `docs/token/README.md` indexes them. |
| D-03 | Nov 30, 2026 | Bob | Burns use the token's own `burn()` first (it lowers the total supply), with the dead address as the fallback. | `CloakBurner`. |
| D-02 | Nov 30, 2026 | Bob | Utilities in this order: 1) private governance, 2) premium sealed bids (15% boost for holders of at least 1,000,000 $CLOAK, proven privately), 3) GTD and whitelist lists for drops. Every delicate number changes only after a public 3-day timelock. | `docs/TOKEN-BUILD.md`. |
| D-01 | Nov 27, 2026 | Bob | $CLOAK launches on Montra: 1,000,000,000 supply, no team allocation. Revenue split 40 / 60, and 75% of what's bought is burned. | `docs/token/CLOAK-TOKEN.md`. |

## How to add an entry

Give it the next number, the date, who decided, the decision in one or two sentences, and what it changes (contracts,
docs, config). Then update the docs it changes in the same commit.
