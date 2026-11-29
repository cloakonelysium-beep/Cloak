# Cloak: the live roadmap and to-do list

**This is the one list to keep up to date.** Last reviewed Nov 29, 2026, on `continuous-innovation`. It replaces the
pre-mainnet to-do lists (Nov 8 to 13), which were taken out of the repository on Nov 29 and kept in a private archive
(`cloak-private-docs.zip`, with Bob). "The archive" below means that zip.

Who does it: **Bob**, **Claude**, **Gloam**, **Kinetiq** (Elysium), or a partner. **Confirm** means it may already be
done but nothing in the repository says so.

The public roadmap is `apps/web/public/roadmap.html` (and the pitch's roadmap slide). Keep them in step with this file.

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

## Confirm (probably done, not recorded)

- [ ] **Gloam:** listing Cloak as a live partner on Elysium.
- [ ] **Claude:** Gloam sent the mainnet addresses (router, batcher, bids), so they can count Cloak's flow for the 50/50
  share of their 0.5%.
- [ ] **Bob:** the reviewers credited on X (Haider Ali, Ghost), as promised.
- [ ] **Bob:** Alchemy's site key limited to oncloak.xyz and testnet.oncloak.xyz, and the keepers on their own key.
- [ ] **Bob:** the two Cloak v1 patches applied (`v1-min-reveal-window.patch` and
  `v1-batcher-band-and-deadline.patch`, in the archive).
- [ ] **Bob:** the incident plan, both seed phrases restored from the written copies, and the monthly routine
  (the old mainnet checklist's section 8, in the archive).

## Now: security

- [ ] **The outside audit of Cloak's own contracts.** A quote is being sourced. Higher caps, Ramses,
  a $CLOAK listing in Gloam's vault and partner launchpads all wait on it.
  - `docs/AUDIT-SCOPE.md` is what the auditor gets: the launch side, about 2,720 lines, frozen at `3d5d4e2` (the code
    on mainnet; moved there on Nov 29 from `e55dde9`, which predated the GLOAK audit fixes and is no longer on any
    branch). `SECURITY.md` is the public picture of where Cloak stands on security, so it lists more.
- [ ] **A 2-of-3 Safe for the owner wallet** (Safe 1.3.0, live on Elysium). Today one software wallet owns the rules,
  both vault guards, the trade fee and the pauser.
- [ ] **Kinetiq:** how Elysium orders transactions (E-3). The docs say both "by priority fee" and "first come, first
  served". Then make the docs and the site say one thing.
- [ ] **Kinetiq:** whether Elysium has EIP-2537, so a reveal could prove a sealed bid opens to its commitment (closes W-03).
- [ ] **Bob:** the stress-test decisions: W-01 (one wallet can fill a launch's cap), W-03 (the no-reveal penalty floor,
  10% today, 25% on drops), CL-02 (a notional floor per price tick).
- [ ] **For the next contract versions** (each needs a redeploy, so batch them, and put them in the audit):
  - E-1: the drop tie draw seeded from a drand round, not `blockhash`;
  - E-2: `CloakConfig._register()` compares Elysium's block number (`ArbSys.arbBlockNumber()`), or drops the check;
  - R-04: checked `uint128` casts in the batcher's settlement;
  - R-05: the batcher checks an escrow's code before opening it;
  - W-01's fix, if chosen.

## Now: operations

- [ ] **Bob: publish the SDK and MCP server.** npm still has `@cloakely/sdk` and `@cloakely/mcp` 0.9.2 from Nov 8,
  before mainnet, so neither knows Cloak's mainnet contracts. Bump both (with the mainnet entry, the v2 READMEs and
  R-06) and publish. The MCP server's error for a missing mainnet entry already tells users to update.
- [ ] **Run the routine checks** (the routine-checks list, in the archive). Last run Nov 20.
- [ ] **Urgent, Bob: top up the mainnet keeper** `0x4039…5442`. It holds **0.018 HYPE** (Nov 29), under the 0.03
  line, and at about 0.001 HYPE a relayed transaction it can stop relaying, revealing and settling soon. The treasury
  holds only 0.0002 HYPE, so the top-up has to come from outside. The owner wallet holds 0.028 HYPE for its own calls.
- [ ] **Testnet `/api/tokenlist`** answers 503 from Vercel since Nov 17.
- [ ] **The keeper** keeps its state in memory on a free host that sleeps: budgets, locks, sends in flight and queued
  withdrawal pieces are lost on a restart. A host that doesn't sleep and state on disk (G2), then a CDN in front (G1).
- [ ] **Alchemy's free plan** reads logs only 10 blocks at a time, so log reads rely on the main RPC.
- [ ] **Recheck the open site items from the stress test** (the old hand checks, in the archive): W-10 to W-19.

## Next: product

- [ ] **Pay by card (Spicenet):** watch the first real card payment end to end (it reaches the receive address, the
  receipt check records the delivered amount, it lands in the private balance), and resume one interrupted payment
  without paying twice.
- [ ] **Deposits after a browser is cleared** (`docs/specs/BROWSER-RECOVERY.md`): choose option A, B or C.
- [ ] **v1 to v2 migration** for v1 users (the `Migration` branch, `docs/MIGRATION-V1.md`).
- [ ] **$CLOAK** (the `Cloak` branch): the five open questions in `docs/CLOAK.md`, then `CloakBuyback`.
- [ ] **Listings:** DexScreener and GeckoTerminal chain requests, the DefiLlama pull request, and the token list to the
  explorer (the message drafts are in the archive).
- [ ] **Cloak OTC** (`docs/specs/OTC.md`).
- [ ] **Launches into Ramses v3 pools**, after the audit (Ramses co-markets only on audited security). A second launch
  factory with a Ramses v3 seeder (opens the pool at the clearing price, full range) and a v3 fee locker that holds the
  position forever and splits its fees between the creator, Cloak and the position. Those launches lose private trading
  (the router and batcher are v4 only) and the anti-snipe fee. Asked Ramses for their Elysium contracts, fee tiers and
  full-range support. New contracts go into the audit scope before any deploy.
- [ ] **More swap pairs** without an aggregator: `CloakLaunchSwapV4` on Gloam's vault, after Gloam says yes.
- [ ] **The Telegram helper bot** (`docs/specs/TELEGRAM-BOT.md`): the open decisions in its section 15.
- [ ] **Solana deposits** through Relay (needs a Relay API key and a small server route).

## Later

- Confidential tokens on Elysium (a design doc first), Cloak on Solana (`docs/specs/SOLANA.md`), xStocks,
  partner launchpads, creator dashboard, private holder proofs, notifications, run-your-own keeper and relayer,
  compliance tools, a stricter security policy on the claim page, a team workspace on Slack.
- **Claude:** a smaller bundle (lighter Poseidon), and escrows that post their payout's memo in the same transaction
  (waiting on Gloam's memo board).

## Waiting on Gloam

- Open partnership items are kept outside the repository, with Bob.
- Cloak's escrows on Gloam's relay, after their review (until then Cloak runs its own relay).
- The SDK release with the change-note seed, then bump `@gloamtrade/sdk` and rerun the end-to-end parts.
