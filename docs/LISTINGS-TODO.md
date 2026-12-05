# Listings and wallet warnings: what's pending

Last updated Dec 4, 2026. The items in the first two sections are yours (the team's) to do. The last section is what Claude can pick up when asked.

## CoinGecko (submitted Dec 4, standard review, up to 5 days)

- [ ] **Verification post on X** from @cloakonelysium, then pin it until CoinGecko replies:
  > Cloak has applied for a CoinGecko listing for $CLOAK.
  > Request ID: [ID]
  > GeckoTerminal: [CLOAK pool URL on geckoterminal.com]
  > CA: 0x5Ded55d1B995088658fd9Cd7C4df7d7005a8d877
- [ ] **Contract address on oncloak.xyz.** The official site must show the same address that was submitted.
- [ ] **Watch the email and Telegram given on the form.** An unanswered question usually closes the request.
- [ ] **Keep the pool trading.** Don't pull liquidity or move the main pool:
  - pool `0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156`
  - Uniswap v4, CLOAK/HYPE, with Montra's hook.
- [ ] **Keep the supply figures true.** If the treasury burns or buys CLOAK before approval, update the existing request. Don't open a new one. The figures submitted, checked on chain Dec 4:
  - minted: 1,000,001,010
  - burned: 10,000,100 (Dec 3)
  - total supply: 990,000,909.99
  - treasury `0xBB5Df281F605B886C3a4E73ECD6560847719936b`: 3,500,782.46
  - circulating: 986,500,127.53
- [ ] **Check the explorer links that were submitted.** Open them in a browser: the token page and the holders page on elysium.kinetiq.xyz.
- [ ] **Ignore DMs offering a faster listing for money.** CoinGecko only charges for Fast Pass, inside the partner portal.
- [ ] **If rejected:** fix the reason given and resubmit in the same portal.
- GeckoTerminal token-info update: skipped on purpose. CoinGecko's details carry over to GeckoTerminal once CLOAK is listed.

## DefiLlama (the scripts are written, but nothing has been submitted)

The scripts are in `defillama/`, and `defillama/README.md` has the steps.
- [ ] Fork `DefiLlama/DefiLlama-Adapters`, copy in `projects/cloak/index.js`, run `node test.js projects/cloak/index.js`, then open the PR with the listing details from the README.
- [ ] Fork `DefiLlama/dimension-adapters`, copy in the three `cloak` folders (`fees`, `dexs`, `aggregators`), run their tests, then open the PR and link it to the first one.
- [ ] Add the CLOAK CoinGecko id to the DefiLlama listing once CoinGecko approves.
- [ ] Send Claude the contract addresses behind the Montra private buys on elysium.oncloak.xyz, if they aren't in `deployments/`. That volume isn't counted yet.

## Wallet warning (the yellow flag)

DefiLlama is one of the sources that clears it. These are the others worth doing either way:
- [ ] **Reown / WalletConnect.** In cloud.reown.com, open the project → Domain, then add and verify `oncloak.xyz`.
- [ ] **Blockaid.** Submit `oncloak.xyz` and Cloak's contracts through their dapp verification form. Blockaid is used by MetaMask, Coinbase Wallet and others.

## When the CI-branch contracts reach mainnet

- [ ] On the day of the deploy, open one small PR in each DefiLlama repository:
  - add the new vault, hook, factory and router addresses next to the old ones;
  - keep the old ones while they hold funds or still emit events.
  Claude can make the change, given the new deployment records.

## What Claude can do now, if asked

- Fix `docs/CLOAK.md`. It still says 500,000 CLOAK, but the chain shows 1,000,001,010 minted and the article says 1B. Reviewers may find it through oncloak.xyz/docs.
- Draft the two DefiLlama PR descriptions.
- Update the DefiLlama scripts for the new contracts after the mainnet deploy.
