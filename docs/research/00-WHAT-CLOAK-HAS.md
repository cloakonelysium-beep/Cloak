# Research 00: what Cloak has today (the baseline for every research note)

Status: **research only.** Written Dec 5, 2026, from the newest code on `origin/ramses` (`a0fd5ee`), which carries `continuous-innovation` plus the Ramses work. `main` is about 180 commits behind it. Every later research note compares against this page.

## The product, in one table

| Area | What exists | Where |
|---|---|---|
| Sealed-bid launches | Bids are hidden with drand timelock (tlock, BLS12-381). One clearing price; the LP is burned or locked forever. Optional minimum raise, creator share (≤20%, vested ≥30 days), premium launches. Proceeds are pull-based (`withdrawProceeds`) | `contracts/src/CloakAuction*.sol`, `CloakFactory.sol`, `pages/Create*.tsx` |
| Launch market | At settlement `CloakV4Hook` opens a Uniswap v4 pool and keeps the LP forever. 80% of fees go to the creator (`feeTo`), 20% to Cloak. Ramses v3 launches (`CloakRamsesSeeder`) are being built | `contracts-v4/src/CloakV4Hook.sol`, `docs/specs/RAMSES-LAUNCHES.md` |
| Private balances | Gloam's shielded vault: Poseidon notes, Groth16 proofs on BN254 (snarkJS) made on the user's device, every Merkle root kept valid. Three vaults: Gloam's main vault, `CloakLaunchVault`(2), `CloakEcosystemVault`(2) | `vendor/gloam`, `docs/WHITEPAPER.md` §5 |
| The private account | Keys come from **one wallet signature** (EIP-712 typed data): HKDF gives the note seed and a P-256 receive key (`cloak:` / Gloam address) | `packages/sdk/src/core/gloam.ts` (`gloamKeysFromSignature`) |
| Private actions | Swaps (`CloakRouterV4`, V5 on testnet: V4/V2/CL pools, approved hooks such as Montra's), batch rounds (standard sizes, 60 s, crossed at the time-weighted price), private bids, private sends, payment links, withdrawals in pieces (proved up front, sent later by the keeper), receive addresses (`CloakGloamReceive` boxes), funds gates and receipts | `contracts-gloam/src`, `docs/WHITEPAPER.md` §6 |
| Seats | One-time CREATE2 contract accounts (`BidAccount`, made by `CloakGloamBids`). Funded from a private balance and driven by the relay; they can `ownerCall` other contracts. **Privacy on Elysium**'s Montra page uses them to launch (`launchFromMine`), buy, hold, claim fees and sell Montra tokens without showing a wallet. Planned next: private Hyperliquid accounts | `docs/PRIVATE-HYPERLIQUID.md`, `docs/CLOAK-TOKENOMICS.md` §11 |
| Montra | Elysium's main launchpad: one-transaction launches into a v4 pool behind Montra's hook, a fee tier of 1–10%, optional anti-snipe, holder rewards. $CLOAK launched there (D-09). `CloakRouterV4Montra` (not deployed) and Router V5's approved-hooks list let Cloak trade Montra pools privately | `config.ts`, `docs/token/*`, `contracts-gloam/src/CloakRouterV4Montra.sol` |
| Money in | Relay bridge from 20 chains, receive address, pay by card (Spicenet) | `bridge.tsx`, `spicenet*.tsx` |
| Other | NFT drops, WL spot book, $CLOAK token page, buyback and burner, private governor (testnet), MCP server, SDK, keeper and relay | `pages/`, `packages/`, `services/keeper` |

## What the code shows, relevant to the research

- **A creator's raise and trading fees go to a public address.** `withdrawProceeds()` pays `params.creator`, and the hook pays `feeTo` (the creator). The Create page never sets `creator`, so it defaults to the connected wallet (`CloakFactory.sol:81`). See note 02.
- **Trading needs a private balance first.** If it's short, the Trade page's button is "Shield X first", which links to the Portfolio. There's no single shield-and-buy step. See note 04.
- **Proofs made ahead of time don't expire.** Gloam's Poseidon tree keeps every root (`knownRoots`), which is why withdrawals in pieces work. This is the base for private limit orders. See note 03.
- **Cryptography in use:**
  - secp256k1 ECDSA: wallets, owner and keeper keys, seat and receive-box owner keys;
  - Groth16 on BN254: every vault proof, plus Cloak's funds and receipt verifiers;
  - P-256 ECDH: note and memo sealing (Gloam's format);
  - BLS12-381 IBE: drand tlock for sealed bids;
  - Poseidon, SHA-256 and keccak: hashes;
  - AES-GCM: device cache and links.

  See note 05.

## Not readable from here
- **Privacy on Elysium** (`projects/montra`, elysium.oncloak.xyz) isn't in this repository or any branch, and its site refuses automated fetches (a Vercel 403). What these notes say about it comes from Cloak's docs. Share the repo for a closer look.
