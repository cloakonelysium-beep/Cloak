# Names for private addresses on Elysium

Status: spec, not built. Written Dec 9 after Bob asked for "something around Gloam names, because those addresses are way
worse than wallet addresses". Nothing here is decided until Bob reviews it.

## The problem

A Gloam receive address is `gloamr1.` plus about 120 characters, and the post-quantum one (`gloamr2.`) is far longer,
because it carries an ML-KEM-768 key of 1,184 bytes. Nobody can read one, check one by eye, or say one out loud. Today a
Cloak user pastes it and hopes.

## What Gloam already has

Gloam built this on its home chain (chain 4663), live since Nov 21:

| Contract | What it does |
|---|---|
| `GloamNames` (`0x62c4…3457`) | A name ("duke") points at the P-256 key inside a `gloamr1` address. 3 to 20 characters, a to z, 0 to 9 and underscore, so look-alike letters can't copy a name. Paid yearly in $GLOAM (50 / 15 / 5 GLOAM for 3 / 4 / 5+ characters), straight to Gloam's treasury. 30-day grace period. Anyone can renew any name. The owner can reserve names nobody holds ("support") but can never take, change or re-point a name someone holds |
| `GloamNamesPQ` | The name's holder adds the ML-KEM-768 half, so the name resolves to a full post-quantum `gloamr2` address. No owner, no admin |
| `GloamNamesRegistrar` | Claims a name from a private $GLOAM balance in one relayed transaction, so the wallet that pays isn't linked to the name |

Privacy: the wallet that holds a name and the key it points at are public, as they're meant to be shared. Payments to
the name stay private, exactly as payments to the full address.

None of it is on Elysium.

## Options

1. **Ask Gloam to deploy GloamNames on Elysium.** One name works on every chain Gloam serves, and we build nothing on
   chain. But it's paid in $GLOAM, which isn't on Elysium, and it waits on Gloam during their post-quantum move.
2. **Cloak deploys Gloam's same contracts on Elysium, unedited, paid in $CLOAK.** We control the timing, every name
   paid adds to $CLOAK's use, and the code is Gloam's reviewed code. But names on Elysium wouldn't match names on
   Gloam's chain, and a name someone holds there could be taken here by someone else.
3. **A lookup only, no new names.** Cloak's site reads names from Gloam's chain and resolves them to addresses for
   Elysium payments. Cheapest, but it needs a second chain's RPC on every lookup and only helps people who already
   bought a name on Gloam's chain.

**Suggestion:** talk to Gloam first (option 1), since one name everywhere is what users expect. If Gloam would rather
not, go with option 2 on the post-quantum baseline, with `GloamNamesPQ` from day one, and reserve the names of every
Gloam name holder's choice for a set window so nobody can squat them.

## What the site does either way

- Every place that takes a Gloam address (Send, Pay links, Receive, OTC deal buyers, payment requests) also takes a
  name, and shows the address it resolved to before anyone confirms.
- Receive shows your name above your address, with a "Get a name" button if you have none.
- A name that expired, or that points at a different key than last time, shows a warning before paying.

## Open questions for Bob

1. Option 1, 2 or 3?
2. If option 2, prices in $CLOAK per year, and do they go to the treasury or the burner?
3. Build it with the post-quantum baseline, or before?
