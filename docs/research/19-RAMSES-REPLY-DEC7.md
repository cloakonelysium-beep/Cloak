# Research 19: Ramses' reply (Deez, Dec 7) and what it means next to the BN254 hold

Status: **research only, nothing built.** Written Dec 7, 2026. Deez (Ramses) answered Bob's two messages. Checked against `docs/specs/RAMSES-LAUNCHES.md`, `CloakRamsesSeeder.sol` and the roadmap on `origin/continuous-innovation` (the work itself is on `origin/ramses`).

## 1. What Deez said, against what we had

| Topic | Deez | Our spec / code | Status |
|---|---|---|---|
| Testnet | Ramses is on mainnet only | Ramses' own contracts don't exist on Elysium testnet, so the Ramses part runs on a mainnet fork. **Cloak's side still follows D-21:** the `ramses` branch, then `continuous-innovation` (testnet). The roadmap's "(Bob, Dec 5)" tag on that line was added by an earlier session; Bob didn't decide to skip testnet | Matches; wording fixed here |
| Licence (kBUSL) | "Totally fine to build on top as we're hosting the liquidity" | Spec: Cloak only calls their deployed contracts; get it in writing | **Answered informally.** Keep the message as the record; a line from `management@ramses.exchange` would be firmer before mainnet |
| Gauges | Turned on pool by pool, usually when a partner co-bribes (Ramses matches). No vote direction on Elysium: they send RAM straight to the pool. Flipped around the epoch switch (Wed 7pm ET) | Spec: gauges only where Ramses' admin adds them | Matches |
| Who earns what | Fee-only launches are fine. **LPs get RAM emissions on Elysium.** "xRAM voters receive fees only on HyperEVM" | Spec: in a gauged pool, voters take 100% of swap fees, LPs earn RAM | **Unclear.** On Elysium, does a gauged pool still pay swap fees to LPs, or do the fees go somewhere else? Read one of the 15 live Elysium gauges on chain, or ask |
| Listing | Just the token address and a PNG logo for now; automation later | Spec: listing was an open question | New: a manual step per launch (send the address and logo to Ramses) |
| Co-marketing | Through @danielpagan, per campaign | — | New contact |
| $CLOAK pool | Any seed amount. A small very-wide-range pool plus a bigger narrower-range pool; 1% fee is fine | — (the seeder uses one full-range 2% position for launches) | Advice for $CLOAK's own pool, not launches |

## 2. The seeder already handles gauges
`CloakRamsesSeeder` has `collectFees(token)` and `collectRewards(token, rewardTokens)`, both split 80 / 20 creator / Cloak. If Ramses switches on a gauge and sends RAM, the creator and Cloak still get paid. Nothing to change. If the fee question in section 1 turns out to mean "LPs keep fees *and* get RAM on Elysium", that only helps creators.

## 3. The catch: private trading of Ramses launches sits on the BN254 hold
Per the roadmap, private trading of Ramses-launched tokens needs **Router V5** (the CL route) and **launch vault 2** (which admits the Ramses factory). Note 18 puts launch vault 2 on hold (a new BN254 vault) and Router V5 in "deploy twice".

What can ship without them, with no BN254 exposure:
- `CloakRamsesSeeder` and the Ramses premium factory (sealed bids, keccak only);
- public trading on Ramses' app and aggregators.

So the options are:
- **A. Ship Ramses launches public-only now**, and add private trading after the vault move. The launch page says so.
- **B. Wait** and ship everything together on the new vaults.
- **C. Ship launch vault 2 anyway**, against Duke's advice. Not recommended.

Recommendation: **A**, if Bob wants Ramses live before the move. Otherwise B. The `ramses` branch still goes through D-21 (CI branch, fork tests, security review) first.

## 4. $CLOAK's own pool on Ramses (Deez's point 2): **open question, parked**

Bob, Dec 7: Cloak has no liquidity to seed a $CLOAK pool yet, so this is an open question on the internal roadmap, not a plan. Deez's advice, for when it's picked up:
- Two positions, as Deez says: a small full- or very-wide-range position, which never goes out of range, and a larger narrower one, which earns more but stops earning (and holds one side only) when the price leaves the range. The narrow one needs someone to watch and move it.
- 1% tier (tick spacing 100) for a volatile token. Deez's advice; it matches the spec's fee table.
- Gauges switch on around Wed 7pm ET. If Cloak co-bribes, Ramses matches. That's a cost decision for Bob, not a contract change.
- Montra's pool already routes $CLOAK through KyberSwap (spec section 1), so a Ramses pool splits liquidity unless one side is meant to lead.

## 5. Open items (no rush, per Bob)
1. On Elysium, do LPs in a gauged pool keep swap fees, or only get RAM?
2. Licence: is the chat enough, or a line from their licence contact?
3. Ramses launches: A (public-only now) or B (wait for the vault move)?
4. **$CLOAK pool on Ramses:** where the seed liquidity comes from (treasury, buyback, a partner), and whether it leads or Montra's pool does. Parked until there's liquidity.

## 6. Branches (checked Dec 7)
- `main` (mainnet) is fully inside `continuous-innovation` (testnet): 0 commits missing.
- `ramses` was 74 commits behind `continuous-innovation` and had nothing of its own left (its work was already merged into testnet). Fast-forwarded to `continuous-innovation` (`20d6c50`), so `ramses` now holds all of testnet. Nothing deployed.
