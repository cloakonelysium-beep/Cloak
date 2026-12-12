Adds Cloak's fees (`fees/cloak`), launch-pool volume (`dexs/cloak`) and private swap volume (`aggregators/cloak`) adapters. The TVL adapter and the listing details are in DefiLlama-Adapters: the pull request from `cloakonelysium-beep:cloak` in DefiLlama/DefiLlama-Adapters (https://github.com/cloakonelysium-beep/DefiLlama-Adapters/tree/cloak)

Website: https://oncloak.xyz
Twitter: https://x.com/cloakonelysium

All three are version 2 with `pullHourly: true`, read only on-chain logs on Elysium, and were tested with `pnpm test`. Days with activity:

| Day (UTC) | fees / revenue / supply side | dexs | aggregators |
|---|---|---|---|
| 2026-11-25 | $0.0009 / $0.0009 / $0 | $0.36 | $2.29 |
| 2026-12-01 | $2.20 / $0.69 / $1.51 | $1.23k | $3.43 |

Answers to the usual questions:
- **Zero days are correct.** Cloak launched on Elysium mainnet on Nov 13, 2026, and trading comes in bursts around launches.
- **Fee rates have never changed.** The launch fee is 1.5% of each settled raise, launch pool fees go 20% to Cloak and 80% to the creator (CloakV4Hook), and the private trade fee is 0.25%. Source: https://github.com/cloakonelysium-beep/Cloak/blob/main/docs/RULES.md
- **No double count with dexs.** `aggregators` counts private swaps through Cloak's router, and `dexs` counts swaps in Cloak's own launch pools. A private swap of a launch token goes through a launch pool, so it is in both, as with any aggregator.
- **Related listing.** Gloam (Cloak runs on Gloam's shielded vault). Gloam's monthly share of its exit fee is paid to Cloak off-chain, so it isn't counted.
- **No refill needed.** These are new adapters, starting on 2026-11-13.
