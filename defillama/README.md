# Cloak on DefiLlama

These are the scripts DefiLlama needs to list Cloak, laid out the same way as DefiLlama's two repositories, so each folder can be copied over as it is.

| File | Goes to | Shows on Cloak's page |
|---|---|---|
| `DefiLlama-Adapters/projects/cloak/index.js` | [DefiLlama/DefiLlama-Adapters](https://github.com/DefiLlama/DefiLlama-Adapters) | TVL, plus $CLOAK under staking |
| `dimension-adapters/fees/cloak/index.ts` | [DefiLlama/dimension-adapters](https://github.com/DefiLlama/dimension-adapters) | Fees and revenue |
| `dimension-adapters/dexs/cloak/index.ts` | same | Launch pool volume |
| `dimension-adapters/aggregators/cloak/index.ts` | same | Private swap volume through Cloak's router |

Elysium is already a DefiLlama chain (`elysium`), so no chain needs adding first. Gloam's own adapter (`projects/gloam/index.js`) uses the same chain and helpers.

## What each one counts

**TVL.** This is the tokens in Cloak's two vaults:
- the launch vault (`0x8490…1726`), whose tokens are found from `LaunchAdmitted`;
- the ecosystem vault (`0x5ab0…046d`), whose tokens are found from `TokenListed`.

$CLOAK held there counts under staking, as Gloam's adapter does with $GLOAM.

Three things are left out on purpose:
- Gloam's main vault is on Gloam's page, and counting it twice would get the listing rejected.
- Launch pool liquidity sits in Uniswap v4's PoolManager.
- The escrows (bids, batch rounds, receive) only hold money for a moment.

**Fees and revenue.**
| Source | Fees | Revenue (Cloak's treasury) | Creators |
|---|---|---|---|
| Launch pool trading fees (v4 `Swap` events in pools opened by CloakV4Hook) | all | 20% | 80% |
| Launch fee (`Settled.raised` × 1.5%, auctions found from `LaunchCreated`) | all | all | |
| Private trade fee (`TradeFeePaid` on the router and batch rounds) | all | all | |

Gloam's monthly share of its 0.5% exit fee is paid off-chain, so it isn't counted.

**Volume.**
- *dexs* counts the HYPE side of every swap in a Cloak launch pool.
- *aggregators* counts what every private swap through Cloak's router spent, including USDC ↔ HYPE and KNTQ swaps that run through Gloam's vault. **This is where Cloak's share of Gloam activity shows up as Cloak's own number.**

## Checked against mainnet (Dec 4)

All the events and addresses were read from Elysium mainnet:
- 4 launches;
- 2 hook pools, with 58 swaps and about 18 HYPE of volume;
- 4 tokens admitted to the launch vault, with 10 ECASH currently held;
- 0 ecosystem listings;
- 28 private router swaps;
- 12 trade-fee payments, in native HYPE.

v4 `Swap` amounts are read from the swapper's side: a negative amount is what the swapper paid in. The data confirms this: amount0 is HYPE in every pool.

Elysium's PoolManager logs more than the RPC's 10,000-log limit per request, so the scripts read swaps one pool at a time, filtered by pool id.

## Submitting

1. Fork both repositories, copy the folders in, and test:
   - `node test.js projects/cloak/index.js` in DefiLlama-Adapters;
   - `npm test fees cloak`, `npm test dexs cloak` and `npm test aggregators cloak` in dimension-adapters.
2. Open a pull request in DefiLlama-Adapters with the listing details in its description:
   - name: Cloak;
   - site: https://oncloak.xyz;
   - X: @cloakonelysium;
   - category: Launchpad;
   - chain: Elysium;
   - logo: `apps/web/public/brand/cloak-mark.svg`;
   - $CLOAK: `0x5Ded55d1B995088658fd9Cd7C4df7d7005a8d877`, with its CoinGecko id if it has one, which is how DefiLlama shows the token's price and volume;
   - audit links;
   - a one-line description.
   
   Ask to set Gloam as a related protocol ("built on Gloam").
3. Open the dimension-adapters pull request and link it to the first.

## When the CI-branch contracts reach mainnet

Add the new addresses **next to** the old ones in each script, and keep the old ones while they hold funds or still emit events, so the history doesn't break. Then open one small pull request in each repository on the day of the deploy.

What each new contract needs:
- a new vault: its address and its token-discovery event;
- a new hook or factory: its `Listed` / `LaunchCreated` source and start block;
- a new router: its address in `ROUTERS`.
