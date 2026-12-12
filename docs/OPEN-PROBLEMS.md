# Open problems

Every problem we found, wrote down and chose not to solve yet, in one place (Dec 12, 2026). Each has what happens in
plain words, how bad it is, who decides, and where the details live. Nothing here can take anyone's money. When one is
fixed, tick it here and in the document it points to.

The rule we follow (Bob, Dec 12): where a fix would get in the way of something that works, we state the risk instead
of enforcing against it, and fix it when someone actually meets it.

## 1. Security, accepted for now

- [ ] **The relay can be made to burn its hourly gas budget** (outside review, third pass, Dec 12). Someone runs one of
  Cloak's auctions of existing NFTs with an NFT contract of their own that wastes gas when it's moved, bids on it
  themselves, then asks the relay to send heavy claim calls (about 26M gas each, 40 a day per bid). The relay's 1 HYPE
  an hour budget is the only limit, so up to about 24 HYPE a day, and real users see "try again later or send it
  yourself" while it lasts. No user money is at risk.
  - **Why it's open:** an edge case nobody has met (Bob, Dec 12). Documented until a real attack.
  - **The fix, ready to apply:** a gas limit of 3M on the relay's owner calls and refund exits only (`ownerCall`,
    `exitAfterTimeout`, `exit` on the bids contract). No call that checks a proof gets a limit (`place`, `finish`).
    The biggest real claim measured is about 1.3M (20 NFTs). A call over the limit is answered "send it yourself", so
    nothing gets stuck. Not "only Cloak-made collections": that would break auctions of existing NFTs, and the
    auction's own claim still calls the NFT contract.
  - **How we'd notice:** the keeper's `/gloam/relay/stats` showing the hourly budget used up, and Render's logs full of
    `bids` owner calls from one sale.
  - Where: `services/keeper/gloam.mjs` (the note above `PER_ACCOUNT_DAY`), `docs/KEEPER-AUDIT-DEC12.md`.
- [ ] **One big bidder can fill a launch's cap at the minimum price** (W-01). Only while the beta caps exist. Fix when
  the caps lift. `SECURITY.md`, Known issues.
- [ ] **A sealed bid that never opens** (W-03). Mitigated: an unopened bid loses at least 20%, burned. Full fix checks
  at reveal that each bid opens. `SECURITY.md`.
- [ ] **The NFT drops' tie draw** (E-1). Mostly fixed. Only the single block producer could steer it in theory. Full
  fix: seed from drand. `SECURITY.md`.
- [ ] **A harmless block check that never fires** (E-2). `SECURITY.md`.
- [ ] **The sign-in message doesn't name the site** (S-6). A fake site could ask for the same signature. A message
  naming oncloak.xyz would make wallets warn, but it changes every account's keys, so everyone would have to move their
  balance. Plan it before the user base grows. `docs/SECURITY-REVIEW-DEC11.md`.
- [ ] **The guardian's `kill` burns real people's deposits.** A stolen guardian key could burn up to 500,000 $CLOAK of
  someone's decision deposit. Options: keep it (the guardian should be a Safe), burn only the submission deposit, or
  drop `kill` and keep `cancel`. **Bob.** `docs/token/ACCESS-REVIEW.md`, question 1.
- [ ] **The buyback's hidden hour shows on chain about 30 minutes early** (S-2). Its price samples start before the
  hour. The contract's limits keep the cost small. **Bob.** `docs/token/SECURITY-REVIEW.md`.
- [ ] **Anyone can call the buyback two days after its last buy.** With a weekly round, that opens every Monday and
  undoes the hidden hour. The per-buy, per-day and price limits still bound it, so it's a nuisance, not a loss. Fix in
  the next buyback deploy: open after about 8 days. `docs/token/MAINNET-TOKEN.md`, buyback note 4.
- [ ] **Cloak's own contracts aren't audited yet.** Mainnet runs with deposit caps until they are. A quote is being
  sourced. **Bob.** `docs/ROADMAP.md`, `docs/AUDIT-SCOPE.md`.

## 2. Money that can wait somewhere unexpected

- [ ] **Old receive addresses after the mainnet switch** (found Dec 12). A receive address depends on the receive
  contract. After the switch the site collects only addresses made with the new `CloakReceive`, so a payment someone
  sends to an old mainnet receive address waits there and isn't moved in by itself. It's safe, and the SDK can still
  collect it with the old receive contract. Today the old contract was used 16 times and nothing is waiting at any of
  its 8 addresses. Options: have the site also check old addresses for a while, or tell users to share their new
  address. **Bob.** `docs/MAINNET-CONTRACTS.md`.
- [ ] **Refunds after a device loses its records aren't looked for yet** (S-2 follow-up). The refund sits safely at a
  fallback address the SDK can collect (`collectFallbacks`). The app doesn't call it yet. Planned for the first week
  after launch. `docs/SECURITY-REVIEW-DEC11.md`.
- [ ] **Deposits after a browser is cleared.** Choose option A, B or C. **Bob.** `docs/specs/BROWSER-RECOVERY.md`.

## 3. The app, documented and not fixed (Bob, Dec 12)

- [ ] **A space or apostrophe inside a typed amount is dropped, not refused.** "0 5" reads as 5. The confirm button
  names the amount it read. `docs/SECURITY-REVIEW-DEC11.md`.
- [ ] **A payment link amount with an encoded space** reads as a bigger number. Cloak's own links never have one.
  Same place.
- [ ] **Losing signal while opening a page gives a blank page.** The site reloads itself to pick up a new version, and
  with no signal the reload fails too. Normal browser behaviour, left as it is (Bob, Dec 12). Crash check, item 1.
- [ ] **The "Connect a wallet" window can wait forever** if the wallet never answers. The user reloads (Bob, Dec 12).
  Crash check, item 2.
- [x] **Switching wallet account while Cloak unlocks** showed the old account under the new wallet. Fixed Dec 12: an
  unlock that started under another wallet is dropped (`state.tsx`).
- [ ] **Slow 3G: about 14 seconds before the content.** The logo shows in about 1 second. Splitting the code so the
  front page loads less is a big rework, skipped. Crash check.
- [ ] **W-10 and W-17.** A reload during "Proving…" once didn't unlock within 90 s (never reproduced). The first unlock
  shows no sync progress. Recheck now the post-quantum prover is in. `docs/ROADMAP.md`.

## 4. Running Cloak

- [ ] **Crashes are now reported** (Dec 12) as one line each in the site's Vercel logs (search `cloak-crash`): the
  error, the page path, the browser and the chain, with addresses, long hex and receive addresses cut. Read them after
  launch to find what still breaks.
- [ ] **Vercel's free plan allows 100 deploys a day,** and every push to a branch counts in both Vercel projects even
  when the build is skipped. Hit on Dec 12. Push less often, switch Vercel off for work branches
  (`git.deploymentEnabled` in `apps/web/vercel.json`), or move to Pro. **Bob.**
- [ ] **Alchemy's free plan reads logs only 10 blocks at a time,** so log reads rely on the main RPC. `docs/ROADMAP.md`.
- [ ] **The keeper keeps no state on disk.** Not needed now (Bob, Dec 9). `docs/ROADMAP.md`.
- [ ] **Bob's list:** Alchemy's site key limited to the two domains, the keepers on their own key; the incident plan and
  both seed phrases restored from the written copies; a 2-of-3 Safe for the owner wallet; publishing the SDK and MCP
  server 1.0.0; crediting the reviewers on X. `docs/ROADMAP.md`.

## 5. Product, parked on purpose

- [ ] **Trades in several parts.** One trade spends one note, so a much-used balance trades in many parts. The fix is a
  router that spends several notes in one swap. **Bob.** `docs/specs/TRADE-SPLITS-AND-FEES.md`.
- [ ] **A $CLOAK pool on Ramses.** No liquidity to seed it yet. **Bob.** `docs/ROADMAP.md`.
- [ ] **Staged sends from a user's own wallet in the SDK,** and moving gate-backed notes before spending them.
  `docs/HANDOVER-TESTNET-SWITCH.md`.
- [ ] **The pitch page rework** for the post-quantum build. The last task. `docs/POSTQUANTUM-MIGRATION.md`.
- [ ] **Ramses branch: rerun the mainnet-fork tests** against today's chain.
- [ ] **Names:** Duke's answer, when `GloamNamesPQ` reaches mainnet, Cloak's fee on a name. `docs/specs/NAMES.md`.
- [ ] **Retire the old receive contract** once old receive addresses go quiet. `docs/POSTQUANTUM-MIGRATION.md`.
