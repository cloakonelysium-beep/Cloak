# CloakBurner: specification

Status: **built and tested, not deployed.** Testnet first (D-05), then mainnet.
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
