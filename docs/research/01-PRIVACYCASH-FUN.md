# Research 01: privacycash.fun (GHOST engine launchpad, Solana)

Status: **research only, nothing built.** Written Dec 5, 2026.
Target: <https://privacycash.fun/create>, plus its `/`, `/protocol`, `/ghost-engine`, `/rings` and `/prvmax` pages.
Everything below comes from the site's own text, unless it's marked as Cloak's view. None of it was checked on chain, and no code was reviewed (the site links no repository).

---

## 1. What it is

- A **Solana token launchpad** ("Launch a token on the GHOST engine") with a private-balance wallet and swap layer on top.
- It **isn't Privacy Cash** (privacycash.org). The site says it is "not affiliated with or endorsed by Helius, Meteora, the Solana Foundation, or the Privacy Cash protocol".
- It's built on three things it doesn't control:
  - **Solana Privacy Rings**: Helius's encrypted-balance protocol. Helius announced it on mainnet on Nov 10, 2026. The site uses the permissionless "Default Ring", which hides amounts but not addresses.
  - **Helius's prover**, which runs in an attested enclave. Proofs for private transfers are made there, not on the user's device.
  - **Meteora**: the older tokens use a dynamic bonding-curve config, and graduated tokens go to a DAMM v2 pool.
- The **GHOST engine** is the site's own program (native program "V33"). It replaces the Meteora curve for new launches. Site release: v41.
- The site says plainly: **unaudited** (engine, native checkout, site code), and the engine's verifying keys came from a **single-party trusted setup** ("made by one person alone").

## 2. The `/create` flow

| Item | Value |
|---|---|
| Creator sets | Name, symbol, optional link, and a **fee of 2%, 3% or 4%**, chosen once. All of it is written to a public market account and can't be edited |
| Supply | 1,000,000,000 (6 decimals), **all on the bonding curve**. The creator keeps none |
| Curve | Starts at a 30 SOL valuation for the whole supply and completes at 420 SOL |
| After the curve | A pool holding everything the curve collected, locked: "Nobody can take out", platform included. Graduation is a permissionless instruction |
| Fee split (engine) | 30% creator, 70% platform. Paid to the **shielded address the market was created with** |
| Fee split (old Meteora curve) | 24% creator, 56% platform, 20% Meteora. After graduation the platform pays the creator 30% of pool fees, which "no contract enforces" |
| Cost | About 0.015 SOL, almost all of it rent for 5 accounts |
| Mint authority | Revoked when the market is created |
| Transactions | Three, each signed by the creator: (1) mint, supply and the shielded pool's account; (2) market creation and supply deposit, "both or neither"; (3) registering a shielded address with the fee-paying service. Then (4) "the opening": the service proves it and the creator sends it |

## 3. How trading works

- **Orders are notes in a shielded pool.** An order's limit, its last slot and its payout address are not public. An order is "filled at the market's true price or not at all", and an unfilled order is paid back by the service, which can take "a while".
- **An operator fills them, and it sees everything.** "Whoever runs the service that fills the orders can read every order." "A deposit names its maker and its amount."
- **The public price is stepped and rounded.** There's no live price and no public order book.
- **Ghost fill:** an atomic two-transfer trade against the platform's own **desk**. The desk is a counterparty: it sees your trade, can run out of inventory, can be switched off, and its restocking on the public pool can be timed against fills.
- **Shielded route:** one transaction leaves the private balance, trades on the public Meteora pool and returns the result to the private balance. The pool leg is public.
- **Public entry:** a buy from public SOL that lands straight in a private balance.
- **PRVMAX:** 1–10 "vaults", each a keypair derived in the browser with its own Rings balance. The site says "Vaults are not a disguise": anyone can see which vaults a wallet funded.
- **Wallet:** the seed is stored in the browser, encrypted with PBKDF2-SHA256 (310k rounds) and AES-256-GCM. Every transaction is built and signed in the browser. The server relays calls to Helius (to hide the API key), lists tokens, stores artwork and runs the desk.
- **"Quantum-safe key exchange":** this covers **only the TLS connection** between the browser and the site, keyed with hybrid X25519 + ML-KEM-768 when the browser offers it. It protects recorded traffic against later decryption, and nothing else (not signatures, not on-chain privacy). That's an edge/CDN setting, not a protocol feature.

## 4. Side by side with Cloak

| | privacycash.fun | Cloak v2 |
|---|---|---|
| Launch | Bonding curve with a fixed profile. Speed still matters on the curve | Sealed-bid auction (drand timelock), one clearing price, so speed doesn't matter |
| What's hidden | Amounts only ("Confidential, not anonymous"); addresses are public | Who traded, holdings and links between trades, plus size in batch mode |
| Where proofs are made | Helius enclave (trust in the TEE) | On the user's device |
| Proving keys | Single-party setup, the site says so | Gloam's final ceremony keys |
| Who sees orders | The filling service sees every order | The relayer can't change a proof. Batch orders are standard sizes |
| Price for hidden size | A desk acting as counterparty | Batch rounds cross buyers and sellers first, and only the net hits the pool |
| Creator fees | Paid to a shielded address | 80% of v4 hook fees, pulled to a public address |
| Audits | None | GLOAK audit fixes in; see `docs/AUDIT-SCOPE.md` |

**Overall:** Cloak's privacy model is stronger on every axis this site covers. Nothing here is worth copying for privacy itself. There are four **product** ideas worth weighing, below.

## 5. Ideas for Cloak, ranked

### A. Creator earnings paid into a private balance (high value, small scope; see note 02)
privacycash pays the creator's fee share to a shielded address registered at launch. In Cloak, a creator's raise (`withdrawProceeds`) and their 80% of hook fees go to a public address, so a creator's take-home is public and easy to track. **Idea:** let the creator name a `cloak:` receive address at launch, and route proceeds and fee claims through `CloakGloamReceive` into their private balance.
To check: whether `CloakGloamReceive` can be the recipient of pull-based withdrawals. Vault deposit caps (12 HYPE / 500 USDC) mean a big raise has to be split. The hook's fee recipient is fixed per launch.

### B. Private limit orders with an expiry (medium–high value, medium scope; see note 03)
Their notes-as-orders (a limit and a last slot, filled or refunded whole) is a nice user experience, but there an operator reads every order. Cloak already has the two pieces to do it without that trust:
- batch rounds, and
- **drand timelock sealing** from the auction.

**Idea:** a resting order is a note plus a timelock-sealed limit that opens only at its round. The keeper can't read the limit before it fills, and an order that misses its limit is refunded in full into the private balance. That would be a real edge over privacycash's design ("the operator can read every order").
Open questions: which circuit carries the limit (Gloam's circuits are fixed, so the check probably has to live in an escrow like `CloakGloamBatcherV4`); and reveal-time front-running inside a round.

### C. One-step "buy from public, land private" (medium value; see note 04)
privacycash's "public entry" buys from public SOL straight into a private balance in one step. **Check:** whether Cloak's app already combines deposit and private buy in one flow (bridge-in through `CloakGloamReceive` comes close). If not, a single "buy privately" button for wallets that hold no private balance yet cuts a step out of onboarding.
Privacy note: the deposit amount links to the buy. Cloak's own tip ("don't deposit 1 HYPE and buy with exactly 1") applies, so the user interface should push standard sizes or a delay.

### D. Hybrid post-quantum TLS on oncloak.xyz (low effort, real value; see note 05)
Their "quantum-safe" claim is only X25519MLKEM768 on TLS. **Check** whether Cloak's hosting (Render, Vercel, and the keeper at `keeper.oncloak.xyz`) negotiates X25519MLKEM768 today. Cloudflare and recent Chrome and Firefox support it, and it's usually on by default at the edge. If it's on, we can say so. If it isn't, it's a one-line config or a proxy change.
Don't market it as more than it is: it protects relay traffic (proof payloads, which contain no secrets beyond what goes on chain) against harvest-now-decrypt-later. It doesn't protect the chain.

### Also noted, not recommended
- **A creator-chosen fee tier (2/3/4%):** Cloak could let creators pick the v4 pool fee, but that conflicts with fixed, predictable rules (`docs/RULES.md`). Leave it out unless creators ask.
- **Ghost-fill desk:** a counterparty that sees trades. Batch crossing already does this better.
- **Multi-vault "PRVMAX":** they admit it offers no disguise. Cloak's notes already split holdings.
- **Stepped or rounded price display:** pointless while the v4 pool price is public.
- **A disclosure page modelled on their `/protocol#risks`:** it's blunt and short ("Confidential, not anonymous", "single-party setup", "unaudited"). Cloak's HOW-IT-WORKS already has a public/private list. A one-screen **Risks** page in the app, in the same style, is cheap and builds trust.

## 6. Competitive notes
- Solana's privacy launchpads now sit on Helius's Privacy Rings. The Default Ring hides **amounts, not identities**. Cloak's pitch ("trades nobody can trace") can say, accurately, that it hides **who** traded, which the Default Ring does not.
- Their weakest points, and Cloak's matching strengths:
  - the enclave prover vs proofs on the user's device;
  - single-party keys vs a ceremony;
  - an operator who reads every order vs a relayer who can't change anything;
  - unaudited vs audited.

## Sources
- privacycash.fun pages: [/create](https://privacycash.fun/create), [/](https://privacycash.fun/), [/protocol](https://privacycash.fun/protocol), [/ghost-engine](https://privacycash.fun/ghost-engine), [/rings](https://privacycash.fun/rings), [/prvmax](https://privacycash.fun/prvmax). The `/docs` pages render client-side and weren't readable.
- [Helius: Solana Privacy Rings are now live on mainnet](https://www.helius.dev/blog/solana-privacy-rings)
- [Helius privacy docs: concepts](https://www.helius.dev/docs/privacy/concepts)
- [Decrypt: What Are Solana Privacy Rings?](https://decrypt.co/383034/what-are-solana-privacy-rings-inside-helius-privacy-protocol-for-solana)
- [Solana Foundation: Solana Privacy Rings bring programmable privacy onchain](https://solana.com/news/solana-privacy-rings-bring-programmable-privacy-onchain)
