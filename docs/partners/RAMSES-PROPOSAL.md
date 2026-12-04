# Cloak × Ramses: liquidity meets privacy

A partnership proposal from Cloak to Ramses Exchange. Draft, December 2026.

---

## In one paragraph

Ramses has deep pools. Cloak has private balances, where nobody can see who holds or trades what. Together, anyone on
Elysium can trade at Ramses's prices without exposing their wallet, Ramses tokens can be held and sent privately, and
every Cloak launch can create locked liquidity on Ramses. **Ramses becomes where private trading on Elysium gets its
liquidity, and Cloak becomes how Ramses users get privacy**, without Ramses building any privacy technology itself.

---

## 1. Who we are

**Cloak** is a privacy app on Elysium, live on mainnet since November 2026 and built on Gloam's shielded vault
("Powered by Gloam").

- **Sealed-bid launches.** Bids stay hidden until bidding closes. Every winner pays one fair clearing price, so there's
  no sniping and no bot-made chart. The launch's liquidity is locked forever.
- **Private balances.** Users hold, send and receive tokens from a private balance. Proofs are made on the user's
  device and a relay sends the transaction, so the user's wallet never appears.
- **Private trading.** Swaps between private balances, through Cloak's router, with trade sizes hidden in batches.
- **NFT drops, payment links, receive addresses and bridging in from 20 chains.**

**Ramses**, as we understand it, is a leading concentrated-liquidity DEX across HyperEVM, Elysium and other chains, with
an x(3,3) model (RAM, xRAM) and audited by Cantina.

---

## 2. The opportunity

- **Elysium is young and moving fast.** Liquidity is still being won, and Ramses is competing for the top spot.
- **Every trade on a public DEX is fully visible.** Wallets, sizes, positions and strategies are tracked by bots and
  copy-traders. Large traders and funds stay away or split their activity across wallets.
- **No DEX on Elysium offers privacy.** The first one that does gives traders and liquidity providers a reason to
  choose it.
- **Cloak needs depth; Ramses has it.** Private trading is only as good as the prices behind it.

---

## 3. What we propose

### Pillar 1: Private trading through Ramses pools

Cloak's router will route private swaps through Ramses pools whenever they give the best price.

> **Example.** A known whale wants to buy 20,000 USDC of a token that trades deeply on Ramses. Buying from their own
> wallet, every bot sees it and front-runs or copies it. Through Cloak, the trade still executes on Ramses at Ramses's
> price, but the chain shows only a one-time address.

- **For Ramses:** every private trade on Cloak that Ramses can price best becomes Ramses volume and LP fees. Flow no
  other Elysium DEX receives.
- **For Cloak:** Ramses's depth behind every private trade, for many more tokens.
- **Status:** our new router (V5) is live on testnet. Ramses pool support is being built into it now, with fork tests
  against Ramses's real Elysium pools, and goes into our external audit before mainnet.

### Pillar 2: Privacy for Ramses tokens

Cloak lists vetted tokens that trade on Ramses in its private vaults (or asks Gloam to list them in Gloam's).

> **Example.** A holder of a Ramses-traded token moves it into their Cloak private balance. They can now hold it, send it
> to a friend or pay someone with a link, and nobody can see their holdings.

- **For Ramses:** its tokens get a "private mode" for holding and sending, not just trading.
- **For Cloak:** more assets and more value in the vaults, which strengthens everyone's privacy.
- **Status:** ready. Our new ecosystem vault lists tokens through vetting and a 3-day public timelock, with no new
  contracts needed.

### Pillar 3: Fair launches that build liquidity on Ramses

Creators launching on Cloak can choose to open their market on Ramses. The sealed-bid auction sets the fair price, and
a Ramses pool opens at exactly that price. The position is locked forever in a fee locker. Its fees are split between
the creator, Cloak and the position itself, so it grows deeper over time.

> **Example.** A project raises 200 HYPE in a Cloak sealed-bid launch and chooses Ramses. A Ramses pool opens at the fair
> price with liquidity nobody can ever pull, and part of every week's fees is added back to it.

- **For Ramses:** permanent liquidity it didn't have to pay to attract, a steady pipeline of new pairs, and tokens that
  launched without snipers or dumps.
- **For Cloak:** a second launch venue, with Ramses's audience behind it.
- **Status:** designed and on our roadmap. It needs our external audit first.

### Pillar 4 (vision): Private liquidity and private governance

- **Private LP positions.** Funds and whales provide liquidity on Ramses from a private balance. The position works
  normally, and its fees return privately, but nobody can tell whose it is. That's new TVL from people who stay away
  today because everything is public.
- **Private xRAM voting.** xRAM holders vote without exposing how their wallet voted, using the same design as Cloak's
  own private governance. No pressure and no tracking of voters.

These need joint design work, and Ramses's input on xRAM, so we propose exploring them together rather than promising
dates.

---

## 4. What each side brings

| Cloak brings | Ramses brings |
|---|---|
| Privacy tech, live on Elysium mainnet: private balances, private sends, private trading | Deep concentrated liquidity and LPs on Elysium |
| Private trading flow routed into Ramses pools | Price depth for every private trade |
| Fair, snipe-free launches whose liquidity is locked forever | A trusted venue for those launches to grow |
| An SDK and MCP server Ramses can plug into its own app | Its users, its brand and a Cantina-audited codebase |
| A privacy-focused community and launch pipeline | A cross-chain audience across HyperEVM, Elysium and beyond |

---

## 5. Why this is good for Ramses

1. **A feature no competitor has.** "Trade privately on Ramses" sets Ramses apart from every other DEX on Elysium.
2. **New volume without new incentives.** Private trading flow and Cloak launches arrive without Ramses spending
   emissions on them.
3. **Sticky liquidity.** Liquidity from Cloak launches is locked forever and grows from its own fees.
4. **New kinds of users.** Funds and whales who avoid public positions get a reason to come.
5. **No privacy engineering on Ramses's side.** Cloak and Gloam carry the cryptography; Ramses keeps doing what it does
   best.
6. **Better launches.** Tokens that launch at one fair price with no snipers make healthier markets for Ramses LPs.

## 6. Why this is good for Cloak

1. Deep liquidity behind private trading, for many more tokens.
2. A strong second venue for launches.
3. Distribution through Ramses's app and community.
4. A respected, audited partner alongside our own security work.

---

## 7. Security

- **Cloak:** independent researchers have reviewed our contracts, and every finding and its fix is published in our
  `SECURITY.md` and on our `/security` page. **A full external audit is next on our roadmap**, and every
  Ramses-specific contract (router support, launch path) will be in its scope before it reaches mainnet. Until then,
  Cloak runs with deposit caps.
- **Ramses:** audited by Cantina.
- **Shared principle:** nothing touching user funds goes live on mainnet before it's audited. Both teams can stand
  behind that in public.

---

## 8. Honest limits

We'd rather say these up front:
- Privacy starts once funds reach the private balance. A bridge transfer is public on its source chain.
- Privacy grows with the number of users. New tokens start with small vault caps and a smaller crowd to hide among.
- A private LP position hides its owner, not the position: its size and range stay visible on chain.
- Cloak's router always picks the best price for the user. Ramses wins the flow it prices best, which is what keeps the
  partnership credible.

---

## 9. Proposed phases

| Phase | What | Needs |
|---|---|---|
| **Now** | Co-marketing and education (joint threads, a Space on fair launches and private trading); listing vetted Ramses tokens in Cloak's private vaults; Ramses's contract details for the integration | Both teams |
| **Next** | Private trading through Ramses pools: router support, fork tests on Elysium mainnet, testnet, then our audit | Cloak builds; Ramses technical review |
| **After the audit** | Launches into Ramses pools with locked, self-compounding liquidity; "Trade privately" in Ramses's app | Both teams |
| **Vision** | Private LP positions and private xRAM voting | Joint design |

---

## 10. What we'd like from Ramses

1. A technical contact and Ramses's Elysium contract details (factory, pools, position manager, quoter, fee tiers).
2. A review of our integration and fork tests.
3. Co-marketing: joint announcements, education and a Space.
4. Featuring Cloak launches and $CLOAK on Ramses.
5. Openness to a "Trade privately" option in Ramses's app.
6. If possible, sharing the cost of auditing the Ramses-specific contracts.
7. Input on xRAM's rules for the private-voting vision.

---

## 11. Next steps

1. A call to walk through this proposal and Ramses's priorities.
2. Ramses shares its Elysium contract details; Cloak shares the router design and its tests.
3. A first joint Space and announcement.
4. Agree on the order of the pillars and a shared timeline, with audit gates.

**Contact:** Bob, Cloak. [oncloak.xyz](https://oncloak.xyz) · [@cloakonelysium](https://x.com/cloakonelysium) ·
[t.me/cloakdesk](https://t.me/cloakdesk)
