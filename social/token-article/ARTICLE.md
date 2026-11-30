# Vindex Tacitae Libertatis

> "Tabellam, vindicem tacitae libertatis."
>
> The ballot, guardian of silent freedom.
>
> Cicero, De Lege Agraria II.4, 63 BC

Cicero wasn't talking about a feeling. He was talking about a small wax tablet.

In 139 BC, Rome passed a law that let citizens cast their vote on a tablet instead of calling it out loud. For the first time, a Roman could vote against a powerful man without that man ever finding out. Cicero saw what that tablet really protected. It wasn't the vote. It was the freedom to cast it without fear. A freedom that only works when it stays silent.

Then the idea was lost. For centuries after the Roman Republic fell, voting went back to being something you did in public.

In 1856, the colony of Victoria in Australia brought it back. It printed the ballot papers itself, put each voter alone behind a screen, and let them mark their choice where nobody could see.

Before that, voting in much of the world was a public act. You said your choice out loud or raised your hand, in front of the man who paid your wages and the man who wanted your vote. Bribes were easy to check. Threats were easy to carry out. Britain followed Victoria in 1872, and America over the decades after. We still call it the Australian ballot.

Onchain governance is still living in the years before 1856.

## The problem

Every token vote today is a raised hand. Your vote is tied to your wallet, your wallet is tied to your balance, and your balance is tied to everything you have ever done onchain. That breaks governance in three ways good intentions can't fix.

**Votes can be bought.** When a vote is public, a briber can pay after the fact and check that you delivered. They don't need to trust you. They can just look.

**Votes get copied.** Small holders watch the big wallets and follow them, and a handful of addresses end up deciding for everyone.

**Votes get punished.** Vote against a popular team, a big holder or someone you work with, and they know. So a lot of people simply don't vote.

The same is true of everything else onchain. On Elysium, every buy, every bid and every balance sits on an explorer for anyone to read. Snipers watch launches. Copy traders watch wallets. And most tokens built to fix any of this have no real use beyond being traded.

> "Privacy is necessary for an open society in the electronic age. Privacy is not secrecy. A private matter is something one doesn't want the whole world to know, but a secret matter is something one doesn't want anybody to know. Privacy is the power to selectively reveal oneself to the world."
>
> Eric Hughes, A Cypherpunk's Manifesto, 1993

## Who we are

Cloak is a privacy protocol on Elysium.

We've spent the past months building ways to hold, send, swap, bridge and bid on Elysium without ever showing your wallet. Sealed-bid launches nobody can snipe. Private balances inside Gloam's shielded vault. Private payment links. Private buys and holdings of Montra tokens.

None of it is a promise. It's already on Elysium mainnet, source-verified, and anyone can read it.

* [Cloak launch factory](https://elysium.kinetiq.xyz/explorer/address/0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12) `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12`
* [Sealed-bid NFT drop factory](https://elysium.kinetiq.xyz/explorer/address/0x6b10a7c9873a99d69a68456bfc34b204b85c0ca3) `0x6b10a7c9873a99d69a68456bfc34b204b85c0ca3`
* [Private launch vault](https://elysium.kinetiq.xyz/explorer/address/0x849097aa6081aa9977ceaf30b6d1cd8467b01726) `0x849097aa6081aa9977ceaf30b6d1cd8467b01726`
* [Ecosystem vault](https://elysium.kinetiq.xyz/explorer/address/0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d) `0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d`
* [Private swap router](https://elysium.kinetiq.xyz/explorer/address/0x13de29b8801fcaba9d476c68869a4286cf3203b3) `0x13de29b8801fcaba9d476c68869a4286cf3203b3`

$CLOAK is the token that ties all of it together.

## Utility one. Private governance

Its first job is the one we think matters most and that nobody has done properly yet. Letting a community decide things without anyone watching who decided.

We'll follow one holder, Jane Doe. She holds 200,000 $CLOAK in her private balance, and there's a proposal on the table.

**Jane locks.** The Cloak app takes 200,000 $CLOAK from her private balance in Gloam's vault and moves it into a one-time escrow, created for this vote alone. The escrow carries her choice, how long she wants to lock, and a return key only she holds. Cloak's relay sends the transaction and pays the gas, so no wallet of hers ever touches the chain.

**Jane votes.** The escrow locks her $CLOAK in Cloak's governor and records a Yes. She chose to lock for 8 weeks, which gives her vote 4x conviction. Her 200,000 tokens count as 800,000 votes.

**Jane gets her tokens back.** When the lock ends, anyone can trigger the release, and her $CLOAK returns to Gloam's vault as a fresh private balance only she can spend. If she ends up on the losing side, she doesn't wait at all. Her tokens unlock the moment voting ends.

Here is what the world sees. Some escrow locked 200,000 $CLOAK for 8 weeks and voted Yes.

Here is what nobody sees. That it was Jane, or whether the escrow that voted No five minutes later was Jane too.

On Cloak, every vote comes from a private balance. There is no public way to vote, so there is no way to tell one voter from another.

### Why conviction

The model comes from Polkadot, where conviction voting has decided real treasury spending for years. The idea behind it is simple. Holding tokens shouldn't be enough to steer a protocol. Being willing to stay should be what counts.

Vote without locking and your tokens count for a tenth. Lock for a week and they count once. Every doubling of the lock adds one more, all the way to 6x for 32 weeks.

So someone who buys the day before a vote, swings it and sells the day after gets almost no say. Someone who commits for months gets the most.

### The rules

Anyone can make a proposal by posting a deposit of 10,000 $CLOAK. It moves to a vote once someone places a decision deposit of 500,000 $CLOAK, which comes back whatever the result. Without one, the proposal expires after 3 days.

Voting runs for 7 days, and the result has to hold through the final 24 hours, so nobody can push it through with a last-minute buy. To pass, a proposal needs more than half of the conviction-weighted vote and at least 1% of circulating $CLOAK taking part. Anything that loosens a rule then waits another 3 days in public before it takes effect.

Up to 3 proposals are voted on at a time, and the rest wait in line. Spam can be cancelled or killed by Cloak, always with a public reason.

In this first version, Cloak's wallet carries out what passes, and every result links to the transaction that did it. Governance that executes on its own comes after an outside audit.

These are starting values. Once $CLOAK has a market, holders can vote to change them.

### How it feeds $CLOAK

Every vote moves $CLOAK through Gloam's shielded vault, and that grows the private pool every holder hides in. The bigger the pool, the harder it is to pick anyone out of it.

Gloam charges 0.5% when $CLOAK leaves the vault to vote. That's the cost of a private vote, and half of it comes back to Cloak and flows into the buyback.

Proposals that are rejected, expire or get killed lose their deposit, and that $CLOAK is burned for good.

And every token locked to vote is a token that isn't for sale until the lock ends.

### Where it stands

The governor is written and tested, with 28 unit and fuzz tests and 4 invariants run over 25,600 random calls each.

You'll be able to try private governance on Cloak's testnet first. It comes to mainnet once Gloam lists $CLOAK.

## Utility two. Premium sealed bids

Cloak runs sealed-bid auctions for token launches and NFT drops. Everyone bids in private and nobody can see the book. When bidding closes, every winner pays the same clearing price. No sniping, no gas wars, no bots taking the first block.

$CLOAK holders bid with an edge.

Hold at least 1,000,000 $CLOAK and your bids in Cloak's auctions get a 15% boost. A boosted bid ranks as if it were 15% higher, and pays the clearing price divided by 1.15.

Say a launch clears at 1 HYPE. Everyone else pays 1 HYPE. A holder pays about 0.87 HYPE, roughly 13% less. And a holder's bid of 0.9 HYPE ranks as 1.035, so it wins the spot over a public bid of 1 HYPE.

It works for both token launches and NFT drops on Cloak. Creators get a committed crowd that's ready to buy. Holders get better prices on what launches through Cloak.

The 15% boost and the 1,000,000 threshold can change as Cloak grows, but every change waits in public for 3 days first, and holders will be able to vote on it. The boost is capped at 30%.

Premium sealed bids arrive on testnet first, then on mainnet once Gloam lists $CLOAK.

## Private from the first trade

Most tokens become private months after launch, if they ever do. $CLOAK is private from its first trade.

Through Cloak's Montra page at elysium.oncloak.xyz, you can buy, hold and sell $CLOAK from your private balance. Each holding sits at a fresh one-time address, funded from Gloam's vault and sent by Cloak's relay, so your wallet never appears. The size of a trade shows on the pool. Who made it doesn't.

Private swaps of $CLOAK inside the Cloak app itself are next. The router that trades it is built and tested on a fork of mainnet, including USDC to HYPE to $CLOAK in one private swap.

### The road to Gloam's main vault

The next big step is listing $CLOAK in Gloam's main vault, where it becomes a fully shielded asset you can swap, send and pay with privately, just like HYPE and USDC.

Every new asset in Gloam's vault goes through a public 3-day timelock before it's live, and the listing is Gloam's decision to make. We'll put $CLOAK forward as soon as it has a market.

That listing is what unlocks private governance, premium sealed bids and everything else that runs on shielded $CLOAK on mainnet. Until then, you can use all of it on testnet.

## Tokenomics

1,000,000,000 $CLOAK. Fixed. Nothing can ever mint more.

$CLOAK launches on Montra, paired with HYPE. The whole supply goes into one Uniswap v4 position whose liquidity can never be removed.

No team allocation. No presale. No private round.

No airdrop farm either. Rewards for the people who actually build, test and spread Cloak come from the buyback instead, and they're paid in $CLOAK bought on the open market.

Bots rushing the opening pay up to 99% in the first minutes, falling to normal over the anti-snipe window. Real buyers wait a few minutes. Snipers pay for trying.

[Image: tokenomics graphic]

## Keeping $CLOAK healthy

Everything Cloak earns is split the same way.

* 1.5% of every successful launch raise, and nothing if a launch fails
* 20% of the trading fees in every Cloak launch pool, with the other 80% going to the creator
* 0.25% of every private sale out of Cloak's vaults
* Half of Gloam's 0.5% fee on value leaving Gloam's vault through Cloak, from private buys, bids and withdrawals
* Cloak's fee on NFT drop sales

Deposits, private sends and the relay stay free. Cloak pays the gas.

Of every $100 Cloak earns, $40 runs Cloak. The other $60 buys $CLOAK in the market. Three quarters of that, $45, is burned for good.

The remaining $15 of $CLOAK goes to the ecosystem reserve. It pays for the things that grow Cloak. Bug bounties. Media and content contests. Rewards for community members who show up. Grants and integrations that put Cloak's privacy into more of Elysium.

[Image: burn engine graphic]

Burns will go through a contract with no owner. Nothing will be able to leave it except by being burned, and anyone will be able to press burn on the token page and watch it happen. Every burn will show who pressed it and how much went. You can try it on testnet first.

Until the buyback contract is live, we buy and burn by hand and publish every round. Once it's live, it buys in small pieces near the average price at a random time each day, so nobody can trade ahead of it.

More launches, more private trades and more drops mean more $CLOAK bought and burned.

### How the team gets paid

The team is paid from Cloak's revenue, never from $CLOAK.

If Cloak earns, the team earns. If it doesn't, we don't. Our pay reflects the work we put in and how far it moves Cloak forward, not money from the people who bought the token.

## What's next

**Holder lists for NFT drops.** Guaranteed spots and whitelist access for $CLOAK holders in drops on Cloak, once the rules are proven.

**Pay your launch fee in $CLOAK.** Creators launching on Cloak will be able to pay their fee in $CLOAK, bought on the market and burned.

**Private holder lists for NFT drops.** Holders prove privately that they qualify, the same way premium bids will.

## Try it first on testnet

Everything in this article that isn't on mainnet yet runs on Cloak's testnet first. Private governance, premium sealed bids, the burn button and the token page.

Want to see where Cloak is heading? Try it at testnet.oncloak.xyz. Test tokens are free, and every contract is public.

[Testnet contract addresses]

Mainnet follows once Gloam lists $CLOAK.

## The timeline

**Testnet goes live.** [DATE]. Private governance, premium sealed bids, the burn button and the token page, all open to try at testnet.oncloak.xyz.

**$CLOAK launches on Montra.** [DATE] at [TIME UTC]. The contract address goes out in our Telegram first at launch time, then here on X. Any address you see before then is fake.

**$CLOAK goes through Gloam's listing.** A public 3-day timelock once Gloam takes it on. Date to follow.

**Mainnet features go live.** Private governance, premium sealed bids and burns on mainnet, as soon as the listing clears. Date to follow.

---

Rome had the tablet. Victoria had the screen.

Onchain governance has had neither.

Until now.

Vindex tacitae libertatis.

Not financial advice.

## References

On the secret ballot

* Cicero, De Lege Agraria II.4, 63 BC
* Lex Gabinia tabellaria, 139 BC, the first of Rome's ballot laws
* Electoral Act 1856, Colony of Victoria, the first secret ballot ("the Australian ballot")
* Ballot Act 1872, Parliament of the United Kingdom

On governance and privacy

* [Polkadot Wiki, Polkadot OpenGov and conviction voting](https://wiki.polkadot.network/learn/learn-polkadot-opengov/)
* [Vitalik Buterin, Moving beyond coin voting governance, August 2021](https://vitalik.eth.limo/general/2021/08/16/voting3.html)
* [Vitalik Buterin, On Collusion, April 2019](https://vitalik.eth.limo/general/2019/04/03/collusion.html)
* [Eric Hughes, A Cypherpunk's Manifesto, March 1993](https://www.activism.net/cypherpunk/manifesto.html)

On Cloak and Elysium

* [What is Elysium](https://elysium.kinetiq.xyz/docs/what-is-elysium)
* [Elysium explorer](https://elysium.kinetiq.xyz/explorer)
* [Montra docs](https://montramarkets.xyz/docs)
* [Gloam](https://gloam.trade/token)
* [Cloak](https://oncloak.xyz)

cc @montra [Gloam handle] [Kinetiq / Elysium handle]
