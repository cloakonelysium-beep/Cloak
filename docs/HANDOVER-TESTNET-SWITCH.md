# Handover: switching testnet to the post-quantum baseline

> **Done Dec 11.** Testnet runs the baseline: `continuous-innovation` pushed, the Render keeper on the baseline's settings
> (and its relay endpoint fixed for post-quantum request sizes), the testnet site deployed. Kept as the record of how it was done.

Written Dec 11 2026 for the session that picks this up. Everything below is on `postquantum`.

## Rules that still hold

- Commit only as `NECOKIZZ <185366338+NECOKIZZ@users.noreply.github.com>`:
  `git -c user.name=NECOKIZZ -c user.email=185366338+NECOKIZZ@users.noreply.github.com commit ...`.
  No Co-Authored-By, no session links, no model names in commits.
- `main` is mainnet and frozen until Gloam gives the go ahead. Nothing goes there without Bob saying so directly.
- Testnet deployer key only from env: `DEPLOYER_PK="$TESTNET_KEEPER_PK"` (wallet 0xA650…68d6). Never print or commit keys or `.env`.
- Never edit `vendor/gloam`.
- On-screen copy: no em dashes, colons or semicolons. Say "post-quantum sealing", never "quantum-safe".
- Contract names carry no numbers or versions.

## Where things stand

- The baseline is deployed and source-verified on testnet. Addresses are in `deployments/elysium-testnet.json`, and the SDK record (`packages/sdk/src/deployments.ts`, `layout: "baseline"`) matches.
- Proven: `e2e-gloam/live-baseline.mjs` 7/7 live; `baseline-launch.mjs` 20/20 and `baseline-govern.mjs` 11/11 on a fork; SDK 103, keeper 19, contracts-v4 175, governor 41 + invariants; site tsc and build clean.
- The Render API key for `api.render.com` is now saved on the environment (Bob added it), so a new session can call the Render API.

## The switch, in order

1. **Merge into testnet.** `continuous-innovation` has 6 pitch-page commits that `postquantum` lacks. They merge cleanly.
   ```bash
   git fetch origin continuous-innovation postquantum
   git checkout -B continuous-innovation origin/continuous-innovation
   git merge --no-edit origin/postquantum
   ```
   Run the SDK, keeper and site checks, then push `continuous-innovation` (Bob already asked for this switch). Never touch `main`.
2. **Render keeper env** (service `cloak-testnet-keeper`, id `srv-dbqnhgtbedkc73e6oah0`).
   - Print the values with `node scripts/keeper-env.mjs testnet` and set every line it prints.
   - Remove `GLOAM_LAUNCH_VAULT2`, `GLOAM_ECOSYSTEM_VAULT2`, `GLOAM_LAUNCH_VAULT2_BLOCK`, `GLOAM_ECOSYSTEM_VAULT2_BLOCK`.
   - Leave the secrets (`KEEPER_PK`, `RPC_BACKUP`) as they are. Don't read them back or print them.
   - Then a deploy with the build cache cleared.
3. **Vercel** (`cloak-testnet`): redeploy from `continuous-innovation` without the build cache. If the Vercel connector isn't signed in, ask Bob to trigger it.
4. **Check live.** testnet.oncloak.xyz: unlock, Volume shows post-quantum and legacy lines, Trade quotes through CloakRouter, Launch lists the baseline factory, /security shows the 39 testnet rows. Keeper health endpoint answers and its logs show the baseline vaults syncing.
5. **Live runs after Bob tops up HYPE** (main wallet was about 0.063 HYPE): a launch with a holder bid, a governor lock and release, and a drop, all on the live baseline.

## Running in parallel

- **Governor part C phase 2** on the old live governor. c4 is due 13:25 UTC Dec 11, c5 21:25 UTC Dec 11, c6 13:25 UTC Dec 12. Its keys and state are in the earlier session's scratchpad, so the earlier session keeps running these. After c6 tick the convictions line in `docs/token/TESTNET.md`.

## Still open after the switch

- Port `contracts-gloam/test/CloakGloamBatcher.t.sol` (22 tests) and `stress/BatcherStress.t.sol` onto `CloakBatcher`, then delete the last harness `CloakGloamBatcher.sol`. (In progress in the earlier session.)
- Retire about 30 old e2e scripts that point at retired contracts (the `stack.mjs` parts, old `deploy-*`). Leave the gloak files alone.
- The "Have HYPE in Cloak v1?" card from MIGRATION-V1 is missing on the site. Restore only if Bob wants it.
- Later: staged sends from the user's own wallet in the SDK, moving gate-backed notes before spending (like Gloam's spendPlanFor), telling Gloam about Elysium's 85,000-byte transaction limit, Bob's hand test of /app/govern, the pitch page rework, the security review, PQ stress and the Ramses rerun.
