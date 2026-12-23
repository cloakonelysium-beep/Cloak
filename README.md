<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/brand/cloak-mark-light.svg">
    <img src="apps/web/public/brand/cloak-mark.svg" alt="Cloak" height="72">
  </picture>
</p>

# Cloak v2: private launches and private trading for Elysium, on Gloam

**Site: [oncloak.xyz](https://oncloak.xyz)** (mainnet) and [testnet.oncloak.xyz](https://testnet.oncloak.xyz) (testnet). Cloak v1 stays at [cloak.boblabs.tech](https://cloak.boblabs.tech) and lives in its own repository.

> **Launches nobody can snipe, and trades nobody can trace.** Bids stay sealed until bidding closes, hidden even from the sequencer. Every winner pays **one clearing price**, and the launch opens a Uniswap v4 pool at that price. After launch, anyone can hold, send, buy and sell the token **from a private balance** kept in [Gloam](https://github.com/gloamtrade/gloam)'s shielded vault: proofs are made on your device and a relay sends them, so your wallet never appears.

How it's engineered, and why: [docs/WHITEPAPER.md](docs/WHITEPAPER.md). What's live and what's left: [docs/ROADMAP.md](docs/ROADMAP.md). Every rule with its number: [docs/RULES.md](docs/RULES.md). For AI agents reading this repository: [AGENTS.md](AGENTS.md).

---

## What v2 is

Cloak v1 had its own vaults, circuits and verifiers. **v2 keeps none of them.** Every proof is a Gloam proof on Gloam's final ceremony keys, checked by Gloam's verifiers, which we never change. There are three vaults, and each asset has exactly one home:
- **Gloam's main vault** (run by Gloam): HYPE, USDC and the tokens Gloam lists, such as KNTQ.
- **`CloakLaunchVault`** (Cloak's own): Cloak launch tokens. It's Gloam's vault code, plus `admitLaunch` for a settled Cloak launch.
- **`CloakEcosystemVault`** (Cloak's own): other projects' tokens Cloak lists, either from a launchpad whose code Cloak vetted or vetted on their own. The listing rules are fixed: a real pool, minimum liquidity and market cap, and caps relative to supply.

Around the vaults sit small escrows that turn a Gloam proof into an action. These are the **post-quantum baseline**'s
names, live on mainnet since Dec 12 and on testnet since Dec 11:

| Contract | What it does |
|---|---|
| **CloakFactory** + **CloakV4Hook** | Sealed-bid launches. Each settled launch opens a Uniswap v4 pool at its clearing price (or, with **CloakRamsesSeeder**, a Ramses pool the creator picks). The liquidity stays forever, and trading fees split 80% to the creator, 20% to Cloak. Every new launch is premium: $CLOAK holders' bids rank 15% higher and pay the clearing price ÷ 1.15 (**CloakPremiumConfig**, D-18) |
| **CloakRouter** (+ **CloakRoutePools**, **CloakRouterSettings**, **CloakQuoter**) | Private swaps between the vaults, up to three pools. It takes Cloak's trade fees: 0.5% on sales out of Cloak's vaults (**CloakTradeFee**) and 0.25% on swaps out of Gloam's (**CloakBuyFee**), both to CloakBuyback |
| **CloakBatcher** | Batch rounds in standard sizes, so a trade's size is hidden too |
| **CloakBids** | Sealed bids paid from a private balance |
| **CloakReceive** | Receive addresses anyone can pay, shielded by the owner's app, and the landing spot for bridging in through Relay |
| **CloakFundsGate**, **CloakReceiptCheck** | Holder gates and receipts, proved with Gloam's Groth16 holder circuit on its final keys |
| **CloakBuyback**, **CloakGovernor** | $CLOAK: fees buy and burn $CLOAK; private conviction voting, where locked $CLOAK earns its HYPE (D-17) |
| **CloakVaultMove** | Moves a note from an old Cloak vault into its new one (Gloam's `GloamVaultMigrate`, unchanged) |
| **CloakWHYPE** | The routers' own fixed WHYPE (Elysium's is upgradeable) |
| **Cloak OTC** | Private OTC sales, one to one deal links and buy requests for listed tokens |

Every vault checks Gloam's **post-quantum proofs**, and a spend too large for one transaction is written in parts
through Gloam's `GloamProofStage` first. The earlier mainnet contracts (CloakRouterV4, CloakGloamBatcherV4,
CloakGloamBids, CloakGloamReceive and the old vaults) are legacy or retired since the switch; nothing was deleted.

**Community:** [team@oncloak.xyz](mailto:team@oncloak.xyz) by email, [t.me/cloakdesk](https://t.me/cloakdesk) on Telegram, [@cloakonelysium](https://x.com/cloakonelysium) on X, [Cloak](https://www.linkedin.com/company/oncloak) on LinkedIn.

## Live on Elysium mainnet (chain `99901`)

Cloak v2 has run on Elysium mainnet since Nov 16. **Since Dec 12 it runs the post-quantum baseline** on Gloam's
post-quantum vault: 35 contracts, all source-verified, deployed in blocks 23,463,847 to 23,464,628 after the same deploy
was rehearsed on a mainnet fork with every flow and real proofs. Anything still in the earlier vaults moves over with
the app's one-tap move. Which old contract is legacy or retired, and why: [`docs/MAINNET-CONTRACTS.md`](docs/MAINNET-CONTRACTS.md).
Every address with its status and controls: [oncloak.xyz/security](https://oncloak.xyz/security).

| Contract | Address |
|---|---|
| Gloam's post-quantum vault (run by Gloam) / its memo board / GloamProofStage | `0x10c4b04c78c9d4713877f36f0ded13ac61f487e1` / `0xb99db19cdeaf3779013a75f2cb7a13d0eecd075a` / `0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2` |
| CloakLaunchVault / its guard | `0xea756fb05bb259c04c9ee596285221f71ac306c2` / `0x1f22d16d653ed8324f7c276e24fdb81cf39b06db` |
| CloakEcosystemVault / its guard | `0xab7669eced2876bbbdff906891f73643279e4ada` / `0x6cc75be38b99053aa60562fe64bfd1f8bf715b0e` |
| CloakRouter / CloakRoutePools / CloakRouterSettings / CloakQuoter / CloakTradeFee | `0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7` / `0xcaac86c744c54ed779cfa311e4f399c6f5f8964e` / `0x6395e345ba9ee2a8eeeab3dbc0fb12ef4a8e4ec2` / `0x287d4b6374b6550f120843167ea7cfefe3eeeafb` / `0x3e78f474124119e8963ef74bf0071d2b41667429` |
| CloakBatcher / CloakBids / CloakReceive | `0x6f648cb063401484df2ada3025358e22a81b1afa` / `0x9c72868153a1c1eac8c88f042887cf06325a8596` / `0xeba22344f608c6b645517ef867922d09dd25f0e2` |
| CloakFundsGate / CloakReceiptCheck | `0xf4c5064805df42d2df731acd7a948a3873779e36` / `0xeff658f86f796ed5dfad8c3ecbc8210627a80fe5` |
| CloakFactory (premium) / CloakConfig / CloakV4Hook, from block 23464078 | `0xf2cdd24f52ec9332b2444dd88729a9514cb9c398` / `0x0334c4fc6749ca90c5cdd85d2f83338d83431376` / `0xEF1a6351886FC97635442AFa271f574c51F72a80` |
| CloakFactory (Ramses) / CloakConfig / CloakRamsesSeeder | `0xe91ab0ca58a4eb88520324f36d6be61f9a9d3773` / `0x5bd7f0e30bb8a57533a38533bd362d8c74465453` / `0xbe1d846afc3302fb19eff7445ff8bb45b4260690` |
| CloakPremiumConfig (15% for 1M $CLOAK) | `0x2d125ee28fff53ceed96c8ed3a3d6dd876aad69b` |
| CloakDropFactory / CloakEscrowDropFactory (premium) | `0x2a8e7c5e0b7a580948c52f6418a788a8edeb6a8a` / `0x8babb8bafdbfa589ba419bc85d034971f5545601` |
| $CLOAK / CloakBurner / CloakBuyback / CloakGovernor | `0x5ded55d1b995088658fd9cd7c4df7d7005a8d877` / `0x93a79e56efe7e185653c22b6e5966bd2778d48f9` / `0xc860facc4c66b4069d7dc899fb46afd3554f5dcb` / `0xe1b964433bdbee455df0edec8f129f04b9587016` |
| Cloak OTC: token list / sale factory / deal links / wanted posts | `0xfc23caeb03c30ea47f655f8a678a9e5a40f82b77` / `0x29f5298695ad46861ea0b032e8368b1440b970c9` / `0xd9c2068fd6d50b78cce938ff7ef757094fb62bbe` / `0xff8c6ba073df924d105c54145744b2f839529ff3` |
| Move routers (old vaults into the new ones): Gloam's / Cloak's launch vault / Cloak's ecosystem vault | `0xf693e718f0a5608b435a1de9f9935b728cdf7611` / `0xb7e295d0337cd7c1c82c6ca6972f1c576d37a49d` / `0x3052c60b298bbe12bccd3814747f6a0b0a4d50c6` |
| PoolManager (Uniswap v4) | `0xe2e105d3f7209a9da11f83ccf3e7398a753823f1` |

**Legacy** (kept for moving out and withdrawing; Cloak's two take no new deposits): Gloam's earlier vault
`0x89d3042390204f57b8b4F8949D3c2203E4002164`, Cloak's earlier launch vault `0x849097aa6081aa9977ceaf30b6d1cd8467b01726`
and ecosystem vault `0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d`.

The full record is in [`deployments/elysium-mainnet.json`](deployments/elysium-mainnet.json), and the SDK carries the same addresses (`deploymentFor(99901)`). Here's what's settled:
- **Fees:**
  - 1.5% of a successful raise;
  - 20% of launch pools' trading fees;
  - 0.5% on private sales out of Cloak's vaults;
  - 0.25% on private swaps out of Gloam's vault;
  - on OTC, 1% of what a seller receives and 0.5% of a deal's or a filled request's price;
  - Gloam's own 0.5% when value leaves their vault, half of it shared with Cloak.
  - The relay is free for users.
- **Caps:** Gloam's vault starts small (12 HYPE and 500 USDC per deposit), and the caps rise with Gloam. Cloak's own vaults have their own caps. The app splits bigger deposits, trades and bids to fit.
- **Keys:** one owner wallet and a separate treasury, with a multisig later.

The rest:
- what's left to do: [`docs/ROADMAP.md`](docs/ROADMAP.md);
- every engineering decision and why: [`docs/WHITEPAPER.md`](docs/WHITEPAPER.md);
- the token: [`docs/CLOAK.md`](docs/CLOAK.md).

## Also on Elysium testnet (chain `99801`)

**Since Dec 11 testnet runs the post-quantum baseline**, every contract new under its plain name, on **Cloak's copy of
Gloam's post-quantum stack**: byte for byte Gloam's mainnet post-quantum vault (apart from its PoseidonT3 address), run
by Cloak for testnet only ([`deployments/elysium-testnet-pq.json`](deployments/elysium-testnet-pq.json)). Every
contract below is source-verified on the testnet explorer. Testnet started anew: every earlier testnet contract was
cleared from the app, and only the two HYPE vaults are kept, marked **Legacy**, because their money moves into the
post-quantum vault.

| Contract | Address |
|---|---|
| Cloak's post-quantum test vault, from block 35722977 / its move router (from the test vault) | `0x7D52280545E1Ba80A057E7AA48d09567559Cc093` / `0x75751594F620A26b5Bb3B1626E5E570876654191` |
| GloamProofStage (spends written in parts) / memo board | `0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2` / `0x7612118bDE6e371a79A909dF6abCD981e5320cbC` |
| CloakFactory (every launch premium), from block 35775431 / CloakConfig / CloakV4Hook | `0x7d8f788cdfeab0180410ce03600526619006314a` / `0x6cb407dc84fe1b9af402fefd8042f6064aeb8098` / `0xee04B45343b7da5212f8e206Fe57A65cDa556a80` |
| CloakPremiumConfig (15% for 1M tCLOAK) | `0x9bfc63bdff5223ed1f0b60e356c1f01016c7b7fe` |
| CloakLaunchVault / its guard | `0xbf261e0811f13dd8216fc1e29ecc2de89c266cc1` / `0x154b127f0138e131194fc4009c35c151d4e78ea1` |
| CloakEcosystemVault / its guard | `0x4a584c5718f98b350075b458d621c49cc92b9ded` / `0x5f9fc26ee7053aab97181094cd1f503c6fbb893d` |
| CloakRouter / CloakRouterSettings / CloakTradeFee / CloakQuoter | `0xdb273648647d8d42f79d4807ee1751cadb1a9a22` / `0x2409e3adadceffe1e9f52555d43799d62179af72` / `0x4ef34db07a3edeb4d05e819fc74d0e5be439ea9e` / `0x4d7eb44e930be7a570ca5c499534ecd36f94bf80` |
| CloakBatcher / CloakBids / CloakReceive | `0x649d7ce6a1c2d704c1a05c15cd1429c7b6487e6c` / `0x03a4563a71a2c2c0397e4183211b8424cc719400` / `0x0b18720cd4f0a4a7308ae27bf932d3a9be8f30be` |
| CloakFundsGate / CloakReceiptCheck | `0xfa6fc879788f4a447a791f8803b958ac929eb924` / `0x5b0c1155d9d9d8574c8dc9038891c6eb67a01eb0` |
| CloakDropFactory / CloakEscrowDropFactory (premium) | `0x7b8234af92bee858348d92b7a1bf612c61d943d9` / `0x81620fb7b74e711ca9042cb4ff0149442f6d0b48` |
| tCLOAK / CloakBurner / CloakBuyback / CloakGovernor | `0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d` / `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` / `0x6c5ddaee0e48d6386f8517f701e2c51739b84b57` / `0x5043997e59ece60402cb4e176bfb885cf68341a8` |
| Cloak OTC: token list / sale factory / deal links / wanted posts | `0x6c4927ee0fcfcbfb44974888db9a9cbb790d3fbd` / `0xba6b3518ba4a766668b6d65880e2b20e8f19c102` / `0xc021b387fb87f7a4f5fe7ca6867c63b9b758b133` / `0x4143da124c840694c5318b0013147a0ae0d1c106` |
| Cloak's test vault (v2), **Legacy**: moves into the post-quantum vault | `0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678` |
| Cloak v1's HYPE pool, **Legacy**: withdraws to a receive address, then moves in | `0x3ACB22829bb422446caaDd8546e65ab530A53031` |
| PoolManager (Uniswap v4 on testnet) | `0x51027076df8416e42ea8438b27a0c433d9662e68` |

The full record: [`deployments/elysium-testnet.json`](deployments/elysium-testnet.json). The SDK carries the same
addresses (`deploymentFor(99801)`), and `privateConfigFor` turns them into a private account's settings. Every rule,
with its number: [`docs/RULES.md`](docs/RULES.md).

## Layout

```
contracts/          Foundry: the launch side (CloakConfig, CloakFactory, CloakAuction, CloakToken, CloakVesting, drops)
contracts-gloam/    Cloak's contracts around Gloam's vault: the launch and ecosystem vaults, the router, the trade fee and the escrows
contracts-v4/       The v4 side: CloakV4Hook and CloakV4Market, tested on the real PoolManager
vendor/gloam/       Gloam's repository, pinned. Never edited
packages/sdk/       @cloakely/sdk: launches (Cloak) and private balances (GloamPrivate)
packages/mcp/       @cloakely/mcp: an MCP server so agents can launch, bid and trade privately
services/keeper/    Reveals and settles launches, relays private actions (POST /gloam/relay), runs batch rounds,
                    holds split withdrawals (POST /schedule) and serves the vaults' leaf lists (GET /leaves)
apps/web/           The site (Vite + React), on Vercel
e2e-gloam/          End-to-end runs: anvil, forks of testnet and mainnet, and live (retired ones in e2e-gloam/RETIRED.md)
```

## For launchpads: `@cloakely/sdk`

```ts
import { Cloak, GloamPrivate, deploymentFor, gloamRelaySubmitter, privateConfigFor, provingFor } from "@cloakely/sdk";
const d = deploymentFor(99801);
const cloak = Cloak.forNetwork(publicClient, walletClient, d); // premium launches where the network has them

await cloak.createLaunch({ name: "Shade", symbol: "SHADE", /* sale, ticks, windows */ });
await cloak.bid(auction, { maxPrice, quantity }); // a hash and a drand ciphertext on chain, nothing else

// every vault, router and escrow from the record, with the provers its vaults need (post-quantum on the baseline)
const priv = await GloamPrivate.unlock(walletClient, {
  ...privateConfigFor(d), publicClient, chainId: 99801,
  provers: provingFor(d), submit: gloamRelaySubmitter(d.relayerUrl),
});
await priv.shieldHype(walletClient, parseEther("1"));           // the one public step
await priv.trade(d.whype, token, parseEther("0.25"));          // the relay sends it, your wallet never shows
await priv.batch(token, "buy", parseEther("0.37"));            // size hidden too
```

## Run it

Prerequisites: Node 22, pnpm, Foundry. In a container, Node's `fetch` needs `NODE_USE_ENV_PROXY=1`.

```bash
pnpm install && pnpm build
pnpm test                       # forge (contracts, contracts-gloam, contracts-v4) and the SDK tests
node e2e-gloam/baseline-links.mjs  # payment links on a testnet fork, real post-quantum proofs
```

The full list of end-to-end runs is in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (weekly, or by hand).

### Hosting

| Part | Where | Notes |
|---|---|---|
| Site | Vercel, root `apps/web`, one project per network: `cloak` builds `main` for oncloak.xyz, `cloak-testnet` (`CLOAK_SITE=testnet`) builds `continuous-innovation` for testnet.oncloak.xyz. Work branches (`claude/*`, `postquantum`) build no previews (`apps/web/scripts/vercel-ignore.sh`) | Env per network: `VITE_RPC_URL_99901`, `VITE_RPC_BACKUP_99901` (and `_99801`). Addresses and the keeper's URL come from the SDK, never from env |
| Keeper | Render free plan, one service per network ([`render.yaml`](render.yaml)): `cloak-mainnet-keeper.onrender.com` and `cloak-testnet-keeper.onrender.com` | Settings from the deploy records: `node scripts/keeper-env.mjs mainnet` (or `testnet`). `KEEPER_PK`, `RPC_BACKUP` and, on mainnet, `GLOAM_API_KEY` in Render's dashboard only. Sleeps when idle and wakes on the site's first request. See [docs/WHITEPAPER.md](docs/WHITEPAPER.md), section 11 |

## Honest limits

- **Hidden:** who traded, what each account holds, which trades belong together, and in batch mode each trader's size. Private sends hide the amount.
- **Visible:** an instant trade's size and direction on the public pool, a batch round's net, and the amounts of deposits and withdrawals.
- **Batch privacy needs company.** Alone in a round, your orders add up to your trade.
- **Timing can link you.** Shielding 1 HYPE and buying with exactly 1 HYPE right after is easy to connect.
- **The relay** can refuse or delay a call and sees your IP. It can't change anything: the proof binds every field. Anyone can run one.
- **Sealed bids** rely on the drand network. A threshold of its members colluding could open bids early.
- **Vault caps.** Gloam's vault caps each deposit for now. Bigger amounts go in parts, and a full vault total stops new deposits until the cap rises.
- **Not audited yet.** Cloak's own contracts are reviewed internally, and an outside audit comes next. Until then, caps stay on. Gloam's vault itself was audited by Kann.

## License

[MIT](LICENSE) © 2026 Bob Labs. Gloam's code under `vendor/gloam` and the verifiers exported from Gloam's keys keep their own licenses (GPL-3.0 headers).
