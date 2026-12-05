# Research 02: a creator's raise and fees into their private balance

Status: **research only.** Written Dec 5, 2026. Idea A from note 01, approved by Bob to document.

## What happens today (read from the code)

| Money | Paid by | Goes to | Code |
|---|---|---|---|
| The raise (net of fee and LP) | `CloakAuction.withdrawProceeds()`, which anyone can call | `params.creator` | `contracts/src/CloakAuction.sol:531` (also `CloakAuctionPremium`) |
| The creator share of tokens | A vesting contract | `params.creator` | `CloakFactory.sol:102` |
| Trading fees (80%) | `CloakV4Hook.collectFees(token)`, which anyone can call | `feeTo` = the launch's creator | `contracts-v4/src/CloakV4Hook.sol:222,264` |
| Ramses launches' fees | `CloakRamsesSeeder.collectFees` | the creator | `contracts/src/CloakRamsesSeeder.sol:332` |

`params.creator` defaults to `msg.sender` (`CloakFactory.sol:81`), and the Create page never sets it. **So every creator is paid in public HYPE, at the wallet that created the launch.** Anyone can follow the creator's raise from there: whether they sell, where they bridge, which CEX deposit address they use. The bell (`bell.tsx`) lists "proceeds" and fees for the creator to pull to that wallet.

## The good news: the contracts already allow it

- `params.creator` can be **any address**.
- A `CloakGloamReceive` **box** is a plain address anyone can pay, before or after it exists on chain (CREATE2, `boxOf(ownerKey, n)`). It has `receive() external payable {}`, so it takes HYPE from `_sendHype` and from the hook's 50k-gas `call`. Its owner's app moves what arrives into the private balance through the relay (`shield`).
- If a payout ever bounces, both payers hold it (`refundOwed`, `heldFees`) rather than failing, so nothing gets stuck.

So: **creator = the creator's own receive box**. Then the raise, the fees and the vested tokens land in the box, and the app shields them. **No new contract**, so it stays out of the audit scope.

## What to build (small)

1. **Create page:** a "Get paid privately" option, on by default once tested. It sets `creator` to the box `boxOf(myReceiveKey, n)`, with a fresh `n` per launch so two launches can't be linked through it.
2. **Bell and creator view:** look up launches by box as well as by wallet; after `withdrawProceeds` or `collectFees`, run the box's `shield` (already used for deposits).
3. **Caps:** Gloam's vault takes 12 HYPE per deposit (as of Nov 13), so a 300 HYPE raise is shielded in about 25 pieces. The app already splits deposits. Check the relay's gas budget for big raises.
4. **Vested creator tokens:** the box receives launch tokens. Shield them into `CloakLaunchVault`(2), which the box allows (it shields into Gloam's vault and Cloak's launch vault). Confirm the vesting contract's `release` can be pushed by anyone (or the keeper) to the box.
5. **Ramses launches:** the same, through the seeder's creator address.

## What stays public, so the page should say so
- **Who launched:** `launches.push(..., msg.sender, ...)` records the wallet that called the factory. To hide that too, launch **from a seat** (as Privacy on Elysium does on Montra with `launchFromMine`). A seat launch is the full version; the box payout alone is the small version.
- **The amounts:** a raise is public by nature (bids and clearing price), and so are the deposits into the vault. What becomes private is **where the money goes next**.
- **Timing:** shielding all of a raise right after settlement is visible as "this box deposited X". That's fine: the box isn't the wallet.

## Risks and checks
- The box's owner key must be backed up. A creator who loses the private account loses the payout, unlike a wallet payout. The recovery work (`docs/specs/BROWSER-RECOVERY.md`) matters more here.
- Fork test: settle a launch with `creator = box` (undeployed and deployed), `withdrawProceeds`, `collectFees`, vesting `release`, then `shield` in pieces.
- Creators who want public accountability (a team wallet) can keep the wallet payout. Make it a choice and show it on the launch page ("the creator is paid privately").

## Montra and $CLOAK
For Montra launches made through Privacy on Elysium, the seat already claims fees and moves them back to the private balance. Cloak's own $CLOAK fees go to `CloakMontraSink` / `CloakBuyback` on purpose, and stay public as proof of the burns.
