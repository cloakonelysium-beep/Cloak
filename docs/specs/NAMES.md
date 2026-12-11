# Gloam names on Cloak

Status: spec. First written Dec 9 with three options. **Rewritten Dec 11** after reading how Gloam's names actually
work (Gloam's repository at `5e82e3cc`) and Duke's note that Gloam built the backend for free and partners add a
frontend fee. Nothing is built yet. Bob decides the questions at the end.

## The problem

A Gloam receive address is `gloamr1.` plus about 120 characters, and the post-quantum one (`gloamr2.`) about 1,674.
Nobody can read one, check one by eye, or say one out loud. Cloak's private addresses are Gloam addresses
(`packages/sdk/src/core/gloam.ts`: `receiveTag` is `gloamr1.`, the post-quantum form `gloamr2.`, same P-256 key).

## How Gloam names work (read from the code, Dec 11)

| | |
|---|---|
| **One registry, on Robinhood Chain mainnet** (chain 4663) | `GloamNames` at `0x62c435CE6886fa91e3b0e91500c6dC9219723457`, live since Nov 21 (block 119,798,738). It maps a name ("duke") to a holder wallet and the **P-256 key inside a Gloam address** |
| **It works on every chain** | That P-256 key receives on every network Gloam runs, Elysium included. So a name is read from Robinhood Chain and paid on any chain. Gloam's app reads names through Robinhood Chain's RPC whichever network it's on. **There's nothing to deploy on Elysium.** |
| **Reading is free** | `resolve(name)` gives the holder, the key and the expiry. It's a public view: anyone, Cloak included, reads it for nothing. That's the "free backend" |
| **Buying costs $GLOAM, on Robinhood Chain** | `register(name, keyX, keyY, holder, years)` takes $GLOAM from the caller straight to Gloam's treasury: 50 / 15 / 5 $GLOAM a year for 3 / 4 / 5+ characters, 1 to 10 years. `GloamNamesRegistrar` (`0x2B28b693EA3A880085fe582E55B7f0EEC86d3EDB`) buys one from a private $GLOAM note in Gloam's Robinhood Chain vault, so the paying wallet isn't shown |
| **No fee for partners in the contracts** | Neither contract has a referrer or partner cut. A partner that sells names through its own page charges its own fee on top, as a separate payment in the same flow. That's the "frontend fee" |
| **Rules** | a to z, 0 to 9 and underscore, 3 to 20 characters (no look-alike letters). 30 days' grace after expiry. Anyone can renew anyone's name. Gloam can reserve unheld names ("support") but can never take, change or re-point a held one |
| **Post-quantum** | `GloamNamesPQ` lets a holder add the ML-KEM half so the name pays a `gloamr2.` address. **It isn't deployed on mainnet yet** (Gloam's app has it as null on Dec 11), so today a name pays the classic `gloamr1.` address. Payments to it still open in a Cloak account, which keeps receiving on its classic address |
| **What's public** | The wallet that holds a name and the key it points at, both meant to be shared. Payments to the name stay private, exactly like payments to the full address |

The Dec 9 options are settled by this: names already work everywhere from one registry, so Cloak doesn't deploy its
own (old option 2) and doesn't ask Gloam for an Elysium registry (old option 1).

## What Cloak builds

**1. Pay a name, everywhere an address is typed** (free, no $GLOAM, no Robinhood Chain wallet):
- Send, payment links, receive requests, OTC deal buyers and the MCP tools take `@name` as well as an address.
- The site reads `resolve(name)` from Robinhood Chain's public RPC (added to the site's allowed connections), builds
  the Gloam address from the key, and shows it before anyone confirms, with the name's expiry.
- A name that's expired, in its grace period, or points at a different key than the last time this browser paid it,
  gets a warning first. The last key paid per name is kept in this browser only.

**2. Show your own name.** On Receive, above the address: the names registered to this account's key, read from
`NameRegistered` and `KeyChanged` events for that key (the registry has no reverse lookup, so events are the index).

**3. Get a name.** Two steps, Bob's choice:
- **First:** a "Get a name" button that opens Gloam's names page, with this account's address filled in. No fee.
- **Later, if wanted:** buy in Cloak. It needs $GLOAM on Robinhood Chain (private through the registrar, or from a
  wallet), so Cloak would also have to handle a Robinhood Chain wallet or a bridge. Cloak's frontend fee would be a
  second private payment to Cloak's Gloam address in the same flow, shown before confirming.

## Open questions for Bob

1. Build 1 and 2 now, with "Get a name" linking to Gloam (step 3 first)? Suggested yes: it's all free to read and
   needs nothing on chain from Cloak.
2. Buying in Cloak later, with a frontend fee? If yes, how much, and in what (on top of Gloam's $GLOAM price)?
3. Ask Gloam when `GloamNamesPQ` goes live on mainnet, so names pay post-quantum addresses.
