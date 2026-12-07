# Cloak research

Research notes on other products and technologies Cloak could take ideas from. **Nothing here is built.** Each note says what's worth doing, at what size, and what to check first.

| # | Note | Verdict |
|---|---|---|
| 00 | [What Cloak has today](00-WHAT-CLOAK-HAS.md) | The baseline (from `ramses`, Dec 5) |
| 01 | [privacycash.fun](01-PRIVACYCASH-FUN.md) | Weaker privacy than Cloak; four product ideas |
| 02 | [A creator's earnings into a private balance](02-PRIVATE-CREATOR-EARNINGS.md) | Small and high value; no new contract (creator = receive box) |
| 03 | [Private limit orders](03-PRIVATE-LIMIT-ORDERS.md) | Doable on today's contracts (proofs made ahead, keeper-triggered); keeper state on disk first |
| 04 | [Shield-and-buy](04-SHIELD-AND-BUY.md) | Build as a guided flow through batch rounds, not a one-click instant swap |
| 05 | [Post-quantum](05-POST-QUANTUM.md) | Now: hybrid TLS, Gloam's ML-KEM sealing. Next: a private account not derived from a wallet signature. Includes the account spec: passkey direct (default), Google via a never-on-chain wallet, wallet, 24 words, each with who holds custody |
| 06 | [Conclusions, Dec 5](06-CONCLUSIONS-DEC5.md) | Limit orders first (with Nillion Covenants compared), shield-and-buy next, private creators on the roadmap (through a seat), privacycash closed |
| 07 | [Cloak and quantum computers](07-POST-QUANTUM-PAPER.md) | A public explainer, draft; confirm the marked lines first |
| 08 | [The BN254 warning](08-BN254-WARNING.md) | Private balances exposed (Gloam BN254), launches not; a few hundred dollars at stake, bounded by caps. Hold caps, publish first, build the "move my balance" flow |
| 09 | [Attack surface if BN254 proofs are forged](09-ATTACK-SURFACE-BN254.md) | Contracts, not just circuits: vaults and escrows (bounded by caps), gates and receipts (not bounded); Gloam: post-quantum addresses shipped, no BN254 response yet; Cloak can't pay gloamr2 |
| 10 | [The three-part fix](10-THREE-PART-FIX.md) | Hash-based proofs fix forged proofs (classical and quantum) only. Also needed: ML-KEM sealing (Gloam SDK 0.12) and a quantum-safe account. Private-side contracts are redeployed against new vaults; do proofs and accounts as one migration |
| 11 | [The message to Gloam; BLS12-381 vs BN254](11-GLOAM-OUTREACH.md) | Final message to Duke (SDK 0.12 safety, BN254 plan, wrapping and zero-knowledge traps). BLS12-381 is a stopgap that means rebuilding twice; go straight to hash-based proofs. Their costs: bigger proofs, more gas, newer code |
| 12 | [CircuitX, Gloam on Starknet, and Cloaked Perps](12-CIRCUITX-AND-STARKNET-PERPS.md) | CircuitX is a Starknet front end over Hyperliquid with server-side custody, no privacy and no real post-quantum yet. Gloam's Starknet (STRK20, STARK proofs) can cash out to HyperEVM: fund Hyperliquid seats with no BN254, sooner than Elysium's CoreWriter. Offer both funding sources; never say "post-quantum perps" |
| 13 | [Cloaked Perps and BN254](13-CLOAKPERPS-AND-BN254.md) | Cloaked Perps has its own four BN254 circuits and pool, so it's more exposed than swaps. Nothing is deployed, so it can switch proof system with no migration and skip its ceremony. Don't go BLS12-381; spike a Starknet version (STRK20 margin, one-time position accounts, pool in Cairo), which costs visible leverage |
| 14 | [Duke's reply, checked](14-GLOAM-REPLY-DEC7.md) | The post-quantum SDK checks out (hybrid combiner sound, format final, old readers safe; no outside review yet). Pay gloamr2 now. Cloak's own gloamr2 needs a stored random ML-KEM seed, so it depends on the passkey account. No BN254 timeline from Gloam: don't plan around it. **Update:** hash-based proofs checked on chain, Poseidon/tree/`IGloamVault` likely unchanged (redeploy, not rewrite), proofs tens of KB; may let Cloaked Perps stay on Elysium |
| 15 | [Login spec](15-PQ-LOGIN-SPEC.md) | For later. Three doors: wallet (derived, only you), Google/email via Privy (derived from Privy's wallet, you and Privy), passkey (the post-quantum door: the passkey's PRF secret is the seed, recovery words mandatory). Open problem: seeds |
| 16 | [Build brief: Gloam SDK 0.12](16-BUILD-BRIEF-SDK-0.12.md) | **The one thing to build now.** Keep wallet login; bump to 0.12; pay and receive `gloamr2` with the ML-KEM seed derived from the wallet signature; files, tests and rules for the build branch |
| 17 | [Post-quantum roadmap (public draft)](17-PQ-ROADMAP.md) | Deposits stay open; publish the three parts and ship them in small updates: PQ sealing (testnet now), hash-based proofs with a private move, a quantum-safe sign-in. TLS and owner keys parked; perps out (side project). Never "quantum-proof" |
