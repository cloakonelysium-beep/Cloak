# Parked: live testnet runs that need HYPE

Bookmarked Dec 11 while Bob tops up. Everything here is ready to run. Only the main testnet wallet
(0xA650…68d6) is short.

## What it really costs

Testnet gas is 0.1 gwei, so gas is cheap. Most of the HYPE goes into the runs themselves, and it can be tiny.

- A private post-quantum trade: about 13.6M gas, so about 0.0014 to 0.003 HYPE of gas for the relay.
- Through the live relay on Render, the keeper's own gas pays for it. Its wallet had 0.687 HYPE at the switch.
- The launch floor in CloakConfig is 0 (`launchFloors()` reads 0 and 0), so a live launch can raise 0.01 HYPE.

## Found and swept

- Leftover gas on the throwaway test keys was moved back to the main wallet: 0.0204 HYPE. The main wallet went from 0.063 to 0.083.
- The governor part C keys still hold about 0.027 HYPE. They are left until c6 is released (Dec 12, 13:25 UTC).
- Cloak's 0.5% fee owed by the legacy test vault is 0.0005 HYPE. That's too small to be worth a transaction.

## The runs, cheapest first

| Run | HYPE it uses | Notes |
|---|---|---|
| Payment link, live: a 2-share link of 0.005 each, claimed both ways | about 0.011 | the link's value plus the vault's 0.5% |
| Governor on the baseline, live: lock tCLOAK, vote, release | gas only | tCLOAK comes from the main wallet's supply |
| Private trades, live: buy and sell tCLOAK for 0.005 | about 0.006 | live-baseline.mjs already passed 7 of 7 at this size |
| Drop, live: a tiny mint price, one private bid | about 0.01 | |
| Premium launch, live: raise 0.02, one holder bid | about 0.03 | the raise goes into the launch's pool |
| Post-quantum stress run (task 44) | 0.1 to 0.3 | many people at once, best after a top-up |

Everything but the stress run fits in about 0.06 HYPE, which the main wallet has now.

## Done Dec 11 afternoon, on about 0.06 HYPE

All of these ran on live testnet through the live keeper on Render. Its relay sent every private spend and its loop
opened, settled and admitted. First the keeper's relay endpoint was fixed: it cut requests at 64 KB, so every
post-quantum spend failed with a 502 (f4a8077).

| Run | Result |
|---|---|
| Payment link (LIVE=1 baseline-links.mjs) | 8 of 8 |
| Private tCLOAK buy and sell (LIVE_RELAY=1 live-baseline.mjs) | 7 of 7 |
| Governor (live-govern.mjs) | passed: proposal, deposit and vote sent by the keeper; HYPE shared by holding; rejected, seed burned keeping its HYPE; vote released with its tCLOAK and HYPE as private notes |
| Premium launch with a private holder bid (live-launch.mjs) | passed: keeper opened, settled, admitted; bid finished into the launch vault; part sold |
| Premium drop with a private holder bid (live-drop.mjs) | passed: keeper opened and settled; NFT delivered, refund back as a note |

Lost: 0.015 HYPE on the first link run, whose throwaway key was kept in memory only. Every live script now writes its
keys and records to disk before funding anything. One holder bid from the first launch run lost its record the same
way; it exits to its fallback 30 days after its reveal.

The post-quantum stress run passed too, after Bob topped up (5 accounts at once through the live relay, every balance exact). Nothing is parked now.
