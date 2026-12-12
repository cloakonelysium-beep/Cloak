# The big four: HYPE, USDC, $CLOAK and KNTQ

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status: **preparing on branch `big-four`** (Bob, Dec 6). Bob's rule: anything in Gloam's vault gets the full set of
private features. Branch `big-four` → `continuous-innovation` (testnet) → `main` only with Bob's approval (D-21,
`docs/PIPELINE.md`).

## Gloam's mainnet vault today (read on chain, Dec 6)

| Token | Address | Deposit limit (each / total) | Shielded now |
|---|---|---|---|
| HYPE | native | Gloam's | |
| USDC | `0xb47c4C8F…0B65` | Gloam's | |
| $CLOAK | `0x5ded55d1…d877` | 10,000,000 / 100,000,000 | 3,346,384 |
| KNTQ | `0xe45a355d…acF0` | 1,400 / 70,000 | 0.07 |

## What each token can do

"Main" is `oncloak.xyz` today. "Branch" is `big-four`, which includes everything on `continuous-innovation`.

| Feature | HYPE | USDC | $CLOAK on main | $CLOAK on branch | KNTQ on main | KNTQ on branch |
|---|---|---|---|---|---|---|
| Shield, private balance, withdraw | yes | yes | no | yes, turns on by itself when a vault lists it | yes | yes |
| Private send (`cloak:` address) | yes | yes | no | yes | yes | yes |
| Payment links (v1 and v2) | yes | yes | no | yes | no | **yes (new)** |
| Request links (`/pay`) | yes | yes | no | yes | no | **yes (new)** |
| Private swaps | yes | yes | no | testnet yes; mainnet needs router V5 | yes, plain 0.3% pool | yes |
| Price in the portfolio | yes | yes | no | yes (Montra pool) | yes | yes |

## What this branch adds

- **KNTQ in payment links and requests.**
  - `LINK_TOKENS` is now HYPE, USDC, CLOAK, KNTQ. The order is the v2 format's token index, so links already sent keep
    their meaning.
  - The site picks link tokens from what the vault lists, not from a fixed pair, so any token Gloam lists only needs its
    name added there.
  - "Who claimed" covers every link token. It covered only HYPE and USDC before, so $CLOAK links didn't show their
    claims.
- **Tests:** a KNTQ v2 link round-trips; the old tokens' indexes are fixed. SDK 77 pass, and the site builds.

## The path to mainnet

1. **Testnet (after Bob's tCLOAK testing tonight):**
   - merge `big-four` into `continuous-innovation`;
   - on `testnet.oncloak.xyz`: a KNTQ and a tCLOAK payment link, a request, claims both ways, and swaps.
2. **$CLOAK and KNTQ sends and links on mainnet need no new contract.**
   - They use Gloam's vault, which lists both. What's missing is the site code, which is on `continuous-innovation`
     and not on `main`.
   - A branch from `main` carries only the token pieces: `cloakAsset.ts`, the link token changes, the portfolio and
     shield entries, and the config for the mainnet $CLOAK token.
   - Then a mainnet-pinned preview for Bob, and a pull request.
3. **Private $CLOAK swaps on mainnet need router V5.**
   - Mainnet's $CLOAK pool is behind Montra's hook, and only router V5 trades hooked pools. It's rehearsed on the
     mainnet fork (`docs/token/MAINNET-FORK.md`).
   - It needs the outside audit (D-08), Bob's approval, and the deploy from the mainnet wallet (D-05).
   - Until then, $CLOAK on mainnet is held, sent and paid privately, and bought on Montra.
   - The other way is the Montra adapter for router V4 (branch only, `docs/specs/`). It's smaller, but it's a second
     router to keep.
4. **Keeper:** nothing changes. The relay already sends for Gloam's vault.

## Decided (Bob, Dec 6)

- **Ship what's available first:** $CLOAK and KNTQ sends and links go to mainnet without waiting for router V5.
  $CLOAK swaps follow when router V5 is approved.
- **Every shield shows its vault's cap**, for HYPE, USDC, $CLOAK and KNTQ alike. The cap is read from the chain and
  shown under the amount: the cap per deposit and the room left, or "full right now". Before this it was only in the
  explanation text.
