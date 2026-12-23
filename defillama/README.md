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

## Tested (Dec 4)

All four were run in clones of DefiLlama's own repositories, with their own test commands, against Elysium mainnet:
- **TVL** (`node test.js projects/cloak/index.js`): runs cleanly, and reports $0. The only thing in Cloak's vaults is
  10 ECASH, a launch token that DefiLlama has no price for yet.
- **fees, dexs, aggregators** (`pnpm test <type> cloak <day>`): they run cleanly. They are version 2 with `pullHourly`,
  as the repository's rules (its AGENTS.md) now require. On days with activity they show real numbers. Nov 25: $0.0009
  in fees, $0.36 of launch-pool volume and $2.29 of private swaps. Dec 1: $2.20 in fees ($0.69 to Cloak, $1.51 to
  creators), $1.23k of launch-pool volume and $107.43 of private swaps (after DeFi Llama's review bot's fixes,
  Dec 4: a swap is valued by its HYPE or USDC side, so sales of unpriced launch tokens count).

The proxy in Claude's cloud sessions blocks the old axios version DefiLlama uses, so the tests there ran with a newer
axios and a small local RPC relay. Neither is part of what gets submitted.

## Submitting

DefiLlama takes pull requests from forks only. These steps need a GitHub account and can't be done from this repository:

1. **Fork both repositories** to Cloak's GitHub account (Fork button, top right):
   https://github.com/DefiLlama/DefiLlama-Adapters and https://github.com/DefiLlama/dimension-adapters
2. **Copy the folders in.** Copy `DefiLlama-Adapters/projects/cloak/` into the first fork. Copy
   `dimension-adapters/fees/cloak/`, `dexs/cloak/` and `aggregators/cloak/` into the second. Commit each on a branch
   named `cloak`. Don't touch `package.json` or the lock files: the rules forbid it.
   Done Dec 4: forks `cloakonelysium-beep/DefiLlama-Adapters` and `cloakonelysium-beep/dimension-adapters`, branch
   `cloak` in each, with exactly these files.
3. **Open the TVL pull request** from the fork's `cloak` branch into DefiLlama's `main` (dimension-adapters' is
   `master`). Tick "Allow edits by
   maintainers", and paste `PR-DefiLlama-Adapters.md` as the description.
4. **Open the fees and volume pull request** the same way, with `PR-dimension-adapters.md`. Then replace
   LINK-TO-THAT-PR in each description with the other pull request's link.
   Status (Dec 5): fees and volume is DefiLlama/dimension-adapters#11588, open, taken on by a DefiLlama maintainer,
   who pushed f242f4c to our branch (volume marked double counted, as the launch pools sit in Uniswap v4's
   PoolManager, which their v4 adapter already counts; sell fees valued through the HYPE side; one log read for all
   pools; volume gross of fees). The files here match that commit. The TVL one (DefiLlama-Adapters#22523) is closed
   until Cloak's own vaults hold priced tokens.
5. **Wait.** DefiLlama reviews pull requests in order, and it is often a few days. Don't post about it on their
   Discord: they ask not to. Once merged, the page takes up to 24 hours to appear. To change listing details later,
   email metadata@defillama.com.

**Before submitting, know this.** The TVL will show about $0 until DefiLlama prices launch tokens, or until $CLOAK
sits in Cloak's own vaults. The fees and volume pages are what show Cloak's activity. If CoinGecko lists $CLOAK,
add its id to the TVL pull request: that's how DefiLlama shows the token.

## When the CI-branch contracts reach mainnet

Add the new addresses **next to** the old ones in each script, and keep the old ones while they hold funds or still emit events, so the history doesn't break. Then open one small pull request in each repository on the day of the deploy.

What each new contract needs:
- a new vault: its address and its token-discovery event;
- a new hook or factory: its `Listed` / `LaunchCreated` source and start block;
- a new router: its address in `ROUTERS`.

**Dec 23:** the fees, volume and swap scripts here have the contracts of Dec 12 and Dec 23, tested, with
`PR-dimension-adapters-update.md` as the description. Opened as DefiLlama/dimension-adapters#12404 from the fork's
`cloak-dec23` branch. Ramses launches are left out until their new contracts are on
mainnet: then add that factory, its config and its backup hook. The TVL script still has the first two vaults only. Its
pull request is closed, so update it if it is ever reopened.
