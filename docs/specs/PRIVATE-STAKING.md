# Private staking: HYPE into kHYPE, the Zama way

**Status:** spec, nothing built. Written Dec 27, 2026 (revised the same day after the confidential tokens session's review) from research (Zama's confidential vaults on Morpho, read in
their design post and in OpenZeppelin's `BatcherConfidential` code). D-21 applies: branch, then testnet
(`continuous-innovation`), then mainnet only with Bob's approval.

**What it is.** A user stakes HYPE from their private balance and gets kHYPE (Kinetiq's staked HYPE) back as a private
balance. kHYPE earns staking rewards by becoming worth more HYPE over time, so the private balance earns by itself. Nobody
can see who staked; the amounts are standard sizes that everyone uses. Unstaking is the same in reverse.

**Also in this spec:** csUSDC, private earning on USDC (section 9a), and Cloak's fee vault with a share token, so people
holding it privately earn Cloak's fees (section 9).

---

## 1. What Zama does, and what we take from it

Zama's confidential vault (Steakhouse Confidential Prime USDC on Morpho) is OpenZeppelin's `BatcherConfidential` with
a five-line route to the vault:

1. **Join.** Each user puts an encrypted amount into the current batch. The contract keeps a per-user record,
   `deposits[batch][user]`, still encrypted.
2. **Dispatch.** When the batch is old enough, only the batch total is decrypted and sent through one route (there,
   `vault.deposit`).
3. **One public rate.** `exchangeRate = what came back / what went in`, the same for everyone in the batch.
4. **Claim.** Each user gets `their deposit × rate`, computed encrypted, as confidential vault shares.
5. **Withdraw** is a second batcher doing the same in reverse.
6. **Yield** is never paid out. Each share becomes worth more.

**What we keep:** batches, one public rate per batch, a per-user claim, a deposit batcher and a withdrawal batcher, a
minimum batch age, and "the share grows, nobody is paid".

**What we change:** Zama uses encryption the contract can compute on (FHE). Cloak doesn't have that. We have Gloam's
notes, and Cloak already runs this exact shape for swaps: **batch rounds** (`CloakBatcherBase`). So:

| Zama | Cloak |
|---|---|
| Encrypted amount per user | A **standard size** per order (1, 2 or 5 × 10ⁿ), spent from a private note |
| Who joined is public | **Who joined is hidden**: an order is a note spent through a one-time escrow, as batch rounds do |
| Claim computed under encryption | Claim of exactly `size × rate`, deposited as a new private note with a proof for that exact amount |
| Confidential share token | **kHYPE notes** in Cloak's ecosystem vault |

So Cloak hides more than Zama on *who*, and a little less on *how much* (sizes are visible, but everyone uses the same
few sizes).

## 2. Facts this rests on (checked Dec 27)

| Fact | How it was checked |
|---|---|
| kHYPE grows in value, it doesn't multiply: `StakingAccountant.kHYPEToHYPE(1e18)` = **1.0305 HYPE** | HyperEVM call to `0x9209648E…3dc7A` |
| Staking happens on **HyperEVM**: `StakingManager` `0x393D0B87…2109`, minimum stake **5 HYPE**, withdrawal delay **604,800 s (7 days)**, unstake fee 0, 52.9M HYPE staked | HyperEVM calls; Kinetiq's contracts page |
| On Elysium, kHYPE is the bridged token `0x248888D3…e9d0` (146,285 kHYPE supply) | Kinetiq docs; Elysium call |
| HyperEVM tokens bridge to Elysium 1:1 through the canonical bridge, fees paid in native HYPE; HYPE moves as native value | Elysium docs, "Token bridging" |
| **Gloam's vault refuses kHYPE today** (deposit limits on, kHYPE's limit 0) | Call to Gloam's vault `0x10c4…87e1` |
| **Cloak's ecosystem vault can list kHYPE without Gloam**: a token gets in through the vault's own public 3-day timelock, if Gloam doesn't list it | `CloakEcosystemVault.sol`; its kHYPE limit is 0 today |
| Batch rounds already spend a note into a one-time escrow and pay out by a signed, exact-amount deposit | `CloakBatcherBase.sol` |

## 3. The parts

| # | Part | What | New or reused |
|---|---|---|---|
| P1 | kHYPE listed in **CloakEcosystemVault** | Gives kHYPE a private home | Queue a deposit limit (3-day timelock). No new contract |
| P2 | **CloakStakeBatcher** | Stake rounds: HYPE orders in, kHYPE claims out | New, built on `CloakBatcherBase` (its escrow entry, claim and timeout exit) |
| P3 | **CloakUnstakeBatcher** | Unstake rounds: kHYPE orders in, HYPE claims out | New, same base |
| P4 | **Route** | How a round's total HYPE becomes kHYPE, and back | Section 5. Swap on Elysium first; bridge-and-stake as the fallback |
| P5 | Keeper | Settles rounds, relays claims, runs the bridge legs | Existing keeper, new jobs |
| P6 | App and SDK | "Stake privately" and "Unstake privately", the kHYPE balance and its worth in HYPE | Existing app |

No change to Gloam's circuits, vault or note format (AGENTS.md). The deployed, audited contracts stay as they are:
these are new deploys next to them.

## 4. The flow

### 4.1 Stake
1. **Order.** The user picks an amount. The app splits it into standard sizes (for example 37 HYPE = 20 + 10 + 5 + 2)
   and **sends them at different, random times across the round**, not together: four orders in one block can be grouped
   back into 37. The app never offers an odd size, which would stand out.
   Each size is one order: a HYPE note spent from Gloam's vault into a one-time escrow tied to the order's key, exactly
   as a batch-round buy. The order records its size, its round and its owner key. Nothing names the user.
2. **Round.** Orders collect for a fixed time. Suggested: **24 hours**, as Zama does, and **at least 10 orders**; a
   round with fewer rolls into the next. Ten orders can be three people, so the app never calls it "a crowd of ten".
3. **Settle.** Anyone (the keeper) settles a closed round. The round's total HYPE goes through the route (section 5),
   and the contract records `rate = kHYPE received / HYPE in` for the round. That rate is public.
4. **Claim.** Each order's owner key signs a deposit of exactly `size × rate` kHYPE into Cloak's ecosystem vault, to a
   new note only they can spend. Anyone can relay it. The payout lands as a private kHYPE note. The app relays each
   claim at its own random time, as with the orders.
   - **Odd amounts.** A claim is an odd number (20 HYPE at a rate of 0.9704 is 19.408 kHYPE). For the unstake round the app
     offers only standard sizes from it; what doesn't fill one stays as private kHYPE, still earning, and joins the next
     amount the person stakes or can be sent privately.
5. **Never stuck.** If a round can't settle (the route fails, the price is too far off), it is cancelled and each order
   claims its HYPE back the same way. After the base's exit delay, an unclaimed payout can be pushed to the order's
   fallback address, so money never waits forever.

### 4.1a Confidential tokens are not part of staking
Staking happens entirely inside the vault: join from a note, claim a note, hold the note. Confidential tokens add
nothing there; converting to one shows an amount at that moment. They are only an **optional exit** for someone who
wants to use their kHYPE outside the vault (pay a named person, a launch, sealed-bid swaps) with amounts hidden from then
on. A batched exit, where a whole round converts at once so only the total shows, is in section 9b.

### 4.2 Hold
The kHYPE note sits in Cloak's ecosystem vault. It earns by itself: the number of kHYPE stays the same while each kHYPE
is worth more HYPE. The app shows both numbers. It can be sent privately, or swapped through Cloak's router once kHYPE
has a market there.

### 4.3 Unstake
The mirror image: kHYPE orders in standard sizes, spent from the ecosystem vault, a round, a route from kHYPE to HYPE,
one public rate, and HYPE claims back into Gloam's vault as private notes.

## 5. The route (Phase 0 decides)

| Route | Stake | Unstake | Speed | Notes |
|---|---|---|---|---|
| **A. Swap on Elysium** | Swap the round's HYPE for kHYPE on an Elysium pool | Swap kHYPE for HYPE | Instant | Simplest: the round settles in one transaction, as batch rounds do. Needs a pool with enough depth; the price can sit below `kHYPEToHYPE`. Use the base's price band (refuse, don't clamp) against `kHYPEToHYPE` |
| **B. Bridge and stake** | Bridge HYPE to HyperEVM, `StakingManager.stake` (round ≥ 5 HYPE), bridge kHYPE back | Bridge kHYPE to HyperEVM, queue the withdrawal (7 days) or use Kinetiq's `InstantUnstakePool`, bridge HYPE back | Minutes to days | Gets Kinetiq's exact rate. The round is "in flight" while the bridge legs run, like Zama's wait for decryption. Needs the keeper to drive each leg, and a timeout that cancels |

**Recommendation:** A first, if Elysium has a pool deep enough for a day's rounds. B as a fallback or for large rounds.
Unstaking by A is instant; by B it waits 7 days unless the instant pool has room.

## 6. Privacy: what is hidden and what is not

| | Hidden | Public |
|---|---|---|
| Who staked or unstaked | **Yes**: orders are spent from the shared vaults through one-time escrows | |
| How much one person staked | **Mostly**: only standard sizes are seen, and everyone uses them | Each order's size; a person's total only if they are alone with an unusual mix |
| How much kHYPE someone holds | **Yes**: private notes | |
| Each round's total and rate | | Yes |

**Honest limits (as Zama says of its own):**
- **A round is only as private as its crowd.** With few orders, a size can be matched to a deposit made just before.
  Hence the minimum order count, and the app should suggest waiting after a deposit before staking.
- **Someone who fills most of a round with their own orders** learns little more than the sizes, which are public anyway,
  but the minimum count matters for timing.
- **Unstaking right after staking** links the two by time and size. The app says so.

## 7. Fees and costs

| Item | Who | Amount |
|---|---|---|
| Gloam's fee when an order leaves Gloam's vault | Gloam | 0.5% (`CASH_OUT_FEE_BPS`) |
| Ecosystem vault's fee on leaving (unstake) | Cloak | as set on that vault |
| Kinetiq's protocol fee on rewards | Kinetiq | taken inside the rate; check Kinetiq's docs |
| Route A swap fee and price impact | pool | per pool |
| Gas: one unshield per order, one deposit per claim, one settle per round | relay or user | an order ≈ a cash out (~23M gas today, `docs/FEE-OPTIMIZATION.md`); claims as a deposit |

**The 0.5% matters:** at ~3% a year from staking, Gloam's exit fee eats two months of rewards on every stake. Options
for Bob: accept it; ask Gloam whether a vault-to-vault move to Cloak's own contracts can be fee-free; or charge Cloak's
fee only on unstake. Users paying gas from their balance (`docs/FEE-OPTIMIZATION.md`) fits here: the claim deposit can
be `size × rate − gas`.

## 8. Risks and checks

- **Kinetiq's risk** passes to users: slashing, a pause, the bridge. Show it before the first stake.
- **The bridged kHYPE** on Elysium is a 1:1 copy; a bridge fault would hit it.
- **Limits on every route** (from the confidential tokens experiment's EarningDoor): the fewest shares a round accepts,
  the least they must be worth on the way out (`previewRedeem` of what arrived), and a deadline. A limit on shares alone
  misses a price that was already spoiled when quoted. The batcher holds these itself; it needs no separate door.
- **Price:** route A refuses a round whose price is more than a set band from `kHYPEToHYPE` (read from HyperEVM by the
  keeper, or through Elysium's HyperCore and HyperEVM reads if available). A refused round is cancelled and refunded.
- **Rounding:** claims round down; the dust stays with the batcher and goes to the next round.
- **Tests before testnet users:** every batch-round test, plus a failed route, a cancelled round, a claim after the exit
  delay, a round below the minimum count, a kHYPE rate that moves between settle and claim (it mustn't matter: the round's
  rate is fixed at settle).

## 9. Later: Cloak's fees earning for holders

The problem from before: trading fees sent to a vault sit there, because no one's note is attached to them. The fix is
the same idea: **a fee vault with a share token** (ERC-4626). Fees go into the fee vault; the share token is listed in
the ecosystem vault; people hold shares privately as notes and buy or sell them through the same stake and unstake
rounds. As fees come in, each share is worth more, and every holder earns without being paid one by one. Nothing new is
needed beyond sections 3 to 5 with the fee vault as the route.

## 9a. csUSDC: private earning on USDC (decided Dec 27: starts at 1:1, grows in value)

The same rounds, with USDC in and **csUSDC** (confidential staked USDC) out.

**The token.** `sUSDC` is a Cloak ERC-4626 vault over a USDC yield source. **csUSDC** is `sUSDC` held privately:
- as notes in Cloak's ecosystem vault (listed through its 3-day timelock, like kHYPE), reached through rounds, so **who and
  how much are hidden**; or
- as a confidential token (the private-earning experiment on `confidential-tokens`, `phase-1`), where balances are
  hidden and addresses are public. **Rounds don't help this form:** an order leaving a confidential-token balance shows
  its address and its size ("Ada, 1,000"). Standard sizes hide who only when the order comes from notes, where nobody
  knows whose it is. So csUSDC rounds take **notes only**; the confidential-token form keeps the experiment's own
  limits (public entry and exit, hidden holdings).

**1 csUSDC starts at 1 USDC and grows** (Bob's choice, Dec 27). The first deposit sets one share to one USDC. After that,
the number of csUSDC someone holds never changes; what each is worth in USDC goes up as the source earns. A balance that
stayed at exactly 1:1 would need the yield paid out as new csUSDC into every hidden balance one by one, which is the "no
note attached to the reward" problem again. Growing in value needs no payout at all. The app shows both: "500 csUSDC,
worth 512.40 USDC".

**Flow.**
1. **Deposit.** USDC orders in standard sizes, spent from notes in Gloam's vault (not from a confidential-token
   balance, which would show the address), join a deposit round. At settle, the round's total goes into `sUSDC` (`vault.deposit`, Zama's exact route), and the round's rate is
   `sUSDC received / USDC in`. Each order claims `size × rate` as private csUSDC.
2. **Hold.** csUSDC grows by itself. It can be sent privately.
3. **Withdraw.** csUSDC orders join a withdrawal round; the total is redeemed (`vault.redeem`); each order claims its
   USDC at that round's rate, back into its private balance.

**The yield source.** `sUSDC` puts its USDC into one source, fixed at deploy: no owner moves it elsewhere (a new source
means a new `sUSDC`, and users move by withdrawing and depositing). The only USDC vault found on Elysium is Kalos Liquid
USDC (`kylUSDC`, `0x5204eF18…7234`): a standard ERC-4626 vault over Elysium's USDC, holding about **$14,200** on
Dec 27, with no audit found. That is too small and too unknown to carry users' money. Phase 0 looks for a better source
(an Elysium lending market, or USDC bridged to a HyperEVM lending vault and back by route B). **Until one is found,
csUSDC waits and kHYPE goes first.**

**Privacy, fees and tests** as sections 6 to 8, with USDC in place of HYPE. The exit fee matters more: USDC yields are
lower, so 0.5% on each entry is a larger share of a year's yield.

## 9b. Idea (not decided): converting a whole round to confidential tokens at once

Suggested Dec 27. Instead of each person converting their kHYPE note to ckHYPE alone (which shows their amount), the
round converts its **whole total** at once (public: "the round wrapped 1,000 kHYPE") and then sends each person their
share as a **hidden** ckHYPE transfer to an address they chose (a fresh or receive address). Observers see the total and
the receiving addresses, not who got how much.

**The catch:** a hidden transfer needs a proof made with the sending account's secret key, and a contract can't hold a
secret key (everything it stores is public). So someone must hold the round's key:
- **Cloak's keeper holds it** (the operator model). Works with today's circuits. Cloak sees every amount and holds the
  round's ckHYPE until it has sent the shares. Each receiver can check their own share (`size × rate`); a short window and
  a bond the keeper loses if a receiver proves underpayment would limit the trust.
- **A new multi-party circuit** that lets claimants take their own share from a shared balance without anyone holding
  the whole key. Research only (`docs/RESEARCH.md`, section 2, in the confidential tokens repository).

Notes-only staking (sections 4.1 to 4.3) needs neither and stays the plan. This is for people who want ckHYPE in hand.

## 10. Phase 0 (about a week, testnet)

| Item | How | Result |
|---|---|---|
| Is there an Elysium pool for HYPE/kHYPE, and how deep? | Read the pools; quote a day's likely total | |
| Elysium ↔ HyperEVM bridge time and cost, both ways, for HYPE and kHYPE | One test transfer each way | |
| Can the keeper read `kHYPEToHYPE` reliably for the price band? | Keeper job on testnet | |
| List a test kHYPE in the testnet ecosystem vault | Queue, wait, execute | |
| One stake round and one unstake round end to end with 10 orders | Script, like the batch-round e2e | |
| A USDC yield source for csUSDC: size, audit, who controls it | Read the chain; ask around | |
| Gas per order, per claim, per settle | Receipts | |

## 11. Decisions for Bob
1. Route A, B, or both.
2. Round length and minimum order count (suggested 24 h and 10).
3. The 0.5% Gloam exit fee (section 7).
4. Whether the fee vault (section 9) follows in the same build.
5. csUSDC's yield source (section 9a), once Phase 0 finds one.

## Sources
- Zama, "Private Deposits into Public DeFi: Zama's First Confidential Vault Design":
  https://www.zama.org/post/private-deposits-into-public-defi-zamas-first-confidential-vault-design
- OpenZeppelin `contracts/finance/BatcherConfidential.sol` (commit `6c4b974`, Dec 23 2026):
  https://github.com/OpenZeppelin/openzeppelin-confidential-contracts
- Kinetiq contracts: https://kinetiq.xyz/docs/contracts
- Elysium docs, contract addresses and token bridging: https://elysium.kinetiq.xyz/docs/contract-addresses,
  https://elysium.kinetiq.xyz/docs/token-bridging-on-elysium
- Cloak: `contracts-gloam/src/CloakBatcherBase.sol`, `contracts-gloam/src/CloakEcosystemVault.sol`,
  `docs/FEE-OPTIMIZATION.md`
