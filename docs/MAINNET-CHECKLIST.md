# Mainnet checklist: private mainnet, then public

> **History, not the current plan.** This is the checklist of Nov 10 to 13, before the mainnet deploy. Many boxes here were done without being ticked. For what's live and what's left, see [`docs/ROADMAP.md`](ROADMAP.md).

Nov 10. Everything to do from now until the public launch, in order. **Private mainnet** means it's real and live on Elysium mainnet, but only the team knows the URL and uses it, with small amounts. Public goes live only when every box above "Public launch" is ticked.

Who does it: **Bob**, **Claude**, or **Gloam**.

**Mainnet sweep (Nov 13).** Checked on chain: Uniswap's PoolManager, Universal Router and Permit2, Multicall3, Gloam's
vault, guard, verifiers and Poseidon (all as our config names them), USDC, KNTQ and WHYPE, and Gloam's live limits
(HYPE 12 / 600, USDC 500 / 25,000, KNTQ 1,400 / 70,000). Pools: the deepest hookless HYPE/KNTQ pool is 0.3% / 60 (about
33,900 HYPE in range) and the deepest hookless HYPE/USDC pool is 0.3% / 60 (about 7,260 HYPE), both already in the
config. Deeper HYPE/USDC and USDC/KNTQ pools exist but use other projects' hooks, which Cloak's router refuses by
design, so USDC to KNTQ goes USDC → HYPE → KNTQ in one private swap (tested in part 22). Fixed in the sweep: the
keeper's network (it always signed for testnet), the mainnet explorer (missing from the SDK's chain), the wallet menu's
explorer link, every testnet-only line on the site (wallet setup, faucet links, play-money notes, the app's welcome,
the Docs quickstart and samples), and the hosted MCP, which now answers for mainnet once the SDK has its deployment. The rehearsal of every deploy step is `e2e-gloam/part22-mainnet-fork.mjs`. It runs on a fork of mainnet against Gloam's real vault and passes.

---

## 1. Before anything is deployed

- [ ] **Bob:** send the reply to Gloam, with the treasury address filled in (from step 2).
- [x] **Gloam:** the memo board. Gloam's CEO (Nov 12): Cloak deploys `GloamPayMemo` unchanged on Monday Nov 16 and sends
  Gloam the address and deploy block; Gloam checks the bytecode and points their app at the same board (MAINNET-DECISIONS H3).
- [x] **Gloam:** HYPE and KNTQ open in their vault (HYPE 12 / 600, KNTQ 1,400 / 70,000). Executed the morning of Nov 13; checked on chain.
- [x] **Bob:** a backup RPC endpoint (Nov 12): Alchemy, for mainnet (99901) and testnet (99801). Set on Vercel as
  `VITE_RPC_BACKUP_99901` / `VITE_RPC_BACKUP_99801` and on the testnet keeper as `RPC_BACKUP` (dashboard only, it
  carries a key). The mainnet keeper gets the mainnet URL the same way.
  - [ ] Alchemy's free plan answers `eth_getLogs` only 10 blocks at a time, so it covers reads, quotes, sends and
    receipts, not log reads. A paid plan lifts that; until then, log reads rely on the main RPC.
  - [ ] In Alchemy's dashboard, limit the site's key to oncloak.xyz and testnet.oncloak.xyz (it is visible in the
    site's code), and give the keepers their own key.
- [ ] **Bob:** decide whether v2's keeper runs the NFT drops on mainnet (`DROPS`), or leaves them for later.

## 2. Wallets and keys

Four wallets. Each is created fresh, never reused from v1 or testnet, and never pasted in chat or committed.

- [ ] **Owner wallet** (software wallet, its own seed phrase):
  - Write the seed down and keep it offline in two places.
  - Use it only in its own browser profile, never connected to other sites.
  - It controls both vault guards, pauses launches, lists outside tokens, owns the launch rules and the trade-fee settings.
  - **Fund with 0.2 HYPE** for its own calls: accepting ownership, listing tokens, any change.
- [ ] **Treasury wallet** (software wallet, a separate seed phrase, kept the same way):
  - Receives the 1.5% launch fee, the 20% trading share, the 0.25% trade fee and Gloam's monthly share.
  - **Needs no funding.** Note its address for step 1 and the configs.
- [ ] **Deployer key**: a fresh key used only for the deploys, then emptied and retired.
  - **Fund with 0.5 HYPE.** The fork rehearsal used about 0.05 HYPE in all (launch factory 0.015, everything else 0.031, memo board a little), so 0.5 is a 10x margin.
  - It never gets any role: the deploy hands every role to the owner wallet.
- [ ] **Keeper and relay key**: a hot key, held only in Render's dashboard.
  - It sends users' private actions, reveals bids, settles launches and rounds.
  - **Fund with 3 HYPE** to start (each relayed transaction costs about 0.001 HYPE), topped up monthly from the treasury.
  - If it leaks, only that gas money is at risk.

**Total to buy:** about **3.7 HYPE**, about $270 at $73.

## 3. Fill in the mainnet configs

**Claude**, from the example files, with Bob's addresses:
- [ ] `deployments/elysium-mainnet-v2-factory.input.json`:
  - `owner` = the owner wallet;
  - `treasury` = the treasury wallet;
  - `vaultVerifier` = Gloam's verifier `0x2905...FcEf`.
  - Already set: the launch fee 1.5%, the bid caps 100 / 10,000 HYPE, the hook's fees.
- [ ] `deployments/elysium-mainnet-gloam.input.json`:
  - `safe` and `pauser` = the owner wallet;
  - `feeRecipient` and `tradeFee.treasury` = the treasury wallet;
  - `memoBoard` = Gloam's, or ours from step 4.
  - Already set: Gloam's vault, verifiers and Poseidon; the trade fee 0.25%; vault fees 0; USDC and KNTQ in Gloam's vault; the ecosystem rules and floors.
- [x] **Claude:** the final rehearsal (Nov 13), on one fork of mainnet with the real configs and wallet addresses: memo
  board (code matches Gloam's build), launch factory (0.016 HYPE; the owner wallet accepts its rules), partner deploy
  (0.031 HYPE; checked against Gloam's real vault, verifiers and pools; the owner wallet takes both guards), then GLOAK's
  maker and the owner wallet's door call (born with its zone, admin the owner wallet, the router treats it as
  private-only). About 0.05 HYPE in all. Part 22 (real proofs, trades on the real pools) also passed the same day.
  `factory` and `v4Hook` now come from the factory record (`factoryRecord`), so nothing is edited by hand between steps.

## 4. Deploy (private, in this order)

Each step prints what it deployed and reads it back.
Each step also runs once: on Elysium mainnet the factory, partner, GLOAK and drops scripts stop before sending anything
if their record in `deployments/` already names contracts with code on chain (`refuseRedeploy` in `e2e-gloam/lib.mjs`,
after Gloam's own guard of Nov 10). `CLOAK_ALLOW_REDEPLOY=1` deploys a second set on purpose; fork rehearsals aren't checked.
- [ ] **Memo board** (moved up from Monday to the mainnet deploy, Nov 13): Gloam's `GloamPayMemo`, unchanged, from the
  deployer. `deploy-memo.mjs` checks the code against Gloam's build and writes `memoBoard` into the partner config; send
  Gloam the address, block and code hash it prints so they can match it and use the same board.
  ```bash
  node e2e-gloam/deploy-memo.mjs --config deployments/elysium-mainnet-gloam.input.json --deployer 0xBCB87773362387812532a1403d8F75D4E13F259d
  ```
- [ ] **Launch factory and hook:**
  ```bash
  node e2e-gloam/deploy-v2-factory.mjs --config deployments/elysium-mainnet-v2-factory.input.json
  ```
  Run it with the deployer key in the environment. Writes `deployments/elysium-mainnet-v2-factory.json`.
- [ ] **Owner wallet:** accept the launch rules (`acceptOwnership()` on the config; the script prints the call).
- [ ] **Vaults, router and escrows:**
  ```bash
  node e2e-gloam/deploy-partner.mjs --config deployments/elysium-mainnet-gloam.input.json --out deployments/elysium-mainnet-gloam.json
  ```
  It deploys and checks:
  - our vaults against Gloam's real verifiers and Poseidon;
  - USDC's and KNTQ's real pools;
  - Cloak's own WHYPE, the launch vault, the ecosystem vault, the trade-fee settings, the router, batch rounds, bids, receive addresses, the funds gate and the receipt check.
- [ ] **Owner wallet:** accept control of both vault guards (`acceptController()` on each; the script prints both calls).
- [ ] **NFT drops** (rehearsed Nov 13 on a mainnet fork, 0.013 HYPE): drop factory, WL spot book and escrow drops on v2's
  mainnet config, no owner on any. Reads the config from the factory record.
  ```bash
  node e2e-gloam/deploy-drops.mjs --config deployments/elysium-mainnet-drops.input.json
  ```
- [ ] **Deployer:** send what's left to the treasury, then retire the key.
- [ ] **Claude:** check every role on chain:
  - the guards' controller, the config's owner and the trade fee's owner are the owner wallet;
  - the treasury is set everywhere;
  - the deployer holds nothing.
- [x] **Claude:** verify every contract's source on the explorer. Done Nov 13: all 24 mainnet contracts (factory set, partner
  contracts, drops, GLOAK's maker and the memo board) verified on elysium.kinetiq.xyz/explorer through its Blockscout API
  (`forge verify-contract --verifier blockscout --verifier-url https://elysium.kinetiq.xyz/explorer/api/`), each first
  matched byte for byte against our builds. Launches and drops made later by the factories share verified code.
- [ ] **Claude:** add the mainnet entry to the SDK (`scripts/sdk-entry.mjs` prints it into `packages/sdk/src/deployments.ts`).
- [ ] **Claude:** send Gloam the mainnet addresses (router, batcher, bids), so they can count our flow for the 50/50 share.

## 5. Hosting (private)

- [ ] **Bob:** a new Render service for the mainnet keeper, from `render.yaml` with mainnet values.
  - `node scripts/keeper-env.mjs mainnet` prints every setting from the deploy records, `CHAIN_ID=99901` included. The
    keeper now picks its network from `CHAIN_ID` and refuses to start if the RPC is a different chain (until Nov 13 it
    always signed for testnet, so a mainnet keeper would have failed every transaction).
  - **Claude** prepares the mainnet block: `FACTORY`, `START_BLOCK`, `GLOAM_VAULT` and its block, `GLOAM_LAUNCH_VAULT`, `GLOAM_ECOSYSTEM_VAULT`, `GLOAM_MEMO`, `GLOAM_ESCROWS`, `GLOAM_BATCHER_V4`, `GLOAM_FUNDS_GATE`, `RPC_URL`.
  - **Bob** sets the secrets in the dashboard only: `KEEPER_PK` and `RPC_BACKUP`.
  - Also `TRUSTED_PROXY_HOPS=1`, `CORS_ORIGINS` (the mainnet site's domain) and `DROPS` (step 1).
- [ ] **Bob:** the mainnet site is the same Vercel project as testnet (`cloak`): the site picks its network from the
  address it's opened at (`apps/web/api/_net.js`): oncloak.xyz and www are mainnet, everything else testnet.
  - Add `oncloak.xyz` (and `www.oncloak.xyz`) to the project's domains.
  - Per-network settings carry the chain id: `VITE_RPC_URL_99901`, `VITE_RPC_BACKUP_99901` (and `_99801` for testnet).
    The keeper's address comes from the SDK's record (`relayerUrl`), so it needs no setting.
  - Never set `VITE_CHAIN_ID` on this project: it would pin both addresses to one network.
- [ ] **Bob:** keep it private until public launch. Password protection would cover testnet too (one project), so leave
  oncloak.xyz unattached until launch and test mainnet on a private address (Claude adds it to `MAINNET_HOSTS`).
- [ ] **Claude:** check the keeper's `/health`: awake, the right factory and vaults, enough gas.
- [ ] **Claude:** check RPC failover on the hosted site and keeper by breaking the main URL once.

## 6. Private mainnet tests (small amounts, real money)

Test with a team wallet and 1 to 5 HYPE. For each step, check the result on chain and in the app.
- [ ] **Shield** HYPE and USDC, including one amount over the cap (it should go in parts).
- [ ] **Private swaps:**
  - HYPE to USDC and back;
  - USDC to KNTQ and back;
  - one swap big enough to split into parts.
- [ ] **A test launch**, small, with a short window. Then:
  - a public bid and a private bid, including one big enough to split into several sealed bids;
  - reveal and settle;
  - check the pool opens at the clearing price.
- [ ] **After the launch:**
  - private buy and sell of the launch token;
  - a batch round;
  - claim the creator's proceeds and trading fees.
- [ ] **Fees land where they should:**
  - the launch fee and 20% of the pool fees in the treasury;
  - 0.25% of a launch-token sale in the treasury, in HYPE;
  - no token fees anywhere.
- [ ] **Receive address:**
  - a plain payment in, collected into the private balance;
  - a Relay bridge in from another chain, small.
- [ ] **Send privately**, a payment link, and a withdrawal, including a withdrawal in pieces over time.
- [ ] **NFT drop**, if `DROPS` is on.
- [ ] **Agents:** one private swap through the MCP server, against mainnet.
- [ ] **Recovery:**
  - open the account on a second device from the same wallet;
  - check balances and pending items come back.
- [ ] **The keeper:**
  - restart it mid-launch, and check reveals and settlement still happen;
  - check gas use against the 3 HYPE.

## 7. UI and UX pass (after hosting, with Bob's new designs)

- [ ] **Bob:** the new look (designs to come). **Claude** applies them.
- [ ] **Claude:** friendly errors everywhere, like v1. No raw error text reaches a user.
- [ ] Every page on a phone and a laptop, light and dark:
  - landing, launches, launch page, create, trade, portfolio, receive, links, drops, docs, roadmap.
- [ ] The words that matter:
  - the 12 HYPE parts lines (few words);
  - whose vaults are whose;
  - fees and caps;
  - "not yet audited, with caps".
- [ ] Remove anything testnet-only from the mainnet site: the faucet, testnet wording, test tokens.
- [ ] The docs page lists every mainnet contract with explorer links.
- [ ] Load time on a slow phone connection. The 12 MB circuit download should say what it's doing.

## 8. Operations, before going public

- [ ] **Watch:**
  - the keeper's gas;
  - Gloam's vault totals (600 HYPE shared);
  - the relay's hourly budget;
  - the keeper's `/health`.
- [ ] **Incident plan** (all owner wallet, all instant):
  - stop new launch admissions (pauser);
  - stop ecosystem listings;
  - lower a vault's caps to 0;
  - lower the trade fee.
  - Withdrawals never close.
- [ ] **Seed phrase check:** both seeds restore their wallets from the written copies.
- [ ] **Monthly routine:**
  - check Gloam's statement against the chain;
  - top up the keeper;
  - run the buyback once $CLOAK trades.

## 9. Public launch

- [ ] Every box above is ticked, and the private tests ran clean for at least a few days.
- [ ] **Bob with Gloam:** the announcement, drafted together and sent to them first.
- [ ] Remove the password from the site, and point the main domain at it.
- [x] **The domain.** oncloak.xyz for the site and keeper.oncloak.xyz for the keeper: every reference in the site, SDK, MCP server, keeper and docs now says so. The private-account signing message (`packages/sdk/src/private/crypto.ts`) says oncloak.xyz too, changed before any v2 launch: it must never change after mainnet, since its text derives every user's private account.
- [x] **The source link.** The site links to cloakonelysium-beep/Cloak by default (Nov 12); `VITE_GITHUB_URL` still overrides it. Republishing `@cloakely/sdk` and `@cloakely/mcp` with v2's READMEs is still to do (Bob).
- [ ] Update the docs, roadmap, pitch and SDK README to "live on mainnet, with caps". Never say "audited" for Cloak's own contracts until the audit is done.
- [ ] Credit the reviewers on X (Haider Ali, Ghost), as promised.
- [ ] Gloam lists Cloak as a live partner on Elysium.

## After public launch

- **Migration from v1 to v2**, so v1 users see their HYPE has a clear way across and nobody thinks it went missing:
  a "Move to v2" flow on the site that finds a user's v1 private balance, withdraws it from the v1 vault and shields it
  into v2 in one guided step, plus a notice on v1's pages and in the docs. Withdrawals from v1 never close, so nothing
  is at risk meanwhile; this is about making the way across obvious.
- **Testnet: a migrate step for redeploys.** Each testnet redeploy points the site at new vaults, so private balances in
  the old ones stop showing (Nov 13: about 0.5 HYPE of Bob's test HYPE). Add a "balances in earlier vaults" check that
  lists them and withdraws them, reusing the v1 to v2 flow.

- The audit of Cloak's own contracts (Gloam is asking their reviewer for a quote), then higher bid caps.
- HYPE caps rising with Gloam, with real usage numbers.
- $CLOAK (`docs/CLOAK.md`), then `CloakBuyback`.
- xStocks, Spicenet and GLOAK (the roadmap).
