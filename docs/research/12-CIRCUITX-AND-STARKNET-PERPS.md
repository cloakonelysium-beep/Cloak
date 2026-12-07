# Research 12: CircuitX, Gloam on Starknet, and Cloaked Perps on Hyperliquid liquidity

Status: **research only, nothing built.** Written Dec 7, 2026. Bob asked: research circuitx.trade, and how Cloak can use it, and Gloam's Starknet launch, for Cloaked Perps on Elysium, ideally combining Starknet's post-quantum side with Hyperliquid's liquidity. Cloak's own perps plan is `docs/PRIVATE-HYPERLIQUID.md` (Nov 27, on `continuous-innovation`).

> **Correction, Dec 7:** Cloaked Perps as actually built (`NECOKIZZ/CloakPerps`) is a private pool with its own BN254 circuits, not the seats design this note assumed. See [note 13](13-CLOAKPERPS-AND-BN254.md). Sections 1–3 here still stand.

Marked **verified** (read from code, docs or the chain) or **claimed** (someone said it).

## 1. CircuitX, in one paragraph

CircuitX calls itself "the first post-quantum perpetual DEX" on Starknet. **Its trades run on Hyperliquid**: its app reads Hyperliquid's API and sends orders through its own server. Starknet is where users log in and keep USDC before trading. Funding is public, the trading account is a normal public Hyperliquid account, and **nothing about the trading is post-quantum today**. The post-quantum part is a plan tied to Starknet's new L1 ("a post-quantum testnet path on a ~45-day horizon"). It's a useful example of a thin, good-looking front end over Hyperliquid liquidity, and a warning about the post-quantum label.

## 2. What CircuitX actually is (verified from its app code, Dec 7)

Read from the live app's JavaScript bundle (`circuitx.trade/assets/index-C0FDbU4E.js`) and its docs site (`docs.circuitx.trade`, source `github.com/MakindeAhmed2110/circuitx-docs`).

| | What the code shows |
|---|---|
| **Where trades happen** | **Hyperliquid.** Market data from `api.hyperliquid.xyz` and its websocket (`clearinghouseState`, `openOrders`, `allDexsAssetCtxs`, `perpDexs`…). Orders, cancels, leverage and withdrawals go to **CircuitX's own server** at `/api/hl/exchange` (`{type:"order"}`, `"cancel"`, `"updateLeverage"`, `"withdraw"`), authenticated with the user's login token |
| **Markets** | Crypto, stocks (NVDA, AAPL) and TradFi (SP500, GOLD, FX). These come from Hyperliquid's builder-deployed perp markets (HIP-3: the bundle reads `allDexs…` and `perpDexs`). CircuitX doesn't run its own markets |
| **Accounts** | Privy login (email or wallet) makes **two accounts**: a Starknet wallet (Argent X v0.5 preset, signing through CircuitX's server at `/api/wallet/sign` with a Privy wallet id) and a **"trading address"**: the Hyperliquid account. There's an "export private key" call (`/api/wallet/export`) |
| **Who signs trades** | **CircuitX's server** (or Privy for it). The browser sends only the order details, so the server holds the power to trade and to withdraw. **Custody: the user and CircuitX/Privy together**, not the user alone |
| **Deposit** | Starknet USDC (or STRK swapped on Ekubo) → CircuitX's bridge API (`/api/bridge/deposit`, a quote with `receive_amount`, `total_fee` and `avg_completion_time`, the shape of Layerswap's API) → Arbitrum → Hyperliquid. "Usually within a few minutes" |
| **Withdraw** | Hyperliquid → Arbitrum (Hyperliquid's **1 USDC** withdrawal fee, minimum 2) → an "in transit" balance → bridge back to Starknet |
| **Privacy** | **None.** The Hyperliquid account is public, and so is the Starknet funding. The bundle includes Starknet's `starkzap` SDK with STRK20 privacy-pool support, but I found **no call that turns it on** (`setPrivacyPool` is defined, never used) |
| **Post-quantum** | **Claimed, not real today.** Their docs: "mainnet trading is live now, while the deeper post-quantum testnet path tracks Starknet L1's ~45-day horizon". Every signature in the trade path is ordinary elliptic-curve cryptography: Hyperliquid (secp256k1), Arbitrum, the bridge, and the Starknet account (Starknet's ECDSA curve) |
| **Team** | Small and new. The docs repo belongs to one GitHub user; a Devfolio hackathon page describes "circuitX" as privacy perps on Ztarknet. The preview URL is `circuitx-pq.vercel.app`. No audit found |

**Starknet's post-quantum L1 (claimed, Dec 3):** StarkWare announced a quantum-resistant Starknet L1 with hash-based signatures. Testnet is targeted in about 45 days and mainnet in Q1 2027, with Nikita Bier joining. These are targets, not shipped. Sources disagree (45 days vs two months). STRK rose about 40%. CircuitX's whole post-quantum story rides on this.

### What CircuitX teaches Cloak
1. **A thin front end over Hyperliquid works as a product.** CircuitX gets deep liquidity, stocks and TradFi on day one without running an exchange. Cloaked Perps gets the same.
2. **Their custody is the weak point, and our plan already avoids it.** Server-side signing means the operator can trade and withdraw. Cloak's design keeps a **trade-only API wallet key on the device**, and the seat can only send money home (`PRIVATE-HYPERLIQUID.md`).
3. **Their privacy is zero, which is our opening.** Nobody can link a Cloak seat's Hyperliquid account to a wallet; anyone can link a CircuitX user's.
4. **Don't copy the label.** "Post-quantum perp DEX" is not true while trades sit on Hyperliquid's signatures. A claim we **can** make honestly is in section 4.

## 3. Gloam on Starknet (verified from Gloam's repo, `main` at `0a0f27b9`)

From Gloam's blog post "Live on Starknet" (Dec 1, by Duke) and `app/src/lib/starknetPrivacy/*`, `packages/sdk/src/starknetInfo.ts`:

- **Not Gloam's own vault.** It's built on **STRK20**, Starknet's privacy standard: one shared pool (OpenZeppelin audited it), where **every move is checked by a STARK proof**. **That's hash-based: no BN254, no trusted setup.** This is the "post-quantum Starknet feature" in Bob's question.
- **What's hidden:** on a channel that's already open, who paid, who was paid and how much. **What's visible:**
  - the first payment to someone shows their private account;
  - adding money shows the account and amount;
  - a cash out shows the destination and amount.
- **Trust trade-offs, in Gloam's own words:**
  - "The pool's auditor key can read what an account does": viewing keys are stored encrypted to an auditor key, for lawful requests.
  - "**Starkscan's prover sees each transaction it proves**": proofs are made by a proving service, not on the device.
  - Deposits are screened by Starknet.
- **Accounts:** derived from the user's own wallet signature, the same pattern as on Elysium, with the same quantum weakness (note 05, part 3).
- **Money in and out with Circle's CCTP:** in from 14 chains, and cash-out to every one of them through Circle's Forwarding Service, one relayed Starknet transaction to a **fresh one-time account**, so cash-outs aren't linked to each other.
  - **HyperEVM is on both lists** (`cctp.ts:163`: chain 999, CCTP domain 19, native USDC).
  - Fees: Circle's fast fee (12 bps from Starknet, Nov 27), a forwarding fee, and Gloam's relay and burn fees.
  - **Elysium is not on the list**: "Robinhood Chain, Tempo and Elysium have no CCTP: they need a first hop to a CCTP chain (Relay to Base)."
- The Starknet SDK and MCP support is "built and ships with their next release".

## 4. Combining Starknet's hash-based pool with Hyperliquid liquidity

The idea: **fund Hyperliquid trading accounts from a private balance checked by STARK proofs, not BN254.** It works, and most pieces are live.

### The route (Option S)
```
Private USDC in Gloam's STRK20 account on Starknet   (STARK proofs: no BN254)
   │ 1. private cash out → fresh one-time account → Circle CCTP burn (one relayed tx)
   ▼
Circle forwards and mints USDC on HyperEVM to a fresh seat address
   │ 2. into HyperCore (HyperEVM's CoreWriter / USDC route: to confirm)
   ▼
The seat's Hyperliquid account; the device trades with a trade-only API wallet
   │ 3. close → USDC back to HyperEVM → CCTP to Starknet → back into the private balance
   ▼
Private USDC on Starknet
```

**Why it's interesting:**
- **The money side avoids BN254 entirely.** Given the Dec 6 warning, this is a real advantage over funding from Elysium's BN254 vaults. And STARK proofs also hold up against a future quantum computer.
- **It doesn't wait on Kinetiq.** Elysium's `ElysiumCoreWriter` still isn't live: Alchemy's Elysium FAQ says the HyperCore precompiles and CoreWriter aren't exposed yet, and no address or ABI has been published. **HyperEVM's CoreWriter is already live**, so the seat contracts from `PRIVATE-HYPERLIQUID.md` could be deployed **on HyperEVM** today, with the same rules: trade-only device key, money only goes home, lifetimes.
- **Gloam already cashes out to HyperEVM.** The hardest piece, private exit to Hyperliquid's chain, exists in their app.

**What it costs or gives up:**

| | Option S (Starknet-funded) | Option E (Elysium seats, the current plan) |
|---|---|---|
| Proofs behind the private balance | **STARK (hash-based)** | Groth16 on **BN254** (under the EF warning) |
| Ready today? | Mostly. Gloam's Starknet app is live, HyperEVM CoreWriter is live. Gloam's Starknet SDK is "next release" | **Blocked** on `ElysiumCoreWriter` |
| Who sees what | Starkscan's prover sees each proven transaction. The auditor key can read accounts. Deposits are screened | Gloam's relay. No auditor key |
| Fees per round trip | Circle fast fee (~12 bps) + forwarding, Gloam's fees, both ways. Hyperliquid's 1 USDC withdrawal | Gloam's 0.5%, no bridge if CoreWriter moves USDC |
| Speed | CCTP fast transfer (seconds to minutes) each way | One chain, once CoreWriter lands |
| Where it lives | **Outside Elysium.** Seats on HyperEVM; money on Starknet | On Elysium, next to Cloak's launches and $CLOAK |
| Contracts Cloak writes | Seat contracts on HyperEVM (new chain for Cloak) | `CloakPerpSeats` on Elysium (planned) |

**Still visible either way** (true of every Hyperliquid account):
- positions, orders, liquidation prices and P&L;
- the funding amount and time (Starknet cash-outs show amount and destination);
- the device's IP address, which Hyperliquid's API sees.

### What we must not claim
"Post-quantum perps" is **not** honest for either option. The trading account signs with secp256k1, Hyperliquid's own consensus and bridge are ordinary cryptography, Circle's attestations are signatures, and Gloam's Starknet account is still derived from a wallet signature.

The honest line: **"Your trading account is funded privately from a pool checked by hash-based proofs: no BN254, no trusted setup."**

## 5. Recommendation

1. **Offer both funding sources behind one Cloaked Perps app.** The trading half is identical: seat account, trade-only API wallet on the device, builder fee into the $CLOAK buyback. Only the funding source differs.
   - **Elysium (BN254 vault)**, for users already private on Elysium, once `ElysiumCoreWriter` ships.
   - **Starknet (STRK20 via Gloam)**, for users who want hash-based proofs, and **available sooner**.
2. **Start with Option S on testnet as the post-quantum branch's first real feature** (fits the "post-quantum branch on testnet" idea of Dec 7):
   - Gloam Starknet Sepolia → CCTP → HyperEVM testnet seat → Hyperliquid testnet.
   - Measure fees, timing and failure cases end to end before anything touches mainnet.
3. **Seat contracts on HyperEVM are the one new contract.** Same rules as `CloakPerpSeats`, built against HyperEVM's live CoreWriter. Answer the same questions as `PRIVATE-HYPERLIQUID.md` asks Kinetiq, but on HyperEVM where the answers can be tested now (does CoreWriter act for `msg.sender`, can it approve API wallets, the USDC route into HyperCore).
4. **Keep Cloak's identity on Elysium.** Launches, $CLOAK and the buyback stay there. Perps is the first Cloak product that reaches beyond Elysium, and its fees come home.
5. **CircuitX is not a partner to lean on.** It's a small, new team with server-side custody and no privacy, and it uses a post-quantum label it can't support yet. It does show the market wants "Hyperliquid liquidity, nicer front end, a new chain's story". Watch them for when Starknet's PQ L1 testnet lands (~mid-January if the 45 days hold).

## 6. Questions

**For Duke (Gloam):**
1. When does Starknet support ship in the Gloam SDK, and will it expose cash-out to a given address (a seat) on HyperEVM?
2. Is there a way to bring USDC **back** from HyperEVM straight into a private account (CCTP in), without a public Starknet account in between?
3. What does Starkscan's prover keep, and can proving move to the device?

**To check on HyperEVM (testnet):**
1. The CoreWriter actions available today, and whether a contract's HyperCore account is its own address.
2. The USDC route between HyperEVM and HyperCore (system address or Circle's route) and its cost.
3. Whether a seat can approve and revoke an API wallet through CoreWriter.

## Sources
- CircuitX app bundle and docs, read Dec 7: `circuitx.trade`, `docs.circuitx.trade`, [circuitx-docs repo](https://github.com/MakindeAhmed2110/circuitx-docs), [Devfolio: circuitx](https://devfolio.co/projects/circuitx-243d)
- Starknet L1: [crypto.news](https://crypto.news/starkware-starknet-l1-launch-ethereum-settlement/), [BSC News](https://bsc.news/news/starknet-l1-quantum-resistant-testnet-mainnet), [Cryptopolitan](https://www.cryptopolitan.com/starkware-proposes-quantum-resistant-l1-to-secure-starknet-assets/)
- STRK20: [Starknet privacy docs](https://docs.starknet.io/build/starknet-privacy/overview), [L2BEAT: STRK20](https://l2beat.com/privacy/projects/strk20), [OpenZeppelin audit](https://www.openzeppelin.com/news/privacy-contracts-audit), [Starknet: privacy live](https://www.starknet.io/blog/privacy-live-on-starknet/)
- Gloam repo `main` `0a0f27b9`: `app/src/app/blog/live-on-starknet/page.tsx`, `app/src/lib/starknetPrivacy/cctp.ts`, `cctpOut.ts`, `packages/sdk/src/starknetInfo.ts`
- Elysium HyperCore status: [Alchemy Elysium FAQ](https://www.alchemy.com/docs/reference/elysium-api-faq), [Dwellir](https://www.dwellir.com/blog/what-is-elysium), [Kinetiq: Building on Elysium](https://elysium.kinetiq.xyz/docs/building-on-elysium)
