# Cloak: the live roadmap and to-do list

**This is the one list to keep up to date.** Last reviewed Dec 13, 2026 (the post-quantum section). It replaces the
pre-mainnet to-do lists (Nov 8 to 13), which were taken out of the repository on Nov 29 and kept in a private archive
(`cloak-private-docs.zip`, with Bob). "The archive" below means that zip.

Who does it: **Bob**, **Claude**, **Gloam**, **Kinetiq** (Elysium), or a partner. **Confirm** means it may already be
done but nothing in the repository says so.

The public roadmap is `apps/web/public/roadmap.html` (and the pitch's roadmap slide). Keep them in step with this file.

## The post-quantum baseline (live on mainnet Dec 12)

- **Mainnet runs it** (Dec 12, blocks 23,463,847 to 23,464,628, 35 contracts, all source-verified;
  `deployments/elysium-mainnet.json`). The keeper, the site, the SDK and the MCP server (1.0.x on npm) point at it, the
  old Cloak vaults take no new deposits, and their balances move over with the app's one-tap move. Live checks by Bob
  on Dec 13: shield, cash out, moves, $CLOAK buys and sells, private sends.
- **Dec 23: the current mainnet set** (37 contracts, source-verified), with both trade fees and trades of several notes.
  Bob's live checks: shield, a $CLOAK buy, cash out. SDK and MCP 1.1.1 point at it.
- **Testnet runs it** too (Dec 11, `deployments/elysium-testnet.json`).
- **The audit** covers the deployed commit (`docs/AUDIT-SCOPE.md`).
- **Gloam:** their post-quantum vault and move router are live with $CLOAK listed. Ask them to raise the vault's caps
  if users will pass them (600 HYPE in total, 12 per deposit).
- **The new app design** (`apps/web/src/next`, switch `newApp`) is built for testnet: a top bar, the glass balance card,
  Simple and Pro, every deposit and send way on its own page, Transactions. It draws the same actions as the sidebar
  design, which mainnet keeps until Bob switches it on. Launches, NFT drops and Governance keep their own look.
- Still open: Cloak v1's HYPE pool move on the site, the pitch page rework, the first Ramses launch, the owner wallet's
  move to a 2-of-3 Safe.

## Done since the old lists were written

- Mainnet: private from Nov 13, public from Nov 16. Every contract deployed, and all 24 source-verified on the
  Elysium explorer (Nov 13). The SDK's mainnet entry (`deploymentFor(99901)`) is in.
- NFT drops (drop factory, escrow drops, WL spot book) on mainnet.
- Both keepers on Render (`cloak-mainnet-keeper`, `cloak-testnet-keeper`), one Vercel project serving both networks
  by hostname.
- Relay bridging from 20 chains, and the Deposit page (receive address, bridge, pay by card).
- **Pay by card (Spicenet) is on** on mainnet (`VITE_SPICENET_99901=1` in Vercel). No card payment has been delivered
  yet: Spicenet's escrow still held 187.21 USDC on Nov 29, the same as on Nov 18.
- Review fixes R-01 (top-up lock), R-02 (creator refusing HYPE), R-03 (relay locks), R-06 (split withdrawals use
  the secure random source, Nov 29; ships with the next SDK release); W-08 (reveal window capped at
  7 days); O-16 (part 13's reveal window).
- CI runs `contracts/`, `contracts-gloam/` and `contracts-v4/` weekly and by hand.
- **Roles checked on chain (Nov 29):** the owner wallet owns CloakConfig and CloakTradeFee, controls both vault guards
  and is the launch pauser, with nothing pending anywhere; the treasury receives the config's, the trade fee's and the
  hook's fees. The deployer holds no role and about 0.00009 HYPE (dust), so it's retired. The hook's one-time admin
  is spent (its factory is set).
- The Vercel firewall on the `cloak` project (its settings are in the archive), and Alchemy as the backup RPC.
- Testnet runs Cloak's own test vault, so no Gloam testnet vault is needed.
- **Answered on chain (Nov 29):** Elysium mainnet has EIP-2537 (BLS12-381 addition and pairing both return correct
  results), and it orders transactions first come, first served (in 40 recent blocks, none was sorted by priority fee).
- **Settled since:** W-01 is accepted for the beta, W-03's floor is 20% and built, CL-02 is by design (the creator sets
  the minimum price), R-04 and R-05 need no change (`SECURITY.md`), W-11 is fixed (a link over the balance says so),
  O-14 and O-16 are fixed, C-14 is by design, and graduation is out for the beta.
- **No longer needed:** the two Cloak v1 patches and the v1 to v2 move. v1 only ever ran on testnet and was retired on
  Nov 22; its pool holds 14.0026 testnet WHYPE, which is play money.
- **The token list answers again on both networks** (Nov 29, `1d1ef6b` on `main`). It had answered 503 since Nov 17
  on testnet and on mainnet by Nov 29, because the site's server routes read only Kinetiq's public RPC; every route
  now falls back to the backup RPCs.
- Gloam's SDK (0.9.1, Nov 23) names the mainnet memo board Cloak deployed, so Gloam's app and Cloak share it.

## Confirm (probably done, not recorded)

- [ ] **Gloam:** listing Cloak as a live partner on Elysium.
- [ ] **Claude:** Gloam sent the mainnet addresses (router, batcher, bids), so they can count Cloak's flow for the 50/50
  share of their 0.5%.
- [ ] **Bob:** the reviewers credited on X (Haider Ali, Ghost), as promised.
- [ ] **Bob:** Alchemy's site key limited to oncloak.xyz and testnet.oncloak.xyz, and the keepers on their own key.
- [ ] **Bob:** the incident plan, both seed phrases restored from the written copies, and the monthly routine
  (the old mainnet checklist's section 8, in the archive).

## Now: security

- [x] **The outside audit of Cloak's own contracts.** Phage Security (Dec 15) and Shieldara (December) are done, and
  their fixes are on mainnet since Dec 23. Shieldara confirmed all 11 of its fixes. **No more audits are planned (Bob, Dec 23).**
  Not covered by them: CloakRouter's newer code, which `/security` says.
  - **Unfrozen (Bob, Dec 9).** No auditor yet, so `3d5d4e2` (the code on mainnet) is no longer frozen. The scope in
    `docs/AUDIT-SCOPE.md` gets rewritten for the post-quantum baseline, and the audit freezes that commit instead.
    `SECURITY.md` is the public picture of where Cloak stands on security, so it lists more.
- [ ] **A 2-of-3 Safe for the owner wallet** (Safe 1.3.0, live on Elysium). Today one software wallet owns the rules,
  both vault guards, the trade fee and the pauser.

## Now: operations

- [ ] **Gloam partner arrangement.** Kept outside the repository, with Bob.
- [ ] **Bob: publish the SDK and MCP server.** npm still has `@cloakely/sdk` and `@cloakely/mcp` 0.9.2 from Nov 8,
  before mainnet, so neither knows Cloak's mainnet contracts. Bump both (with the mainnet entry, the v2 READMEs and
  R-06) and publish. The MCP server's error for a missing mainnet entry already tells users to update.
- [ ] **Run the routine checks** (the routine-checks list, in the archive). Last run Nov 20.
- [x] **Mainnet keeper topped up**: `0x4039…5442` holds 1.07 HYPE (read Dec 9).
- [ ] **The keeper's state in memory: not needed now** (Bob, Dec 9). Queued withdrawal pieces survive a restart because
  the app keeps its own copy and hands back any the keeper forgot; a restart only resets the hourly gas counters and the
  duplicate-send locks (worst case one send that fails on chain). Revisit if traffic grows (G2, then a CDN, G1).
- [ ] **Alchemy's free plan** reads logs only 10 blocks at a time, so log reads rely on the main RPC.
- [x] **Site items from the stress test** (Dec 9, on `continuous-innovation`): W-12 a link share under 0.0001 of its
  token is refused; W-15 the bid card's default price has at most 6 significant digits; W-16 a launch pool too thin to
  trade says why; W-18 one amount check on every page ("Use at most N decimal places", nothing rounded quietly); W-19 a
  missing or damaged link logs nothing. W-14 no longer happens (the chart sits inside its card at 1280 px).
- [ ] **Documented, not fixed:** W-10 (a reload while a withdrawal says "Proving…" sometimes didn't unlock within 90 s,
  seen twice, never reproduced, no funds affected) and W-17 (the first unlock shows no sync progress). Recheck after
  the post-quantum prover lands, since both are about proving and syncing.
- [x] **The private account no longer depends on the signature's form** (Dec 9, research note 22): every form is
  searched for an existing account, new accounts use the standard form, and a wallet that signs differently each time
  is refused. The first sign-in on a device asks for the signature twice.

## Next: product

- [x] **Sign in (on mainnet Dec 31; decided, Bob Dec 18):** Google through Privy, the C1 way (Privy's embedded wallet makes the private
  account), plus the post-quantum passkey option, both per the Dec 8 login spec (research note 20). No migration of
  existing accounts unless the community asks. Before building C1: Privy confirms it keeps no readable record of the
  embedded wallet's signatures. Passkey: nothing stored, the passkey syncs through Google or Apple (spec decision 3).
  Built on `logins` (Dec 19), spec `docs/specs/LOGINS.md`; its two optional recovery paths (an encrypted passkey backup and
  a recovery phrase) wait on what testnet shows.
- [x] **Sign in with Google (on mainnet Dec 31).** Open a Cloak private account without a wallet app: Google sign-in
  makes an embedded wallet (Privy is already in the site for Spicenet; it needs Cloak's own Privy app id), and that
  wallet signs the usual account message, so it's the same private account on every device that signs in. Say plainly
  on the page that Google and the wallet provider know who signed in (they can't see what the private account holds or
  does), and offer exporting the wallet's key. Mainnet and testnet.
- [x] **$CLOAK in Gloam's vaults (done, Bob Dec 18).** Once $CLOAK exists, ask Gloam to list it in their launch vault so it can be
  held and traded privately on Gloam's side too. Pick its home vault first: Cloak's router always sends a token to the
  vault it's listed in, and listings are permanent.
- [ ] **Pay by card (Spicenet):** watch the first real card payment end to end (it reaches the receive address, the
  receipt check records the delivered amount, it lands in the private balance), and resume one interrupted payment
  without paying twice.
- [ ] **Deposits after a browser is cleared** (`docs/specs/BROWSER-RECOVERY.md`): choose option A, B or C.
- [ ] **$CLOAK** (the `Cloak` branch): the five open questions in `docs/CLOAK.md`, then `CloakBuyback`.
- [x] **Listings (done, Bob Dec 18):** DexScreener, GeckoTerminal and DefiLlama. Was: the chain requests, the pull request, and the token list to the
  explorer (the message drafts are in the archive).
- [ ] **Cloak OTC** (`docs/specs/OTC.md`).
- [ ] **Launches into Ramses pools** (branch `ramses`, `docs/specs/RAMSES-LAUNCHES.md`). Built and tested on the branch,
  Dec 5:
  - **The choice:** a creator picks, per launch, a Uniswap v4 pool (the default) or a 2% Ramses pool.
  - **`CloakRamsesSeeder`:**
    - opens the pool at the clearing price and keeps the position forever;
    - splits fees 80 / 20 between the creator and Cloak;
    - falls back to the 1% tier, then a Cloak v4 pool, if a pool was griefed.
  - **Private trading included:** router V5's CL route, and launch vault 2 lists the Ramses factory.
  - **What's lost:** the anti-snipe fee, which needs a hook.
  - **Security review:** a review kept privately, with two findings fixed.
  - **Testnet:** Ramses' contracts exist only on Elysium mainnet, so the parts that call them run on a mainnet fork
    (`part32` and the fork tests). Cloak's own side follows the usual path: the `ramses` branch, then
    `continuous-innovation` (testnet).
  - **Ramses answered (Deez, Dec 7, `docs/specs/RAMSES-LAUNCHES.md` section 6).** What's left:
    - the licence OK in writing (they said "totally fine", informally), Bob's call;
    - on Elysium, whether LPs in a gauged pool keep the swap fees as well as the RAM (the seeder collects and splits
      both 80 / 20, so it's covered either way);
    - listing is a manual step per launch: send Ramses the token address and a PNG logo.
  - **Mainnet: waits for the post-quantum vaults (Bob, Dec 7).** Nothing Ramses goes to mainnet until Gloam's new
    vaults are live (`docs/specs/POSTQUANTUM-CONTRACTS.md`). Private trading of Ramses launches needs router V5 and
    launch vault 2, and launch vault 2 is a new BN254 vault. Everything Ramses is built and perfected on `ramses`
    first, then goes to testnet.
  - **Audit:** the new contracts join the audit scope before mainnet.
- [x] **More swap pairs**: covered by router V5 (every pool kind, all three vaults, private swaps between any listed tokens).
- [x] **Cloak OTC on testnet** (Dec 9): token sales, deal links, wanted posts, gasless sales, page `/app/otc` (`docs/specs/OTC.md`).
- [ ] **Short addresses only (built Dec 22, testnet only until Bob switches mainnet on):** every account gets a 36-character `gloamr3.`
  address, written once on Base by Cloak's keeper (a cent or two each), and long addresses leave the UI completely
  (`docs/specs/SHORT-ADDRESSES.md`). Gloam names stay an extra people buy for themselves; paying `@names` is built
  (`docs/specs/NAMES.md`, including whether a name is worth $GLOAM).
- [ ] **On-ramps and off-ramps (research, Dec 19):** getting money in and out of the private balance in local
  currency (naira and dollars first), studied with the research session (`docs/research/21-RAMPS-NGN-USD.md`, not
  yet committed while the audit freeze lasts). Builds on what exists: card payments (Spicenet), Relay deposits from
  exchanges and other chains, and the optional bridge-out off-ramp through Relay. To plan once the research lands.
- [ ] **Every relay action under $1 (Bob, Dec 23, after mainnet):** the gas Cloak pays for one private action, trades
  included, always below $1. Costs, ideas and order in `docs/FEE-OPTIMIZATION.md`.
- [ ] **Announce one by one after the mainnet deploy (Bob, Dec 23):** governance is on from Dec 30, passkey and Google sign-in from
  Dec 31. Names are hidden on mainnet until he says so. OTC is hidden again since Dec 30, no date set; its contracts and page stay (`docs/MAINNET-LAUNCH.md`, "Announcing features one by one").
- [ ] **Buying a name on Cloak (built Dec 23, off until Bob sets the prices):** a Names page, paid in HYPE from the private
  balance. Cloak's relay buys it in Gloam's registry (`docs/specs/NAMES.md`). Left: renewing a name from Cloak, needed
  before the first one runs out in December 2027.
- [ ] **FAST, auto-shield and names (built Dec 19, on testnet):** payments about 10 s instead of 17, received money
  shown at once, receive addresses found and moved in on any device, `@name` and short addresses on Send
  (`docs/specs/FAST.md`, `AUTO-SHIELD.md`, `NAMES.md`).
- [ ] **The Telegram helper bot** (`docs/specs/TELEGRAM-BOT.md`): the open decisions in its section 15.
- [x] **Solana deposits** through Relay (Dec 9, on `continuous-innovation`): USDC, USDT and SOL from Solana to a
  one-time deposit address. The key stays on the server (`api/relay-quote.js`), and the bridge offers Solana only
  when that endpoint says it holds one. **Bob: `RELAY_API_KEY` must be set on Vercel** for it to appear.

## Later

- **Vote with a $CLOAK/HYPE liquidity position** (D-17, Bob Dec 11): lock pool shares instead of plain $CLOAK, earn the
  pool's trading fees, and vote with the $CLOAK part of the position, priced over time. Opt-in, with a plain warning
  about getting back a different mix. Built only once governance has traction.
- Confidential tokens on Elysium (a design doc first), xStocks, partner launchpads, creator dashboard, private holder
  proofs, run-your-own keeper and relayer, a stricter security policy on the claim page, a team workspace on Slack.
  Off the list (Bob, Dec 18): Cloak on Solana (for now), compliance tools (Gloam handles compliance), notifications
  (live).
- **Claude:** a smaller bundle (lighter Poseidon), and escrows that post their payout's memo in the same transaction
  (waiting on Gloam's memo board).

## Open problems (parked, decided by Bob)

Kept open on purpose (Dec 3, 2026); nothing is built for them until Bob decides. Details:
`docs/specs/TRADE-SPLITS-AND-FEES.md`.

- [ ] **Trades in several parts (the multi-note router).** One trade spends one note and Gloam's circuits never merge
  notes, so a much-used balance trades in many parts. A new router that spends several notes in one swap is
  deployed on testnet (Dec 22, `CloakRouter` in `deployments/elysium-testnet.json`). Next: live trades there, then the
  auditor's review before mainnet. **Bob.**
- [x] **$CLOAK's holder fees in Gloam's vault.** Closed Dec 11 (D-25): Gloam sends that HYPE to Cloak's buyback
  through its next Elysium vault.

## Waiting on Gloam

- Open partnership items are kept outside the repository, with Bob.
- Cloak's escrows on Gloam's relay, after their review (until then Cloak runs its own relay).
- A claim hook in Gloam's next Elysium vault, sending the HYPE that $CLOAK pays on $CLOAK held in the vault to
  Cloak's buyback (D-25, Gloam's proposal, Dec 11). Cloak sends the buyback's mainnet address once it's deployed.
- The SDK release with the change-note seed, then bump `@gloamtrade/sdk` and rerun the end-to-end parts.
