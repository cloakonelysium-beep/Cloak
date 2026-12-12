# Pipeline checks: testnet first, mainnet only with Bob's approval

The checklist for every change. It's how testnet never falls behind mainnet, and how testnet work never reaches
mainnet by accident. The setup it relies on is in `docs/NETWORKS.md`. The rules behind it are D-21 (the pipeline) and
D-22 (testnet on its own branch).

**One command shows where things stand:** `sh scripts/check-networks.sh`. Run it before and after every merge. It
exits with an error if testnet is behind main, or if the files that keep the networks apart differ between branches.

## The map

| | Mainnet | Testnet |
|---|---|---|
| Branch | `main` | `continuous-innovation` |
| Site | Vercel `cloak`, `oncloak.xyz` | Vercel `cloak-testnet`, `testnet.oncloak.xyz` |
| Keeper | Render `cloak-mainnet-keeper` | Render `cloak-testnet-keeper` |
| Who approves a change | Bob, every time | the pipeline below |

## 1. Starting work

- [ ] Run `sh scripts/check-networks.sh`. If testnet is behind main, merge main into `continuous-innovation` first.
- [ ] Branch from `continuous-innovation` (never from `main`) unless it's a direct mainnet fix (section 5).
- [ ] The work branch is named for the work (`ramses`, `payment-links`). Work branches don't build on Vercel.

## 2. On the work branch

- [ ] Build: the SDK, the site, and the contracts it touches.
- [ ] Tests: SDK, keeper, MCP, forge for any contract, and an end-to-end run on anvil or a fork for anything that
      moves money.
- [ ] A security pass, written down in the spec or `SECURITY-REVIEW.md`.
- [ ] **Network check:** anything that must not show on mainnet yet is gated. Either it uses `IS_MAINNET`, or it
      appears only when the network's deploy record has its contract. A testnet-only feature with no gate will show on
      mainnet the day it merges to `main`.
- [ ] No mainnet address, key or deploy record is added on a work branch.

## 3. Into testnet

- [ ] Merge the work branch into `continuous-innovation` (Bob says when).
- [ ] Contracts: deploy on testnet from the testnet wallet, rehearsed on a testnet fork first. Write the record
      (`deployments/elysium-testnet-*`) and point the SDK's testnet entry at it.
- [ ] Keeper settings: change them on `cloak-testnet-keeper` itself (Render dashboard or API), never in `render.yaml`.
- [ ] After the push, check that:
  - `cloak-testnet` built it and `testnet.oncloak.xyz` serves the new commit;
  - the testnet keeper's `/health` shows the new commit;
  - `oncloak.xyz` and the mainnet keeper did not change.
- [ ] The testnet security pass and battle tests, logged in `docs/token/TESTNET.md`.

## 4. To mainnet (only with Bob's approval)

- [ ] Bob names exactly what goes. Never merge all of `continuous-innovation` into `main`.
  - **The one exception: the post-quantum switch.** Every contract, the SDK, the keeper and the site change together
    there, so Bob approved one whole merge (`postquantum` to `continuous-innovation` to `main`) on launch day, after the
    mainnet deploy and its checks (`docs/MAINNET-LAUNCH.md`). It is a one-off. Afterwards this rule applies again.
- [ ] Branch from `main` and bring over only the approved commits or files.
- [ ] Deploy a preview pinned to mainnet (`VITE_CHAIN_ID=99901`) and have Bob click through it. It is live mainnet:
      sign nothing there that isn't meant.
- [ ] Contracts: a mainnet-fork rehearsal, the outside audit where D-08 needs one, then the deploy from the mainnet
      wallet. The mainnet deploy record lands on `main`.
- [ ] A pull request into `main`, merged with Bob's go.
- [ ] After the merge, check that:
  - `oncloak.xyz` serves the new commit and the mainnet keeper is healthy;
  - testnet didn't change.
- [ ] **The same day: merge `main` into `continuous-innovation`.** Then `sh scripts/check-networks.sh` must say
      "testnet has all of main". Where a file differs on purpose (main holds a cut-down version), keep testnet's and
      note it in the merge message.

## 5. A direct fix on mainnet

Only for small site fixes: wording, layout, a broken link, or an urgent bug in something mainnet already runs.
- [ ] Branch from `main`, use a mainnet-pinned preview, open a pull request, and merge with Bob's go.
- [ ] The same day, merge `main` into `continuous-innovation`, so testnet gets the fix too.
- [ ] Never a direct fix to contracts, the keeper, money paths in the SDK, or deploy records. Those go through testnet
      (sections 2 to 4).

## 6. What must never happen

- A testnet key, address or setting in a mainnet place, or a mainnet one in a testnet place.
- A change to `render.yaml` that moves a keeper to the other branch. Each keeper names its own branch.
- Testnet settings typed into `render.yaml`: they live on the testnet keeper's service.
- A firewall or protection change on one Vercel project without checking the other.
- The bridge sending from testnet. It only previews there (`relayServes`), and testnet has no Relay key, on purpose.
- Main ahead of testnet for more than a day.
