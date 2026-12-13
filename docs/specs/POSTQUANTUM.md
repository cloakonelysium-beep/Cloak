# Post-quantum addresses: Gloam SDK 0.12 on today's login

Status (Dec 13): **live on mainnet** since the post-quantum switch (Dec 12), and on testnet since Dec 11. The original status: **built and tested on branch `postquantum`** (Dec 7, 2026), from the brief `docs/research/16-BUILD-BRIEF-SDK-0.12.md`
(branch `claude/adoring-archimedes-nbnic0`). Next: `continuous-innovation` (testnet), then `main` with Bob's approval
(`docs/PIPELINE.md`).

## What changed

- **Gloam SDK 0.7.0 → 0.12.0** (it brings `@noble/post-quantum` 0.7.1).
  - 0.8 to 0.11 add Solana, Starknet and BNB Chain, which Cloak doesn't use.
  - 0.7.1 makes `checkPaymentReceipt` refuse testnet receipts. Cloak doesn't call it.
  - 0.11.1 strips invisible characters from notes.
  - Nothing Cloak calls broke.
- **Every account gets a post-quantum address from the same wallet signature.**
  - The ML-KEM-768 seed is HKDF-SHA256 over the signature, under its own label (`cloak-mlkem-seed-v1`), 64 bytes.
  - So it needs no backup, and every device shows the same `gloamr2.…` (1,674 characters).
  - The note seed, the P-256 key and the `gloamr1.…` address are unchanged byte for byte. That's tested against main's
    SDK. So balances, saved state and old links are untouched.
- **What uses which address:**

  | Use | Address |
  |---|---|
  | The address shown and shared (the app's "Copy cloak address", the MCP, request links) | `gloamr2` |
  | Nothing in the app. The classic address is **retired** (below) | `gloamr1` |
  | Saved state, and a v1 locked link's passcode check | `gloamr1`, as before, so nothing resets and no locked link breaks |
  | Payment link accounts (v1) | stay classic. v2 links post no memos |

- **Classic addresses are retired** (Bob, Dec 7):
  - The app shows and shares only `gloamr2`. There is no "Copy classic address".
  - Every account keeps receiving on its `gloamr1` forever, so nothing already sent to one, or sent from an old link,
    is lost.
  - Paying a `gloamr1` still works, with a warning in the send bar, the pay page and the request form, and a `warning`
    in the MCP's `private_send` result: "This is a retired address. The payment still arrives, but without
    post-quantum sealing. Ask them for their new address."
  - The SDK has `isRetiredAddress()` and `RETIRED_ADDRESS_WARNING`. `classicAddress()` is deprecated.
- **Sealing:**
  - A payment to a `gloamr2` is sealed with ML-KEM-768 and P-256 together.
  - The sender's own copies (change, link packs) are always sealed post-quantum, because they carry a note's secret,
    its spend authority.
  - The scan and sweep open both formats with the whole key.
- **Paying:** `cloak:gloamr2.…` and bare `gloamr2.…` are accepted wherever `gloamr1` was: send, request links, the pay
  page, `checkPayee` and `tagOf`.
- **Memos over the board's 8,192 bytes are split** across several for the same payment. This was already possible: a bid
  or governance release returning 5 or more notes, split at a vault's per-deposit cap, overflowed even with classic
  tickets.
- **QR codes:** above 600 characters they use low error correction, at 2.5 px or more per module. A 1,760-character
  `gloamr2` request link is a 141×141 code that decodes exactly at 2 and 3 px per module (jsQR). Request links were
  already the long `#to=` form, so they needed no change.
- **Copy:** the app says "post-quantum sealing", never "quantum-safe". The seed is only as strong as the wallet that
  signs it.

## Tests

- **SDK:** 87 pass, 9 of them new:
  - today's keys unchanged against main's SDK;
  - the `gloamr2` is the same every time, and its classic form is today's `gloamr1`;
  - the ML-KEM seed is separate from the other keys;
  - tickets open both ways, and a post-quantum one refuses the P-256 key alone;
  - `cloak:gloamr2` is a payee;
  - locked link checks are unchanged;
  - memo splitting;
  - no silent downgrade: a `gloamr2` with a broken ML-KEM half is refused by `checkPayee` and sealing, and nothing in
    the SDK turns a payee's `gloamr2` into its `gloamr1` (Gloam's review, `d197d7f3`);
  - retired addresses are flagged with the app's warning, and new ones never are.
- **Other suites:** MCP 7, keeper 5, and the site builds.
- **`e2e-gloam/part35-postquantum.mjs`** (anvil, Gloam's final keys, real proofs): 16 of 16.
  - Gloam's SDK opens Cloak's payment to a Gloam `gloamr2`. It's the exact note in the vault, and the P-256 key alone
    can't open it.
  - Cloak finds and sweeps a payment that Gloam's own functions sealed to its `gloamr2`.
  - Gloam SDK 0.7.0 opens what 0.12 sent to its `gloamr1`, and refuses a post-quantum ticket instead of misreading it.
  - A sweep over a board of mixed and malformed tickets collects exactly 0.4 + 0.05 + 0.3 HYPE: someone else's post-quantum
    ticket, a cut one, garbage and a bad package are all ignored.
  - Poison memos (Gloam's review, `d197d7f3`): bytes that aren't text and sealed-looking tickets that break the
    opener are skipped. A payment posted after them still lands. The scan now skips any memo or ticket that throws.
  - A send to a broken `gloamr2` stops with an error and posts nothing. It never falls back to classic sealing.
  - A second device restores the same balance.
- **Retiring classic addresses:** part 16 (MCP) pays a `gloamr1` and gets the warning, and the 0.1 HYPE arrives. A
  browser check of the built site shows the warning on an old request link, none on a new one, and no classic button.
- **The end-to-end regression suite on the new SDK, run again after retiring classic addresses:** 15 of 15 parts pass, and part 16 passes on its own (part 0, 1, 1-links, 3-funds, 3-relay,
  4, 5, 6, 7-adapter, 9, 11, 15, 16-mcp, 17-sync-cache, 33-links-v2).
- **Not done yet:** scanning the dense QR on real phones; Gloam's app paying a Cloak `gloamr2` live (the format is
  tested, the app isn't); the testnet run after the merge.

## Rolling out: clear the build caches

The SDK upgrade brings `@noble/hashes` 2.x into the tree next to 1.x. On testnet, both Vercel and Render reused their
cached install ("Lockfile is up to date", done in 1.7 s), so the old layout stayed:

- the site build failed on `@noble/hashes/sha256`;
- the keeper built but crashed on start with the same error;
- in both cases the previous version kept serving, so nothing went down.

A clean install of the same commit builds and runs. The fix on testnet was one deploy of each without its cache:

- Vercel: `VERCEL_FORCE_NO_BUILD_CACHE=1` on `cloak-testnet`;
- Render: a deploy with `clearCache: "clear"`.

**For mainnet, deploy `cloak` and `cloak-mainnet-keeper` the same way, without their caches.** Then
`docs/PIPELINE.md` should gain a line saying a dependency change needs a cache-free deploy.

## Costs, measured (part 35)

| Memo for one private send | Bytes | Gas |
|---|---|---|
| All classic (before 0.12) | about 1,700 | about 90k |
| To a `gloamr1` (payee classic, own change post-quantum) | 3,121 | 148,160 |
| To a `gloamr2` (both post-quantum) | 4,537 | 204,720 |

Users pay no relay fee, because Cloak's relay pays the gas. The relay prices every memo by its real gas estimate, so
nothing is under-charged. Its hourly memo budget simply runs out about twice as fast. When it's spent, the app posts
the memo from the user's own wallet, as it does today.

## Decisions for Bob

1. **The sender's own copies sealed post-quantum: yes (as built), or classic to save gas?** They carry spend
   authority, so this is where post-quantum sealing matters most. Going classic saves about 57k gas per send.
2. **The relay's hourly memo budget:** it runs out about 2× faster now. Raise it, or let the app fall back to the
   user's wallet more often?
3. ~~Who can pay a Cloak user's default address~~ **Decided (Dec 7): classic addresses are retired** (above). Once
   mainnet has this, every Cloak user is on it. Until then, today's live `oncloak.xyz` can't pay a `gloamr2`.
4. **Gloam paused new deposits from its app on every EVM mainnet, Elysium included (Dec 7, `c7fc3ef`).** The reason is
   the move off BN254, after the Ethereum Foundation warning. Nothing changed on chain, and money already inside keeps
   working. Cloak's site still offers shielding into that vault on mainnet. Should Cloak pause shields there too?
