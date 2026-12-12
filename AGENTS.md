# Brief for AI agents and LLMs reading this repository

Cloak gives Elysium (chain `99901`) sealed-bid token launches nobody can snipe, and private trading, sending and
holding on Gloam's shielded vault. This is the whole product: contracts, SDK, MCP server, keeper and site. It's live on
mainnet with beta caps, and Cloak's own contracts aren't externally audited yet.

## Read these, in this order

| File | What it tells you |
|---|---|
| `README.md` | What Cloak v2 is, the contract addresses, the layout, how to run it |
| `docs/WHITEPAPER.md` | How it's engineered and why: every mechanism, the decisions behind them, the limits |
| `docs/RULES.md` | Every protocol rule with its number and which contract enforces it. When numbers disagree, the contracts and `deployments/*.json` win, then this file |
| `SECURITY.md` | What nobody can do, the review log, known issues, how to report a vulnerability |
| `docs/AUDIT-SCOPE.md` | What the outside audit covers, at which frozen commit |
| `docs/ROADMAP.md` | What's done, what's open, who it waits on |
| `docs/POSTQUANTUM-MIGRATION.md` | The move to Gloam's post-quantum vaults: baseline names, what redeploys, the order of work |
| `docs/MAINNET-LAUNCH.md` | Launch day for the post-quantum baseline on mainnet, step by step |
| `docs/MAINNET-REVERT.md` | The state before the mainnet switch (tag `pre-pq-switch`, a chain snapshot) and how to undo it |
| `docs/MAINNET-CONTRACTS.md` | Every mainnet contract before the switch: kept, legacy (and why) or retired. Nothing deleted |
| `docs/OPEN-PROBLEMS.md` | Every problem found and not solved yet, in one list, with who decides |
| `docs/SECURITY-REVIEW-DEC11.md` | The post-quantum baseline's security review |

Specs for work not built yet are in `docs/specs/`. `docs/token/README.md` indexes $CLOAK, Cloak's token (live on mainnet,
page at `/token`): specs, decisions, deployments and the testnet runbook. GLOAK never launched and is hidden from the site. `docs/GLOAK-EXPERIMENT.md` is kept as history.

## Where the code is

| Path | What | Check it with |
|---|---|---|
| `contracts/` | Launches and NFT drops (solc 0.8.24) | `cd contracts && forge test` |
| `contracts-gloam/` | Cloak's vaults and escrows around Gloam's vault | `cd contracts-gloam && forge test` |
| `contracts-v4/` | The Uniswap v4 hook, market and venues (solc 0.8.26) | `cd contracts-v4 && forge test` |
| `packages/sdk/` | `@cloakely/sdk` | `pnpm --filter @cloakely/sdk build && pnpm --filter @cloakely/sdk test` |
| `packages/mcp/` | `@cloakely/mcp`, the MCP server for agents | `cd packages/mcp && npm run build && npm test` |
| `services/keeper/` | Reveals, settles and relays | `node services/keeper/index.mjs` (settings in `render.yaml`) |
| `apps/web/` | The site at oncloak.xyz | `cd apps/web && npx tsc --noEmit -p . && npx vite build` |
| `e2e-gloam/` | End-to-end runs (anvil, forks, live) and the deploy scripts | see `.github/workflows/ci.yml` |
| `deployments/` | Every deployment record. The source of truth for addresses | |
| `vendor/gloam/` | Gloam's repository, pinned. **Never edit it** | |

Setup: Node 22, pnpm, Foundry. `pnpm install`, then `pnpm build` and `pnpm test` from the root. In a container, Node's
`fetch` may need `NODE_USE_ENV_PROXY=1`. Rebuild the SDK after changing it: the e2e scripts and the site use `dist`.

## Rules if you change anything

- **Gloam's circuits, ceremony keys, verifiers and note format are fixed.** Build around them, never change them.
- **Never move users' funds, and never add a function that could.** Loosening any rule goes through the 3-day timelock.
- **Commits are Bob's alone.** Author and commit as `NECOKIZZ <185366338+NECOKIZZ@users.noreply.github.com>`
  (`git config user.name` / `user.email` before the first commit), and add no `Co-Authored-By` or session lines.
- **Never commit or paste a private key, seed phrase or `.env`.** Use testnet (chain `99801`) and a fresh key for
  anything you run; never real funds unless the owner asks.
- **No code is frozen right now** (Bob, Dec 9). There's no auditor yet, so `contracts/src` and `contracts-v4/src` can
  change. Testnet runs the post-quantum baseline (Dec 11); mainnet stays as it is until Bob's go-ahead for the switch
  (`docs/MAINNET-LAUNCH.md`). Nothing goes to `main` before that. The audit will freeze the baseline's commit once an
  auditor is chosen.
- **Names.** The baseline's contracts have plain names (`CloakRouter`, `CloakBatcher`, `CloakBids`, `CloakReceive`).
  Mainnet's live contracts keep their earlier names until the switch. Retired e2e scripts: `e2e-gloam/RETIRED.md`.
- **On-screen copy** (the site, posts): no em dashes, no colons, no semicolons. Plain words, facts only, never "audited"
  for Cloak's own contracts until the audit is done.
- **State the risk before you enforce against it** (Bob, Dec 12). When a user's own choice carries a risk (a thin pool,
  a big price impact, an unusual amount), show it plainly and let them decide: a warning, the number, at most a tick
  for something severe. Don't refuse what a person can knowingly choose, and don't add a wall to something that
  already works. Hard refusals are for what protects other people's money or Cloak's: someone else's funds, the
  relay's gas, a contract's rules. Before adding a restriction to the keeper or the relay, check every real flow that
  goes through it still works (`docs/KEEPER-AUDIT-DEC12.md`), large and high-gas ones first.
- **Keep the docs in step:** a change to a rule or a number updates `docs/RULES.md`, and a finished or new to-do updates
  `docs/ROADMAP.md`, the public roadmap (`apps/web/public/roadmap.html`) and the pitch's roadmap slide.

## Using Cloak, not building it

An agent helping a person use Cloak should read `https://oncloak.xyz/agent.md` (also `apps/web/public/agent.md`) and
`https://oncloak.xyz/llms.txt`, or run the MCP server (`packages/mcp/README.md`).
