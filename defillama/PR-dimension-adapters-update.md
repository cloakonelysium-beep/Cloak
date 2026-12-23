Website: https://oncloak.xyz
Twitter: https://x.com/cloakonelysium

Updates Cloak's fees, dexs and aggregators adapters (`fees/cloak`, `dexs/cloak`, `aggregators/cloak`) for its new contracts on Elysium. Cloak replaced its contracts on Dec 12 and Dec 23, 2026. The new ones are added next to the old ones, so history doesn't change.

- **New addresses:** routers, batchers, launch factories and hooks. Source: https://github.com/cloakonelysium-beep/Cloak/blob/main/docs/MAINNET-CONTRACTS.md and https://github.com/cloakonelysium-beep/Cloak/blob/main/deployments/elysium-mainnet.json
- **Holders revenue added:** since Dec 12, fees go to the CloakBuyback contract (0xd4ad21a5d1e6bb5ec6f9da1d461bef1d2011461d). It spends 60% on $CLOAK and burns 75% of what it buys, so 45% is holders revenue and 55% stays with the treasury. The split follows the address each fee was paid to.
- **Trade fee rates:** since Dec 23, 0.5% on sales out of Cloak's vaults and 0.25% on other swaps. Amounts are read from the fee events, so no rate is hardcoded.

Tested with the repository's runner:

| Day (UTC) | Before | After |
|---|---|---|
| 2026-12-01, fees | $4.02 | $4.02 |
| 2026-12-13, aggregators | $0 | $1.12 |
| 2026-12-23 (part of the day), aggregators | $0 | $6.76 |
| 2026-12-23 (part of the day), fees | $0 | $0.017 ($0.0077 to holders) |

Please refill from 2026-12-12.
