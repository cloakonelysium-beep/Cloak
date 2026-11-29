# Getting Cloak launches onto every platform

Goal: a token that finishes a Cloak sealed-bid launch shows up on trackers, aggregators and wallets **by itself**, with
no work per token.

## How it works

Trackers and aggregators don't list tokens one by one. They add a **chain**, then a **DEX** on that chain, and from
then on every pool that DEX's factory creates appears automatically, with its price, chart, volume and holders.

Every Cloak v2 launch opens a **Uniswap v4 pool** (native HYPE / token) at its clearing price, on Uniswap's official
PoolManager on Elysium mainnet (`0xe2e105d3f7209a9da11f83ccf3e7398a753823f1`, the one on Uniswap's deployment page),
behind Cloak's hook (`CloakV4Hook`, `0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80`). So the partnership we need is not
per token. It is one listing per platform for **Elysium plus Uniswap v4 on it**. After that, every future Cloak launch
appears on its own the moment it settles.

**What to say about the hook:** it charges a dynamic fee (high in the first 5 minutes, then 0.3%), keeps the liquidity
in the pool forever and splits trading fees (80% creator, 20% Cloak). It doesn't block or tax trades, except in
GLOAK's pool (once GLOAK launches), which only approved private routers can trade. Platforms that index v4 per PoolManager pick up hooked
pools; some list hooks one by one, so give them the hook's address.

Cloak v2 is live on Elysium mainnet (chain `99901`) since Nov 13, public since Nov 16. Most trackers don't index
testnets.

## What we already provide

| What | Where | Who uses it |
|---|---|---|
| Uniswap v4 pools, opened at the clearing price, liquidity locked forever | every v2 launch | trackers, aggregators, Uniswap's own app |
| A standard token list that updates itself as launches settle | `https://oncloak.xyz/tokenlist.json` | wallets and DEX front ends that import token lists (Uniswap app, many wallets) |
| A launch feed with pool, launch page, clearing price, description and logo | `https://oncloak.xyz/api/tokenlist?feed=1` | partners that want to list new tokens automatically, Elysium's ecosystem pages, bots |
| Token logos as normal image links | `https://oncloak.xyz/api/preview?a=<auction>&img=1` | token lists, explorers |
| Plain tokens: fixed supply, 18 decimals, no owner, no mint, no tax, no blacklist | `CloakToken` | every platform's safety checks (they flag taxes and owner powers) |

Every Cloak contract on mainnet is verified on the Elysium explorer (Nov 13), and launch tokens share the factory's
verified code. Still to do: pass the explorer our token list for logos.

## The platforms

| Platform | What it gives a launch | How a chain or DEX gets added | Status |
|---|---|---|---|
| **DexScreener** | Chart, price, volume, trending, the place traders look first | Chain listing request in their Discord. Their criteria are an active DEX, real liquidity and volume, audited code and bridge, an active community. Once a chain is in, DEXes on it are tracked automatically | Ask at mainnet, together with the Elysium team |
| **GeckoTerminal** (CoinGecko) | Chart, price, pools, feeds CoinGecko | Request a new network and DEX through GeckoTerminal or CoinGecko support | Ask at mainnet |
| **DefiLlama** | Cloak's TVL and volume, credibility with investors | Pull request to `DefiLlama-Adapters`: add Elysium to `chains.json` and token mappings, plus a Cloak adapter (TVL = the vaults plus launch LP). A new chain is only accepted with a protocol on it, so our PR can bring Elysium in | We write the PR at mainnet (testnets aren't listed) |
| **0x** and **KyberSwap** (aggregators, announced for Elysium) | Cloak tokens buyable from any wallet or app that routes through them | They route every pool of the DEXes they integrate. We ask them to include Uniswap v4 pools with Cloak's hook | Ask once they're live on Elysium |
| **Uniswap app** | Trading on app.uniswap.org | Needs Elysium in Uniswap's app. Anyone can still import our token list | Depends on Uniswap Labs |
| **Wallets** (Rabby, MetaMask and others) | Balances shown with name and logo | Token detection from token lists and the explorer | Share the token list |
| **Elysium explorer and ecosystem page** | Logos and names on the explorer, Cloak on the ecosystem page | Ask the Elysium team | Ask now |
| **CoinGecko and CoinMarketCap** (per token) | Mainstream price pages | One application per token once it has real volume | The creator's job; we link the form from the launch page |
| **DexScreener token profile** (per token, paid) | Logo, banner and socials on the token's DexScreener page | The creator orders it on DexScreener | Optional, the creator's choice |

## Order

1. **Now (overdue since mainnet):** ask the Elysium team to list Cloak on the ecosystem page and pass our token list to
   the explorer. Send the requests below to DexScreener and GeckoTerminal, ideally with the Elysium team backing the
   chain request (it's their chain listing as much as ours). Open the DefiLlama PR (Elysium plus Cloak).
2. **When 0x or KyberSwap go live on Elysium:** ask them to route Uniswap v4 pools with Cloak's hook.

## Message drafts

Written to send as they are. Fill in the mainnet details where marked.

**DexScreener (Discord, chain listing request)**

> Hi team. We would like to request listing for Elysium, the EVM chain by Kinetiq that settles to Hyperliquid. Uniswap v4 is live there, with the PoolManager at 0xe2e105d3f7209a9da11f83ccf3e7398a753823f1. We are Cloak, a sealed bid launchpad on Elysium, live on mainnet since Nov 16. Every token that launches with us opens a Uniswap v4 pool at its auction clearing price with the liquidity locked forever, through our hook at 0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80, so every pool on that hook is a real launch with real liquidity. Happy to share volume numbers, contracts and anything else you need. Thanks

**GeckoTerminal (network and DEX request)**

> Hello. We are requesting support for Elysium mainnet (chain id 99901) and Uniswap v4 on it, with the PoolManager at 0xe2e105d3f7209a9da11f83ccf3e7398a753823f1. Cloak is a sealed bid launchpad on Elysium and every Cloak launch opens a native HYPE Uniswap v4 pool at a fair clearing price with the liquidity locked forever, through our hook at 0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80. We keep a live token list at oncloak.xyz/tokenlist.json if it helps with names and logos. Thank you

**0x and KyberSwap (once live on Elysium)**

> Hi. Cloak is a sealed bid launchpad on Elysium and every token we launch trades in a Uniswap v4 pool on the official PoolManager (0xe2e105d3f7209a9da11f83ccf3e7398a753823f1) with our hook at 0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80. Could you include those pools in your Elysium routing so our tokens are buyable through you from day one. Our token list is at oncloak.xyz/tokenlist.json and a live feed of new launches is at oncloak.xyz/api/tokenlist?feed=1. Happy to help test

**Elysium team**

> Hey team. A quick ask for Cloak, now live on mainnet. Could you add Cloak to the ecosystem page and pass our token list oncloak.xyz/tokenlist.json to the explorer team so our tokens show names and logos. If you are already talking to DexScreener or GeckoTerminal about the chain listing we would love to be part of that request

## Sources

- [DexScreener chain listing](https://docs.dexscreener.com/chain-listing) and [DEX listing](https://docs.dexscreener.com/dex-listing)
- [DexScreener help: getting a chain listed](https://help.dexscreener.com/en/articles/1147393)
- [DefiLlama: list a project](https://docs.llama.fi/list-your-project/submit-a-project) and [add a new blockchain](https://docs.llama.fi/list-your-project/how-to-add-a-new-blockchain)
- [Token list standard](https://tokenlists.org)
