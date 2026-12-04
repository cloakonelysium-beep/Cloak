# Ramses: open questions and concerns

Internal. Written Dec 4, 2026, for Bob and the builder. Read with `RAMSES-PROPOSAL.md` (what we offer them) and, on
`continuous-innovation`, `docs/specs/VAULTS-AND-ROUTER.md` (router V5) and `docs/ROADMAP.md` ("Launches into Ramses v3
pools").

**Status of what we know.** Ramses's site and docs (ramses.xyz, docs.ramses.xyz) couldn't be reached from the research
session, so everything about Ramses below comes from Deez's messages, DefiLlama, Bitquery and token aggregators. Treat
it as unconfirmed until Ramses sends their Elysium contracts or docs.

What we believe so far:
- Ramses is a DEX, a ve(3,3)/x(3,3) design with tokens RAM, xRAM (governance, votes weekly on emissions) and hyperRAM
  (liquid xRAM on HyperEVM). Chains: HyperEVM (main), Elysium, Robinhood Chain, Arbitrum, Polygon.
- On Elysium it runs concentrated-liquidity pools ("Ramses v3", DefiLlama: Ramses CL V2). About $0.7M TVL there (Nov
  16–28). In one recent 7-day window it had about 33% of Elysium's CL volume, behind Aerodrome Slipstream at about 64%.
- Deez: on Elysium, 95% of trading fees go to the LP. Voters earn fees only on HyperEVM, and only on some pools.
- Ramses has been audited by Cantina (Bob, Dec 4).

---

## 1. For Ramses (ask Deez)

### Contracts and pools on Elysium (chain 99901)
1. The CL factory, pool, position manager (NFT), swap router and quoter addresses on Elysium mainnet. Anything on
   Elysium testnet (99801)?
2. How a pool is looked up: `getPool(tokenA, tokenB, fee)` or by tick spacing? Can two pools exist for the same pair?
3. The swap callback's name and arguments. Is it exactly Uniswap v3's `uniswapV3SwapCallback`, or Ramses's own?
4. Fees: which tiers or tick spacings exist, and who can change a pool's fee (`FeeAdjustment` on the factory)? How
   often does that happen, and can a fee change mid-block?
5. Are full-range positions supported, and are there minimum or maximum ticks we should know about?
6. Is there anything in the pools beyond Uniswap v3: hooks, dynamic fees, a fee taken by the protocol, transfer
   restrictions on position NFTs?
7. The license of their CL code. Can we deploy it on Elysium testnet for our test pools?

### Audit
8. Cantina's report: which version and which chain does it cover? Is the Elysium deployment the same code?
9. Any other audits, a bug bounty, and an incident contact.
10. Who controls the factory (multisig, timelock), and what can they change on live pools?

### Tokens and governance
11. Is RAM on Elysium, at which address, and is it a plain ERC-20 (no fee on transfer, no rebasing, no blocklist)?
12. xRAM on Elysium: can it be transferred at all? Is there a whitelist for contracts, and would Ramses add a Cloak
    voting contract to it?
13. Are there emissions or gauges on Elysium today, or planned? Who decides where they go?
14. Is hyperRAM available on Elysium, or only on HyperEVM?

### The partnership
15. Would Ramses put a "trade privately" option (Cloak's SDK) in its own app?
16. Would Ramses feature Cloak launches that seed Ramses pools, and list $CLOAK?
17. Would Ramses share the audit cost of the Ramses-specific Cloak contracts (router CL support, launch path)?
18. Who is the technical contact on their side for the integration and fork tests?
19. What do they want to see first to commit resources: a testnet demo, a mainnet fork run, volume numbers?

---

## 2. Router V5 + Ramses: technical concerns (for the builder)

1. **One kind of pool per route.** V5 can't mix a Ramses hop and a v4 hop in one swap. A trade between a token that
   only trades on Ramses and a Cloak launch token becomes two swaps through HYPE: two fees, two proofs, slower. Decide
   whether mixed routes are worth the extra audit scope. Recommendation: not for the first release.
2. **No split routing.** A trade goes entirely through the single best route; it isn't split between Ramses and our
   pools. Large trades get a worse price than an aggregator would give. Later, if volume justifies it.
3. **The quote can go stale.** The route is chosen at quote time. If the price moves, the trade reverts at `maxIn`
   instead of overpaying. That protects the user, but on thin pools it means more failed trades. Watch the revert rate.
4. **Contract size.** V5 is 23.6 KB against the 24 KB limit. CL support must move into a library or a separate
   contract. No existing check may be removed to make room.
5. **Callback security.** The CL callback is where funds are paid. It must only accept a pool that passes the factory
   check, and only during a swap the router started. Fuzz this with fake pools and fake callbacks.
6. **Live fees.** Ramses changes fees per pool, so the router and quoter must read the fee live, never store it.
7. **Testnet.** If Ramses isn't on Elysium testnet, our "testnet first" rule (D-05) needs test CL pools (their code if
   the license allows, otherwise Uniswap v3's). The real test is the mainnet fork against their actual pools.
8. **Audit scope.** CL support goes into `docs/AUDIT-SCOPE.md`. Nothing touching CL goes to mainnet before the audit.
   Ramses's Cantina audit covers their pools, not our router code.

---

## 3. For Gloam

1. Will Gloam list RAM, and other major tokens that trade on Ramses, in its vault? Our rule is "Gloam first"; the
   ecosystem vault 2 takes the ones Gloam won't list.
2. Will Gloam's relay accept router V5 with CL support, or do we keep running our own relay for it?
3. Private LP positions and private xRAM votes would be new kinds of escrow. Do they fit Gloam's circuits as they are
   (a withdrawal into a one-time escrow, value returned as new notes), or would they need a new circuit?

---

## 4. Privacy limits we must state honestly (in the proposal and in marketing)

1. **Bridging in is public at the source.** A bridge transfer shows the sending wallet on the source chain. Privacy
   starts when the money lands in the private balance.
2. **Small crowds give weak privacy.** A trade is hidden among the other users of the same vault. New tokens and small
   caps mean few people to hide among at first.
3. **Size and timing can give a trader away.** If someone shields an unusual amount and the same amount trades on
   Ramses a minute later, the two can be linked. Batching and standard sizes (the batcher) help, and the app should
   warn about it.
4. **A private LP position is still a public position.** Its size, range and fees are visible on chain. Only the owner
   is hidden.
5. **Gloam's caps.** Every asset starts with small deposit caps. Big amounts are split into parts, and a full vault can't
   take more until Gloam raises the cap.

---

## 5. Decisions for Bob

1. **Where $CLOAK's main liquidity lives.** A second pool on Ramses means two shallower markets unless it's seeded
   properly. Seed it from the buyback's ecosystem share (25% of bought $CLOAK)? That changes the tokenomics document.
2. **Routing stays neutral.** The router always takes the best price for the user. We can feature Ramses everywhere
   else, but we shouldn't promise to route to Ramses when another pool is cheaper. Confirm this is the line.
3. **Mixed routes and split trades**: in the first release or later (section 2)?
4. **The Ramses launch path's fee split** between the creator, Cloak and the position, and whether it's offered to every
   launch or only some.
5. **What we ask Ramses for**: incentives were dropped (they cost Ramses money with little return on Elysium). Keep the
   asks to front-end integration, co-marketing, technical support and audit cost-sharing?
6. **Private LP positions and private xRAM voting**: promise them as "next" or present them only as a shared vision?
   Recommendation: present them as a vision, and commit only to items 1 to 3 of the proposal.

---

## 6. Facts to check before anything goes public

- Ramses's Elysium TVL and volume share (DefiLlama numbers move fast; quote them with a date or not at all).
- The scope of Ramses's Cantina audit.
- Cloak's own external audit: still "quote being sourced" (roadmap, Nov 29). The proposal must not say "audited".
