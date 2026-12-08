# Research 04: "one step from a public buy to a private buy" (shield-and-buy)

Status: **research only.** Written Dec 5, 2026. Idea C from note 01, explained.

## What it means
privacycash.fun has a "public entry": someone with SOL in an ordinary wallet presses Buy once, and the tokens land straight in their **private** balance.

Cloak today (Trade page, `pages/Trade.tsx:269`): if your private balance is short, the button reads **"Shield HYPE first"** and sends you to the Portfolio. There you shield (deposit) HYPE, wait for it, come back to Trade and buy. That's two flows and two waits.

**Shield-and-buy** would be one button on Trade: "Buy privately with HYPE from my wallet". The app shields the HYPE, then buys with it from the private balance. To the user it's one action.

## Why it's not a clear win: privacy
Shielding is public ("this wallet put 0.5 HYPE in the vault"). A private buy of 0.5 HYPE of token X right after is easy to link: same amount, seconds apart. Cloak's own docs warn against exactly this ("don't shield 1 HYPE and immediately buy with exactly 1 HYPE"). privacycash.fun admits it too: "Amount and timing can link a deposit to the trade that follows it". A naive one-click flow makes the weak pattern the default.

## How to make it worth having
- **Through a batch round, not an instant swap.** Shield in standard sizes, then put the buy in the next batch round. There it's crossed with other people's orders, and only the round's net touches the pool. Batch rounds exist already (`CloakGloamBatcherV4`).
- **Round up and keep the change.** Shield a standard amount larger than the buy (say 1 HYPE for a 0.37 HYPE buy). The rest stays private for later, so the amounts don't match.
- **Add a delay** (the app holds the buy for a random few minutes), or tie it to pieces, as withdrawals in pieces do.
- **Say it on the button:** "Your deposit is public; the buy isn't linked to it if you wait or use batch mode."

## Recommendation
Worth building as a **guided** flow ("Buy privately from your wallet" → shield in standard sizes → batch round), not as an instant one-click swap. It's mostly app work (the SDK already shields and batches), and it removes the biggest drop-off for new users: they arrive with HYPE in a wallet and leave at "Shield first". It also pairs with sign-in with Google (ROADMAP), whose embedded wallet starts empty.
