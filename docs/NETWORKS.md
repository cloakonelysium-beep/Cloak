# Mainnet and testnet: one repo, two branches

Decided by Bob, Dec 6, 2026 (D-22, now permanent). Testnet runs from the `continuous-innovation` branch and mainnet
from `main`, so new work is used on testnet without touching mainnet. The step-by-step checklist is
`docs/PIPELINE.md`, and `sh scripts/check-networks.sh` shows whether testnet is behind main.

## Which branch serves what

| | Mainnet (Elysium 99901) | Testnet (Elysium 99801) |
|---|---|---|
| Site | Vercel project `cloak`: `oncloak.xyz` and `www`, production built from `main` | Vercel project `cloak-testnet`: `testnet.oncloak.xyz`, production built from `continuous-innovation` |
| Keeper | Render `cloak-mainnet-keeper`, deploys from `main` | Render `cloak-testnet-keeper`, deploys from `continuous-innovation` |
| Vercel settings it reads | `cloak`'s | `cloak-testnet`'s (`CLOAK_SITE=testnet`) |
| Contracts | deployed only with Bob's approval (D-05, D-08) | deployed from the branch, testnet wallet only |

## What keeps them apart

- **The address picks the network** (`apps/web/api/_net.js`): only `oncloak.xyz` and `www` are mainnet. Every other
  address, including `testnet.oncloak.xyz` and every preview, is testnet. So a testnet build can never show mainnet,
  whatever branch it comes from.
- **Separate Vercel projects (Dec 6):** each site has its own settings, firewall, usage and deployments. A secret
  set on `cloak` never reaches testnet.
- **Separate keepers, keys and records:** each keeper has its own wallet (set in Render, never in the repo), its own
  addresses, and its own deploy records (`deployments/elysium-mainnet-*`, `deployments/elysium-testnet-*`).
- **Previews stay private:** Vercel's login covers every preview. Each site's own address is its production domain,
  so it's public. (A domain tied to a branch counts as a preview, which is why testnet has its own project.)

## What they still share

- **One Vercel account:** the same team and plan. The firewall is copied per project: a rule added on one must be
  added on the other.
- **One repo:** a fix on `main` reaches testnet only when `main` is merged into `continuous-innovation`.

## The flow

1. **New work:** build and test on a work branch, then merge into `continuous-innovation` (D-21). Testnet updates on
   its own.
2. **Testnet:** use it there, and run the testnet security pass.
3. **To mainnet, only with Bob's approval:** a branch from `main` carries just the approved pieces. It gets a preview
   pinned to mainnet data (`VITE_CHAIN_ID=99901`) for Bob to check, then a pull request into `main`. `main` never takes
   the whole of `continuous-innovation` in one go.
4. **After anything lands on `main`:** merge `main` into `continuous-innovation` the same day, so testnet never runs
   older code than mainnet.

## Fixing mainnet directly

Allowed only for small site fixes (wording, layout, a broken link, an urgent bug in what mainnet already runs). Branch
from `main`, check it on a preview pinned to mainnet, open a pull request, and once it's in, merge `main` into
`continuous-innovation` the same day. Anything that touches contracts, the keeper, the SDK's money paths or a deploy
record goes through testnet first. The keeper can only be tested on testnet, so a direct keeper fix on `main` would
reach mainnet untested.

## The keepers

Two services with their own wallet, branch, settings and addresses. Changing the testnet keeper's settings or code on
`continuous-innovation` never reaches the mainnet keeper. Keeper code reaches mainnet only through a pull request into
`main`. Each keeper answers only its own site (`CORS_ORIGINS`). Two things touch both:
- a change to `render.yaml` on `main` redeploys both keepers (it's in both build filters);
- the testnet keeper reads its contract addresses from its branch's deploy record when it starts
  (`services/keeper/testnetSettings.mjs`), so a testnet redeploy needs nothing changed on Render. Its secrets and other
  settings are changed on the service (dashboard or API), never in `render.yaml`.

## Render

One Blueprint ("Cloak Testnet Keeper") syncs `render.yaml` from `main` and manages both keepers. The file names each
keeper's branch, so a sync can't move either one. The mainnet keeper's values live in the file. The testnet keeper's
addresses are `sync: false`: they're set on the service itself (Render's dashboard or API) from
`continuous-innovation`'s records, so changing testnet never needs a commit to `main`. Keep `render.yaml` the same on
both branches.

## Vercel builds

`apps/web/scripts/vercel-ignore.sh` skips a build when nothing the site uses changed, and skips `claude/*` work
branches. `cloak-testnet` builds only `continuous-innovation`, and `cloak` leaves that branch to it. A deployment made
by hand always builds. Testnet rebuilds whenever `continuous-innovation` changes the site, the SDK or the deploy
records. Testnet's `RELAY_API_KEY` is unset, so its bridge uses Relay's keyless quote (it only bridges to mainnet anyway).
