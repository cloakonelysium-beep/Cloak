# CloakBurner: specification

Status: **on testnet** (`0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f`, battle round 1 passed). **Mainnet: `0x93a79e56efe7e185653c22b6e5966bd2778d48f9`** (deployed Dec 3, 2026 at block 16241463, D-11).
Code: `contracts-gloam/src/CloakBurner.sol`. Tests: `contracts-gloam/test/CloakBurner.t.sol`. Decision: D-03.

## What it does

Where $CLOAK goes to be burned. Any source just sends $CLOAK to it: `CloakBuyback` (75% of every buy, and $CLOAK
revenue), `CloakGovernor` (burned deposits), and anything added later. Adding a source never needs a new contract.

Anyone may call `burn()`, and it burns everything the contract holds:

1. with the token's own `burn(uint256)`, which lowers the total supply;
2. whatever that doesn't remove goes to the dead address (`0x…dEaD`).

`CloakBuyback` calls it in the same transaction as each buy, so bought $CLOAK is burned at once.

## What nobody can do

It has no owner and no admin. Nothing leaves it except by burning. It can't send $CLOAK, or any other token, anywhere
else.

## What it records

- `burnedFromSupply`: burned with the token's `burn()`. Counted only for what both the total supply and the burner's
  balance show went away, so a token whose `burn()` does nothing, or moves tokens instead of burning them, never
  inflates the record.
- `sentToDead`: sent to the dead address.
- `rounds`, `totalBurned()`, `pending()`.
- Event `Burned(caller, fromSupply, toDead)` for every round.

## Tests

11: a token with and without `burn`, a `burn` that does nothing, burns half, or moves tokens instead of burning, a token
whose `transfer` returns nothing, one whose `transfer` returns false (the burn reverts and keeps the tokens), nothing to
burn, re-entry, a constructor with no token, and fuzzed rounds. The governor's invariant run also burns at random and
checks the books.

## Burning $CLOAK through it (mainnet)

Anyone can burn their own $CLOAK through the burner, and it's counted on chain for the token page:

1. **Send the $CLOAK to the burner's address**, an ordinary token transfer from any wallet. It can't come back out:
   nothing in the burner can send it anywhere.
2. **Call `burn()` on the burner.** Anyone can, and it burns everything the burner holds. The token page has a
   button for it, or use the explorer's "write contract" tab.

The $CLOAK total supply falls by exactly that amount, `burnedFromSupply` and `totalBurned()` go up, and a
`Burned(caller, fromSupply, toDead)` event records it. Rehearsed on a mainnet fork on Dec 3, 2026: 0.5% of the supply
(5,000,005.05 $CLOAK) sent and burned, supply 1,000,001,010 → 995,001,004.95, nothing to the dead address.

**The burns so far (read Dec 12):** one round, on Dec 3, 2026 at 16:55 UTC. The treasury sent 10,000,100 $CLOAK (1% of
the launch supply) and called `burn()` (tx `0x5bf8554d6b5299492110a48597dbfea95710d12fb6770a4852defad9bea9c2b7`).
`burnedFromSupply` reads 10,000,100, `sentToDead` 0, `rounds` 1. Total supply 990,000,909.999999999999998804.

$CLOAK's own `burn(amount)` also works from any wallet, but that burn isn't counted by the burner.

Deploy: `node e2e-gloam/deploy-burner-mainnet.mjs --rehearse`, then
`NODE_USE_ENV_PROXY=1 node e2e-gloam/deploy-burner-mainnet.mjs` with `MAINNET_DEPLOYER_PK` set (never the testnet key).
Cost: about 0.00074 HYPE.
