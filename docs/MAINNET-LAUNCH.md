# Mainnet launch day: the post-quantum baseline

The steps in order, each with who does it and how to undo it. Everything before step 1 is done and tested (Dec 11, review fixes Dec 12):
the deploy rehearsed on a mainnet fork (21 of 21 checks), every flow on that fork with real post-quantum proofs on
Gloam's live vault (29 of 29), the security review and the final sweep before the freeze.

## Before

- Bob's go-ahead.
- The deploy wallet (`0xBCB8…259d`) holds about **0.12 HYPE**. The Dec 23 rehearsal (OTC and both trade fees
  included, 25 of 25 checks) used 140M gas, 0.070 HYPE at mainnet's 0.5 gwei. The 0.0046 first quoted was a fork whose base fee had drifted far below mainnet's (review Q-4).
  The script refuses to start under the rehearsal's gas times today's price plus half (about 0.105 at 0.5 gwei).
- In Render's dashboard, on `cloak-mainnet-keeper`: the secrets `KEEPER_PK` and `RPC_BACKUP` are there, and add
  `GLOAM_API_KEY`. Secrets are "sync: false", so no merge can overwrite them, and today's keeper ignores the new one.
  Nothing else is changed in the dashboard: every other value comes with the merge (step 5).
- The keeper wallet (`0x4039…5442`) holds at least 5 HYPE (what a private action really costs is under the caps below). The relay stops at 0.05 (`GLOAM_RELAY_RESERVE`), kept for
  reveals and settles.
- A clean checkout of the frozen commit. The script refuses uncommitted changes under `contracts`, `contracts-v4`
  and `contracts-gloam`, and builds all four contract trees itself before it reads any bytecode.
- A fresh rehearsal against today's chain, clean. It also checks Gloam's vault code against `vendor/gloam`:

  ```bash
  node e2e-gloam/deploy-baseline-mainnet.mjs --rehearse
  ```

  ```bash
  SCRATCH=/tmp NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-baseline-flows.mjs
  ```

## Bob's checklist before the merge (Dec 12)

1. **Deploy wallet** `0xBCB8…259d` topped up to 0.12 HYPE (it had 0.0858 on Dec 23; the script refuses under about
   0.105 at 0.5 gwei).
2. **Vercel takes deploys again.** It hit the free plan's 100 a day on Dec 12. Redeploy the testnet project's latest
   commit from the dashboard: if it builds, the limit has cleared. Never merge to `main` while Vercel refuses, or the
   keeper switches and the site doesn't.
3. **Render, `cloak-mainnet-keeper`:** add the secret `GLOAM_API_KEY` (today's keeper ignores it).
4. **A private copy of the keeper's Environment page** (names and values, never the secrets), for a revert.
   `GLOAM_ESCROWS` on mainnet comes from `render.yaml`, so the merge sets it by itself: the six new escrows (router,
   batcher, bids, receive, funds gate, governor) and the six old ones, kept for refunds and claims. Any address added
   by hand in the dashboard is replaced by the merge: tell Claude which it was, so it goes into
   `scripts/keeper-env.mjs`. (On testnet `GLOAM_ESCROWS` is set by hand in the dashboard, sync false.)
5. **A fresh chain snapshot** the same day: `NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-snapshot.mjs --write`.
6. **The pause post on X** (the Poster session's draft), then the merge, then Bob's own tests, then the "we're back"
   post.
7. **Vercel, the mainnet project (`oncloak.xyz`), Environment Variables:** add `GOVERNORS_99901` with the new
   `CloakGovernor`'s address from step 1's record (Claude gives it to you). Without it, comments on proposals stay off.
   Nothing else changes in Vercel: the site reads every address from the SDK.
8. **Nothing to decide on OTC or the testnet runs** (Bob, Dec 12: everything on testnet goes to mainnet, each flow
   run live on testnet first). OTC is in the deploy (step 1): the token list with $CLOAK, USDC and KNTQ, owned by the
   owner wallet, fees 1% and 0.5% to the buyback. Batch rounds, receive addresses, the buyback and OTC ran live on
   testnet (`e2e-gloam/live-testnet-flows.mjs`, `e2e-gloam/otc-live.mjs`).

**The pause on `main` (Dec 12, commit `29e8ac8`):** the site on `main` greys out every way to put money in (shields,
deposits, private sends and trades, links, launches, bids, drops) while withdrawals, claims and refunds work. UI only,
one switch: `PAUSED` in `apps/web/src/pause.tsx`. The launch merge (step 6) will conflict on those ten files: take
`postquantum`'s side for each (the new site has no pause), and drop `pause.tsx`.

## After the merge (Dec 12 plan)

1. Bob's own tests on the live site pass (step 8 below needs that first).
2. **Freeze:** no more commits on `postquantum`. Claude writes the frozen commit into `docs/AUDIT-SCOPE.md`, runs the
   GitHub test run (CI) once on it, and puts its link there too. CI is GitHub running every test on its own machines,
   so the auditor sees they pass on exactly that commit, not only on ours.
3. Bob sends `docs/AUDIT-SCOPE.md` to the auditor (the scope only: no review reports or known issues), and makes the
   announcements.

## The steps

Render's Blueprint syncs `main`'s copy of `render.yaml`, and the mainnet keeper builds from `main`. So the keeper's new
code and its new values must reach `main` in **one** merge (review Q-1, Q-2). Changing the values first would run
today's keeper (64 KB relay limit) against the new contracts. Merging first would run the new keeper on old values.

| # | Step | Who | Undo |
|---|---|---|---|
| 1 | Deploy: `CLOAK_MAINNET_GO=1 DEPLOYER_PK=… node e2e-gloam/deploy-baseline-mainnet.mjs`. Writes `deployments/elysium-mainnet.json`, and `elysium-mainnet.partial.json` as it goes. If it stops part way, nothing points at what it made, so run it again from the top | Claude, with the deploy wallet's key from the environment | Nothing points at it yet |
| 2 | The owner wallet accepts what it's offered: `acceptVaultOwnership` on both new guards, `acceptOwnership` on both new CloakConfigs (listed under `ownerStillToAccept` in the record) | Bob, the owner wallet (`0x430c…`) | None needed |
| 3 | Verify every contract on the explorer (`NET=mainnet node e2e-gloam/verify-baseline.mjs`) | Claude | None needed |
| 4 | The SDK's mainnet entry: `node scripts/mainnet-record.mjs --write`, rebuild, SDK tests | Claude | Revert the commit |
| 4b | The site's pages: Docs and /token read the SDK's entry by themselves. The /security page's mainnet group: `python3 scripts/security-mainnet.py`. Proposal comments: set `GOVERNORS_99901` in the mainnet Vercel project to the new `CloakGovernor` (an empty list takes no comments) | Claude, Bob for the Vercel setting | Revert the commit |
| 4c | The pages with addresses written by hand: `README.md`, `docs/RULES.md`, `docs/MAINNET-CONTRACTS.md`, `docs/AUDIT-SCOPE.md`, `docs/token/CLOAK-TOKEN.md`, then the logbook (`node scripts/deploy-log.mjs --add mainnet "what" "why"`). Last, search the repo for each replaced address: it may stay only where it's listed as old. Both trade fees are at their full rate from the deploy, with nothing to queue | Claude | Revert the commit |
| 5 | The keeper's values into `render.yaml`: `node scripts/keeper-env.mjs mainnet --write-render`, committed on `postquantum` with steps 4 and 4b | Claude | Revert the commit |
| 6 | **One merge**: `postquantum` into `continuous-innovation`, then to `main` (Bob approves, the one exception in `docs/PIPELINE.md`). It carries the site, the keeper's code and its values together. Render syncs and redeploys the keeper, Vercel builds the site. Then: the keeper's `/health` shows the new commit, `/gloam/relay/stats` answers, and unlock, Volume, Trade, Launch and the move card work. In the dashboard, remove `GLOAM_LAUNCH_VAULT2`, `GLOAM_ECOSYSTEM_VAULT2` and their `_BLOCK` if set | Bob approves, Claude merges | Revert the merge (below) |
| 7 | First real runs, small, in order (section 12b of `POSTQUANTUM-MIGRATION.md`): shield, send and cash out 1 HYPE; a $CLOAK buy and sell; move a small balance out of Gloam's old vault and the ECASH out of Cloak's old launch vault; one cash out through Gloam's partner relay, seen on Gloam's dashboard | Bob or Claude, with small amounts | Each is a normal user action |
| 8 | **Only after Bob's own tests on the live site pass** (until then the switch can be undone, `docs/MAINNET-REVERT.md`). Old Cloak vaults: deposit limits to zero (`lowerDepositLimit` through each old guard; the old ecosystem vault's are already zero). The old escrows stay on the relay for the drain (claims, exits and refunds only) | Bob, the owner wallet | Raised again through the 3-day timelock |
| 8b | Send Gloam the contracts to add on its relay side: `node scripts/keeper-env.mjs mainnet --gloam` (router, batcher, bids, receive, funds gate, governor). Gloam asked for them once live (Duke, Dec 11). Until Gloam adds them, Cloak's keeper sends those calls, so nothing waits | Bob, to Duke | None needed |
| 8c | Every revenue to the buyback (D-27), what the deploy can't set: (1) the owner wallet queues `feeRecipient` → `CloakBuyback` on today's CloakConfig (`0xbf9d…`), executed after 3 days (rehearsed on a fork: `BUYBACK=<its address> node e2e-gloam/mainnet-fee-route.mjs`); (2) each month, Cloak's Gloam share is cashed out from Cloak's Gloam account to `CloakBuyback`; (3) $CLOAK's Montra creator fees: check on a fork that pointing `updateRecipient` at `CloakBuyback` still pays out without the buyback claiming, then the treasury calls it, or else keeps forwarding by hand | Bob, the owner wallet and the treasury | Queue the change back (3 days) |
| 8d | The old ecosystem vault never held anything (read on chain Dec 12), but the deploy still wires it in, as it was rehearsed (21 of 21): the new ecosystem vault names it as a neighbour, a move contract out of it is made (about 0.0015 HYPE), and the site lists it among the old vaults to move from, finding nothing. Harmless. After launch: take it out of the site's old-vault list (`legacyVaults` in `scripts/mainnet-record.mjs`), and zero its deposit limits in step 8 like the launch vault's. `docs/MAINNET-CONTRACTS.md` | Claude, Bob for step 8 | None needed |
| 9 | npm: `@cloakely/sdk` and `@cloakely/mcp` 1.0.0, with `pnpm publish` from each package (it rewrites the `workspace:` versions; plain `npm publish` doesn't), and the release noted in `CHANGELOG.md` | Claude | A patch release |
| 10 | Announce | Bob | |

## If it goes wrong (review Q-11)

The state before the switch, and undoing it step by step: `docs/MAINNET-REVERT.md`.

| When | What to do |
|---|---|
| Steps 1 to 5 | Stop. Nothing points at the new contracts, and the site and keeper still run today's code and values |
| After step 6, before step 8 | First switch the relay off: unset `GLOAM_MEMO` in Render, since a reverted keeper is today's, without the relay's fixes (outside review, third pass). Keep it off until the fix is merged again. Then revert the merge on `main`. Render resyncs today's values and redeploys today's keeper, and Vercel rebuilds today's site. The old vaults still take deposits, so nobody is left without a place to put money. Anything already in the new vaults stays withdrawable: the site's previous build can't see it, so the move card or the SDK takes it out |
| After step 8 | Fix forward. Old vault deposits come back only through the 3-day timelock |
| Deposits must stop now | The owner wallet lowers deposit limits to zero on the new launch and ecosystem vaults (`lowerDepositLimit` through each guard, at once), and `pauseAdmissions` / `pauseListings` stops new tokens. Withdrawals can never be stopped, by design. Gloam's vault is Gloam's: ask Duke |
| The relay misbehaves | Unset `GLOAM_MEMO` in Render and redeploy: the relay switches off, and users send from their own wallets |

**Watching, for the first 48 hours.** Bob is on call, with a Claude session open:
- the keeper's `/health` and `/gloam/relay/stats` (spend this hour, refusals), and Render's logs for `[gloam relay]`
  errors and 429s;
- the keeper wallet's balance against the 0.05 HYPE reserve, and the relay's 503 "low on gas" answers;
- each new vault's `deposited` against its caps, and Gloam's vault against its 600 HYPE total;
- Gloam's partner dashboard counting cash outs through Cloak.

The keeper stays on Render's free plan for now (Bob, Dec 12). It keeps itself awake while it has work pending (open
rounds, reveals, pieces) and sleeps when idle. A first request after sleep takes about a minute.

## What users see

- One private balance, as before.
- Anything in an old vault shows on Portfolio under "Legacy vault, move it", with a button. Today that's Gloam's old
  vault (about 4.7 HYPE of deposits) and about 10 ECASH in Cloak's old launch vault. The old ecosystem vault is empty.
- New launches are premium. Earlier launches stay listed and tradeable, and are admitted to the new launch vault by the keeper.

## Announcing features one by one (Bob, Dec 23)

These go live with the deploy but stay out of sight on oncloak.xyz until Bob says so. Testnet always shows everything.
Hidden is not blocked: a page still opens at its own address, so nobody is ever locked out of something they're in.

| Feature | Switch in `apps/web/src/features.ts` | Also needed |
|---|---|---|
| OTC (**hidden again since Dec 30, no date set**) | `otc` | sitemap, `roadmap.html`. The contracts, the SDK and the MCP tools stay on |
| Governance (**on from Dec 30**) | `governance` | sitemap, `roadmap.html` |
| Passkey sign-in (**on from Dec 31**) | `passkey` | `roadmap.html` |
| Google sign-in (**on from Dec 31**) | `google` | `roadmap.html` |
| Ramses launches | `ramsesLaunches` | the new set below, first |
| The new app design (testnet from Jan 2) | `newApp` | `public/theme.js` starts a first visit dark on testnet only: take its hostname check out |
| Names | `names` | MCP `shows.names`; the keeper's `NAME_PRICES`, $GLOAM and a little ETH on Robinhood Chain (`docs/specs/NAMES.md`) |

To announce one: turn its line to `true`, do what the last column says, move its card on `public/roadmap.html` to Live,
check the page on oncloak.xyz, then post. Not hidden, and announced in their own posts: multi-note trades, auto-shield and
speed together, Ramses launches, the buyback.

Short addresses (`shortAddresses`) are on from the start. The mainnet keeper needs `SHORT_ADDRESSES=1` and a little ETH on
Base. Without them everyone gets their full address, and nothing breaks.

## Ramses launches, a new set (deployed Dec 23, the last two changes applied Dec 28)

Mainnet's Ramses launch contracts are replaced before Ramses launches open. No launch was ever made on the first set, so
nobody has anything to move. Everything else on mainnet stays as it is. Rehearsed on a copy of mainnet, Dec 23:
`node e2e-gloam/deploy-ramses-mainnet.mjs --rehearse`. About 0.013 HYPE of gas.

| # | Step | Who |
|---|---|---|
| 1 | Deploy the five: `CLOAK_MAINNET_GO=1 DEPLOYER_PK=… node e2e-gloam/deploy-ramses-mainnet.mjs` (`RESUME=<factory>` finishes a run that stopped). **Done Dec 23** | Claude, on Bob's go |
| 2 | No further outside audit of the changed contracts (Bob, Dec 23). Done anyway: Shieldara's final report checked their fix and the live contracts, so `/security` shows them audited | Bob |
| 3 | The owner wallet's six calls (`ownerCalls` in the record): own the new rules, close the old factory, drop the old factory and backup hook from the lists, queue the new ones. **Signed Dec 23** | Bob |
| 4 | Records, SDK, security page, explorer and logbook, like steps 3 to 5 above. **Done Dec 23** | Claude |
| 5 | Three days later anyone applies the two queued changes (`afterThreeDays` in the record), from Dec 26, 21:21:52 UTC. **Done Dec 28** | Bob |
| 6 | Turn `ramsesLaunches` on and announce | Bob |

**What the three days hold up:** only private trading of a Ramses launch's token, and its backup pool on Cloak's router.
Creating a launch, bidding and opening its pool work from the first minute. A launch made during the wait is listed for
private trading right after it.

**Fees** from Ramses launches go to the treasury. The buyback can only sell tokens from the set it was made with.

## Limits to know

Gloam's post-quantum vault caps, Gloam's to raise:

| Asset | Per deposit | Total, all users |
|---|---|---|
| HYPE | 12 | 600 |
| $CLOAK | 10M | 100M |
| USDC | 500 | 25,000 |
| KNTQ | 1,400 | 70,000 |

At 0.5 gwei, proofs sent in parts included (measured on a fork, Dec 23): a private action costs the relay about 0.012
HYPE, a trade about 0.04 from one note, 0.07 from three and 0.13 from eight, and a 6-order batch sale 0.026. The relay
spends at most `GLOAM_RELAY_HOURLY_SPEND` an hour (1 HYPE unless set), 80% of it on new sends: about 20 one-note trades
an hour for everyone. For launch day: 2 to 3 HYPE an hour, and at least twice that in the keeper wallet. Before a trade
of several notes, the app asks the relay whether it can carry all of it (`GET /gloam/relay/room`), so a full hour stops
it before its first note.
