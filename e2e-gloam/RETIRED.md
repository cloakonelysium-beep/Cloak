# Retired e2e scripts

These ran against contracts that the post-quantum baseline replaced (the V2 pair swap, the V2 and V4 batchers, the V4
and V5 routers, the second launch and ecosystem vaults, the retired funds check). They were removed after commit
`bdfcc30`, where they can still be read with `git show bdfcc30:e2e-gloam/<file>`. Docs that mention them describe runs
from before the baseline.

| Removed | What covers it now |
|---|---|
| deploy-testnet, deploy-router-v5, deploy-router-v5-cl, deploy-batcher-v4, deploy-escrows-update, deploy-premium-bids, mainnet-v5-stack | deploy-baseline.mjs (`--rehearse`, `--plan`, live), verify-baseline.mjs |
| part28-premium-launch | baseline-launch.mjs (fork, 20 checks) |
| part12-v4-fork, part14-batch-v4, part19-v2-factory, part20-ecosystem, part21-routes, part22-route-finder | baseline-launch.mjs, live-baseline.mjs, contracts-gloam CloakRouter and CloakBatcher tests |
| part2-swap-v2, part5-launch-auto, part7-adapter, live-elysium | live-baseline.mjs (the V2 swap and the Montra adapter are retired) |
| part30-mainnet-v5, part31-mainnet-stress, part32-ramses-launch | mainnet is frozen on its current stack; a baseline mainnet rehearsal comes with the mainnet switch (Ramses lives on its own branch) |
| part3-funds | part6-gates-receipts.mjs (CloakFundsGate on the final funds key) |

`stack.mjs` no longer deploys a trading venue. part16-mcp is replaced by baseline-mcp.mjs (the MCP tools on a testnet fork,
post-quantum, 23 checks). The parts that still trade through stack.mjs (part18-keeper-light,
stress/stress-loop, stress-relay, stress-sync, stress-http, stress-mcp, web-flows) need moving onto a forked baseline,
which comes with the post-quantum stress run. The gloak files (gloak*.mjs, deploy-gloak.mjs, deploy-partner.mjs,
part23-gloak-fork.mjs) are left as they are.

Checked after the cleanup, on anvil with Gloam's final keys: part4 (launch relay), part6 (gates and receipts), part9 and
part33 (links), part10 (fragmentation), part11 (receive addresses), part15 (split withdrawals) all pass.
