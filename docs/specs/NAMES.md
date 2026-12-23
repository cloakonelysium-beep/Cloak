# Gloam names on Cloak

**Built (Dec 19, `fast-shield-names`): paying names and short addresses.**
- Send privately takes `@name` and short `gloamr3.…` addresses as well as `cloak:` ones (SDK `resolvePayee`,
  `packages/sdk/src/core/gloamNames.ts`). A name is read from `GloamNamesPQ` on Robinhood Chain (free, public RPC) and
  pays only when its holder set the post-quantum key; a short address is read from Base and checked by Gloam's SDK.
- As the payer types, a line under the field shows the address it pays, the name's expiry, a warning in the 30 days'
  grace, and a warning when the name now points somewhere other than this browser's last payment to it. On send it's
  looked up again and must match what was shown.
- Portfolio's "Copy my address" gives the short address, written on Base by Cloak's relay (SHORT-ADDRESSES.md, Dec 22).
  Names and short addresses are testnet only for now (Bob, Dec 22).
- Checked live, read only, Dec 19: `@duke` has its post-quantum key set and pays a `gloamr2.` address. `@cloak` is
  unregistered (5 letters: 5 $GLOAM a year).
- Not built: names in payment links, OTC and the MCP tools, renewing a name, and pointing one at another address.

**Built (Dec 23): buying a name with HYPE, on Cloak, without waiting for Gloam.** The registry lets anyone buy a name for
somebody else, so Cloak's relay does. The page is `/app/names`, hidden on mainnet until Bob announces it.

1. The person searches a name and picks 1, 2 or 5 years. The relay quotes a price in HYPE and an address made for that one
   order. The order is sealed by the relay, so its terms can't be changed, and saved on the person's device before paying.
2. The app cashes that much HYPE out of the private balance to that address.
3. The relay (`services/keeper/names.mjs`) registers the name to its own wallet with the person's keys, adds the
   post-quantum half (only a name's holder may), and hands the name to a key made from the person's private account. Then
   it sweeps the HYPE. Its $GLOAM pays Gloam.

- **If a step fails:** every step is read from the chains, so the same order can be sent again, also after a restart. If
  somebody else took the name first, the HYPE goes back to one of the person's receive addresses, less that transfer's
  gas, and moves into the private balance by itself.
- **What the person trusts the relay with:** the HYPE between paying and getting the name. It can't change who the name
  pays or hold back one it handed over.
- **What's public:** the name, the private address it pays, and that some private balance paid the price at that time.
- **Settings on the keeper:** `NAME_PRICES` ("3:a,4:b,5:c", HYPE a year for 3, 4 and 5 or more characters; unset means off),
  `NAMES_PER_DAY` (50), and for a test on a copy of the chain `NAMES_RPC`. It needs $GLOAM and a little ETH on Robinhood
  Chain in the relay's wallet. On testnet it stays off, since names cost real $GLOAM.
- **Prices are fixed in HYPE,** so they need a look when $GLOAM or HYPE moves a lot. The daily limit caps what a wrong price
  can cost.
- Tests: `services/keeper/names.test.mjs`, and `e2e-gloam/fork-names.mjs` on a copy of Robinhood Chain with the real registry.

Earlier status (Dec 11): **unblocked Dec 11, 22:17 UTC: Gloam's post-quantum names are live** (`GloamNamesPQ` on Robinhood Chain at
`0xEF8103d6563e0C292655c1a8a3624b3a6171cD4a`, checked on chain Dec 12: it reads the registry at `0x62c4…3457`, and no
name has a post-quantum key set yet, Duke's included). Not started: after launch, on Bob's word. First written Dec 9, rewritten Dec 11 after reading
how Gloam's names work (Gloam's repository at `5e82e3cc`) and Duke's note that Gloam built the backend for free and
partners add a frontend fee. Nothing is built yet.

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
| **Post-quantum** | `GloamNamesPQ` lets a holder add the ML-KEM half so the name pays a `gloamr2.` address. **Live since Dec 11** at `0xEF8103d6563e0C292655c1a8a3624b3a6171cD4a` (Robinhood Chain), reading the registry above. Until a holder sets the key, a name pays the classic `gloamr1.` address, which Cloak doesn't pay (below). Payments to it still open in a Cloak account, which keeps receiving on its classic address |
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

**3. Get a name,** from the private balance on Elysium, once Gloam offers buying from any chain (the idea below).
No redirect to Gloam's page and no $GLOAM (Bob, Dec 11). Cloak's frontend fee is a second private payment to Cloak's
Gloam address in the same flow, shown before confirming.

All three wait for post-quantum names, and pay only `gloamr2.` addresses.

## Bob's decisions (Dec 11)

- **Wait for Gloam's post-quantum names.** Cloak shows and accepts only `gloamr2.` addresses (testnet already), so it
  won't send anyone to a name that pays a `gloamr1.` address. Nothing about names is built until `GloamNamesPQ` is live
  on mainnet.
- **No redirect to Gloam to buy a name with $GLOAM on Robinhood Chain.** An Elysium user shouldn't have to leave for
  another chain and buy a token they don't hold. Instead, Cloak suggests to Duke the idea below, to land before or
  with post-quantum names.

## The idea for Gloam: buy a name from any chain, in that chain's money, privately

**What the user sees, on Cloak (or Gloam, or any partner) on Elysium:** "Get @name for 1 year: 4.10 USDC", paid from
their private balance in USDC, HYPE or $CLOAK. A minute later the name pays their `gloamr2.` address on every chain.
They never touch Robinhood Chain or $GLOAM.

**How it could work, using what Gloam already runs:**
1. **A quote from Gloam's API:** `POST /api/v1/names/quote { name, years, chainId, asset, partner key }`. Gloam prices
   the name's $GLOAM cost in the asset asked for, plus the partner's frontend fee if it set one, valid a few minutes.
2. **The user pays privately on their own chain:** a normal private payment from their balance to Gloam's treasury on
   that chain (and the partner's fee as a second payment to the partner's Gloam address), with the quote's id in the
   sealed memo. Nothing new on chain: Gloam's vault already does private payments.
3. **Gloam's relay registers the name on Robinhood Chain** for the user, through `GloamNames.register` and
   `GloamNamesPQ`, holder their own EVM address and keys their `gloamr2.` address. Gloam pays the $GLOAM from its own
   treasury, which is where that $GLOAM ends up anyway, so it costs Gloam nothing.
4. **If the name isn't registered within, say, 15 minutes** (taken meanwhile, relay down), Gloam refunds the payment
   to the user's private balance. The API says which: registered (with the transaction) or refunded.

**What it gives Gloam:** names sold on every chain Gloam runs, not only to people holding $GLOAM; every sale still
lands in its treasury; partners sell names and earn their frontend fee, which is the "free backend, frontend fee" Duke
described. **What it gives Cloak:** names for Elysium users in two clicks, from the private balance, with Cloak's fee.

**The trust it asks for:** the user pays before the name exists, so they trust Gloam's relay to register or refund,
the way they already trust its relay to send their payments. The API's answer and the Robinhood Chain transaction make
every step checkable.

**Message for Duke:**

> Hey Duke, a thought on names before the post-quantum ones go live. Elysium users won't hold $GLOAM or have a wallet
> on Robinhood Chain, so sending them there to buy a name loses most of them. What if names could be bought from any
> chain, in that chain's money, privately? A quote from your API (the name's price in USDC, HYPE or $CLOAK on Elysium,
> plus the partner's frontend fee), the user pays it privately from their balance to your treasury on their own
> chain with the quote id in the memo, and your relay registers the post-quantum name on Robinhood Chain for them,
> paying the $GLOAM from your treasury (where it ends up anyway). Refund to their private balance if it doesn't land
> in 15 minutes. Names would sell on every chain you run, partners earn their fee, and nobody leaves their chain. We'd
> build the Cloak side the day it's there. Happy to go through it.
>
> Also, when will post-quantum addresses be switched on in the app (`NEXT_PUBLIC_PQ_ADDRESSES`)? Cloak shows
> only gloamr2 addresses, and gloam.trade still hands out gloamr1, so names and addresses going post-quantum together
> would line up nicely on our side.

## Does a name still make sense if it costs $GLOAM? (Bob, Dec 19)

Today, yes for people who want one, no as the default:

- **What it costs:** 50, 15 or 5 $GLOAM a year for 3, 4 or 5+ characters, paid in $GLOAM on Robinhood Chain to Gloam's
  treasury. A Cloak user on Elysium holds neither $GLOAM nor anything on Robinhood Chain, so buying one today means
  leaving Cloak, getting $GLOAM, and buying on Gloam's site.
- **What it buys:** a name people can read and say out loud (`@bob`), the same on every chain Gloam runs, which its
  holder can point at a new address later.
- **What's free instead:** the short address (SHORT-ADDRESSES.md), 36 characters, for every account, at a cent or two
  of Base gas paid by Cloak. Shareable, but not memorable.

So the plan is: short addresses for everyone (free), names as an extra for people who buy one. **Paying** a name is
built and free (Dec 19). **Buying** one from Elysium stays parked until Gloam offers buying in the user's own money
(the idea above for Duke). Until then Cloak doesn't send users to buy $GLOAM. `@cloak` was unregistered on Dec 19 (5
letters: 5 $GLOAM a year), worth taking for Cloak itself.

## Open questions (Dec 11, the first is answered by the Dec 23 build above)

1. Duke's answer to the idea above.
2. When `GloamNamesPQ` goes live on mainnet, and when gloam.trade switches post-quantum addresses on
   (`NEXT_PUBLIC_PQ_ADDRESSES`, off on Dec 11: Gloam's Receive page still shows `gloamr1.`).
3. Cloak's frontend fee on a name, once buying is possible on Elysium.
4. Who writes a Cloak account's short address on Base (one transaction, anyone may send it): Gloam's relay, Cloak's
   keeper on Base, or the user's wallet. Until then only accounts whose short address someone already wrote get one.
