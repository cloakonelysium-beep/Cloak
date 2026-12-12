# Mainnet contracts: what stays, what's legacy, what's retired

Every Cloak contract on Elysium mainnet (chain 99901) before the post-quantum switch, and what each becomes after it.
**Nothing is deleted**: not from the chain (contracts can't be), and not from this repo's records
(`deployments/elysium-mainnet-*.json`), so the switch can be undone (Bob, Dec 12). The new contracts' addresses come
with the deploy (`deployments/elysium-mainnet.json`, `docs/MAINNET-LAUNCH.md`).

Three labels, mainnet only (testnet clears its old contracts instead):

- **Kept:** still in use after the switch, unchanged.
- **Legacy:** old, but still needed: it holds users' money that moves out through the move flow, or it keeps the 4
  existing launches listed and the 2 with pools (ECASH, RLY) trading. Nothing new goes through it.
- **Retired:** old, and nothing on Cloak uses it any more. Left on chain untouched.

The same labels show on `/security` once `scripts/security-mainnet.py` runs on launch day (step 4b).

Each label comes from what the contract holds and has done on chain (read Dec 12: events since block 6,000,000, and
balances), not from the records alone. What's on mainnet today: 4 launches (ECASH, GLOAK, RLY and CCAT, all settled; ECASH and RLY have pools, GLOAK and CCAT don't),
10.02 ECASH in the old launch vault, and users' balances in Gloam's old vault. No drops, nothing in the old ecosystem
vault, no vesting, nothing waiting at the old receive addresses, the one private bid through the old bids contract
claimed, and no order ever in the old batcher. So 5 legacy, 17 retired.

## Legacy (5)

| Contract | Address | Why it's still needed | Replaced by |
|---|---|---|---|
| Gloam's old vault | `0x89d3042390204f57b8b4F8949D3c2203E4002164` | Gloam's, not Cloak's. Holds users' HYPE, USDC, $CLOAK and KNTQ (5.63 HYPE on Dec 12) until they move it with Gloam's move router. Gloam decides when it closes | Gloam's post-quantum vault `0x10c4…87e1` |
| CloakLaunchVault (old) | `0x849097aa6081aa9977ceaf30b6d1cd8467b01726` | Holds 10.02 ECASH of users' notes until they move them (CloakVaultMove). Deposit limits go to zero on launch day; withdrawals and moves never stop | the new CloakLaunchVault |
| CloakFactory (Nov 13) | `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12` | Its 4 launches stay listed. New launches use the premium factory (Bob, Dec 12) | CloakFactory (premium launches) |
| CloakConfig | `0xbf9d133d2be0572c9ab94adcdb2d00ac8f0e3080` | The 4 launches' settings and where their trading fees go (moving to CloakBuyback after a 3-day wait, launch step 8c) | CloakConfig (premium launches) |
| CloakV4Hook | `0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80` | Runs the pools of ECASH and RLY (GLOAK and CCAT have none). The new router approves it, so they keep trading | CloakV4Hook (premium launches) |

## Retired (17)

| Contract | Address | Use on chain (Dec 12) | Replaced by |
|---|---|---|---|
| CloakRouterV4 | `0x13de29b8801fcaba9d476c68869a4286cf3203b3` | 68 events, nothing held | CloakRouter |
| CloakLaunchSwapV4 | `0xa0aed21d694809ade5b001d413c826ca63247818` | never used | CloakRouter |
| CloakTradeFee (old) | `0xb6aaad4f8ff44a17ccbdde955af6f79e3a5d5094` | its setup only | CloakTradeFee |
| CloakGloamBatcherV4 | `0xabc13cb154e5c708600d54622bc37fb4ec14b16a` | its setup only, no order ever | CloakBatcher |
| CloakGloamBids | `0x03344099637832bb26922dca9178675244271758` | one bid, claimed | CloakBids |
| CloakFundsGate (old) | `0xdcd44b68626d5b9c6cff317e2f41992481997d91` | never used | CloakFundsGate |
| its proof checker | `0x28ee0b482ebeaddd6646c28f8a61328821bd3881` | | the new one |
| CloakReceiptCheck (old) | `0x3909ec2f2e4d1625b4c4348c561eae8cf5b5efb9` | never used | CloakReceiptCheck |
| its proof checker | `0x284d356954c27de05bf08b18a75e74db9eab3d71` | | the new one |
| CloakSpotBook | `0x6c3e17b589c5514b8db61d6533231612f5b012d7` | never used. Spot selling left the site | nothing |
| CloakLaunchVault's guard (old) | `0x025b3a8e880b1413feba153800239764b3087a51` | used once more on launch day: the owner wallet sets the old launch vault's deposit limits to zero through it (step 8). After that it only matters for a revert (raising them again, 3 days) | the new vault's guard |
| CloakEcosystemVault (old) | `0x5ab0ecc7cc6654cf1bfc7247cfeee1ab2887046d` | its setup only, never a deposit | the new CloakEcosystemVault |
| its guard | `0xcea11c29b77734ee712996ad6fd6481cd548fa41` | its setup only | the new vault's guard |
| CloakGloamReceive | `0xe2a8af9c67e63b7be92c3d1cc308496ba5c8ef9e` | used 16 times, nothing waiting. Users share their new receive address (Bob, Dec 12); a payment sent to an old one waits there safely and the SDK can collect it | CloakReceive |
| CloakDropFactory | `0x6b10a7c9873a99d69a68456bfc34b204b85c0ca3` | no drop ever made | CloakDropFactory (premium) |
| CloakEscrowDropFactory | `0xa995207204e79459caed54f26580ed3676b0d7d9` | no sale ever made | CloakEscrowDropFactory (premium) |
| CloakVestingDeployer | `0x65083F6834a4B65a6B8d1451F4A0D35136BDEA69` | never used | nothing |

## Kept

| Contract | Address | Note |
|---|---|---|
| $CLOAK | `0x5ded55d1b995088658fd9cd7c4df7d7005a8d877` | Montra's token (`docs/token/MAINNET-TOKEN.md`) |
| CloakBurner | `0x93a79e56efe7e185653c22b6e5966bd2778d48f9` | |
| Memo board | `0xb99db19cdeaf3779013a75f2cb7a13d0eecd075a` | shared with Gloam |
| WHYPE, Uniswap v4 PoolManager | `0x6521f9729d6c65e5e743de144f5546f334ea7d15`, `0xe2e105d3f7209a9da11f83ccf3e7398a753823f1` | not Cloak's |

## Wallets (unchanged)

Deploy wallet `0xBCB87773362387812532a1403d8F75D4E13F259d`, owner wallet `0x430c0A8547674ac2Fc09ad55eaF71FaAfB6bDf16`,
treasury `0xBB5Df281F605B886C3a4E73ECD6560847719936b`, keeper `0x4039f9dd5198108e417a6e568d53b4a8fd0f5442`.

## Undoing the switch

Every contract above still works as it did, and `main` keeps today's site and keeper. Reverting the merge
(`docs/MAINNET-LAUNCH.md`, "If something goes wrong") puts the site and keeper back on these addresses. Only two things
need undoing by hand: the old vaults' deposit limits (raised again through their guards, which waits 3 days), and the
fee route if step 8c already ran.
