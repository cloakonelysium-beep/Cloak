# Mainnet contracts: what stays, what's legacy, what's retired

Every Cloak contract on Elysium mainnet (chain 99901) that a deploy replaced, and what each became: first a Ramses
launch set replaced on Dec 23, then the set of Dec 12, replaced the same day, then everything from before the post-quantum switch (Dec 12).
**Nothing is deleted**: not from the chain (contracts can't be), and not from this repo's records
(`deployments/elysium-mainnet-*.json`), so the switch can be undone (Bob, Dec 12). The new contracts' addresses are in
`deployments/elysium-mainnet.json`.

Three labels, mainnet only (testnet clears its old contracts instead):

- **Kept:** still in use after the switch, unchanged.
- **Legacy:** old, but still needed: it holds users' money that moves out through the move flow, or it keeps the 4
  existing launches listed and the 2 with pools (ECASH, RLY) trading. Nothing new goes through it.
- **Retired:** old, and nothing on Cloak uses it any more. Left on chain untouched.

The same labels show on `/security`.

Each label comes from what the contract holds and has done on chain (read Dec 12: events since block 6,000,000, and
balances), not from the records alone. What's on mainnet today: 4 launches (ECASH, GLOAK, RLY and CCAT, all settled; ECASH and RLY have pools, GLOAK and CCAT don't),
10.02 ECASH in the old launch vault, and users' balances in Gloam's old vault. No drops, nothing in the old ecosystem
vault, no vesting, nothing waiting at the old receive addresses, the one private bid through the old bids contract
claimed, and no order ever in the old batcher. So 5 legacy, 17 retired.

## The first Ramses launch set of Dec 23, replaced the same day

No launch was ever made on it.

| Contract | Address | Label | Note | Replaced by |
|---|---|---|---|---|
| CloakFactoryRamses | `0xd7b65c1fa664322f9dcc933f686df1a85b6ae159` | retired |  | `0xa281E0E615A54e56cF433BBdFAf068F67E7780f6` |
| CloakRamsesSeeder | `0x2751fb07f1ce0778cbe00ea4f7f4286552037f85` | retired |  | `0x98f5808eC091097946200E0EdBF612f037104C2E` |
| CloakV4HookRamsesBackup | `0x1d5F1970f93A59A30a39D7B13aA8B30630E7AA80` | retired |  | `0x3f98bc9a9E2E01DedB315ec01550a876f7EbeA80` |
| CloakConfigRamses | `0xf44cff9c3c1e01835b297930a6c93dbfecf70057` | retired |  | `0xd019bb1543db84C7Bc7fD53a93242EE24A3E0e86` |
| CloakVestingDeployerRamses | `0xe9366d461f305c7d9efb7e76c295ce9fa84b1d92` | retired |  | `0x3D18e9F3A966DCccb141A21EddC634F2B184eDD6` |

## The set of Dec 12, replaced on Dec 23

| Contract | Address | Label | Note | Replaced by |
|---|---|---|---|---|
| CloakLaunchVault | `0xea756fb05bb259c04c9ee596285221f71ac306c2` | legacy | Holds 10.02 ECASH of users' notes until they move them (CloakVaultMove). Withdrawals and moves never stop | `0xb26a10ed04513038f5164f7e6079411bfc7cef30` |
| CloakLaunchVaultGuard | `0x1f22d16d653ed8324f7c276e24fdb81cf39b06db` | legacy | sets the old vault's deposit limits | `0x053dababd59dcd88841e4ab6c944a46bbb97281a` |
| CloakEcosystemVault | `0xab7669eced2876bbbdff906891f73643279e4ada` | legacy | never a deposit | `0x0d5e6b06d1faa0c078b4322563662856e6358261` |
| CloakEcosystemVaultGuard | `0x6cc75be38b99053aa60562fe64bfd1f8bf715b0e` | legacy | sets the old vault's deposit limits | `0xf4fdbe90e9b5a40073ddbe255f86a69350378ca6` |
| CloakVaultMove.launchVault | `0xb7e295d0337cd7c1c82c6ca6972f1c576d37a49d` | retired |  | `0xeb4b6b632eaf9be9324d530b363a124c6d3ab97e` |
| CloakVaultMove.ecosystemVault | `0x3052c60b298bbe12bccd3814747f6a0b0a4d50c6` | retired |  | `0x9004dd00eabc1db805823d08ed1bfe638493324e` |
| CloakFactoryPremium | `0xf2cdd24f52ec9332b2444dd88729a9514cb9c398` | retired |  | `0x22859119b5cd2b40b4d82de5002739a96800a2b9` |
| CloakConfigPremium | `0x0334c4fc6749ca90c5cdd85d2f83338d83431376` | retired |  | `0xb720b921ce846cbffc10163f1eb55a83654fa0e9` |
| CloakV4HookPremium | `0xef1a6351886fc97635442afa271f574c51f72a80` | retired |  | `0x7E763b81C51fdA6F68FF0AF18151404a451EAA80` |
| CloakFactoryRamses | `0xe91ab0ca58a4eb88520324f36d6be61f9a9d3773` | retired |  | `0xd7b65c1fa664322f9dcc933f686df1a85b6ae159` |
| CloakRamsesSeeder | `0xbe1d846afc3302fb19eff7445ff8bb45b4260690` | retired |  | `0x2751fb07f1ce0778cbe00ea4f7f4286552037f85` |
| CloakConfigRamses | `0x5bd7f0e30bb8a57533a38533bd362d8c74465453` | retired |  | `0xf44cff9c3c1e01835b297930a6c93dbfecf70057` |
| CloakPremiumConfig | `0x2d125ee28fff53ceed96c8ed3a3d6dd876aad69b` | retired |  | `0xacbe841b66cc5deef1b0dff8777b57782cc6fe8c` |
| CloakVestingDeployerPremium | `0xb1c6a28e3c8da11ed25c31f4401d7423ffb1650c` | retired |  | `0x17c2e8c6e0f5fd21f7649dd8c68d8499c7afe0bb` |
| CloakVestingDeployerRamses | `0xc72b6cf94d27e034769a9f311b0dfd117e916fc2` | retired |  | `0xe9366d461f305c7d9efb7e76c295ce9fa84b1d92` |
| CloakDropFactory | `0x2a8e7c5e0b7a580948c52f6418a788a8edeb6a8a` | retired |  | `0x428d88a8e9e5f4585302af00a401018731c436d0` |
| CloakEscrowDropFactory | `0x8babb8bafdbfa589ba419bc85d034971f5545601` | retired |  | `0xab66ffc629abed69ae767d2048a84b0b499d3119` |
| CloakFundsGate | `0xf4c5064805df42d2df731acd7a948a3873779e36` | legacy | nothing held on Dec 23. The relay still sends its claims, exits and refunds | `0x866f8c90262159e597eb442fba02a36f4da996c9` |
| GloamFundsVerifierFinal | `0x97702dc376c4479f98a1f48c80b9cc28f45fdce4` | retired |  | `0xbb48c94f61050334dec87060c96990e4d31b18f8` |
| CloakReceiptCheck | `0xeff658f86f796ed5dfad8c3ecbc8210627a80fe5` | retired |  | `0xc8c5fad5b7962bfc2f877a34914cdb3b1a1e11e2` |
| GloamReceiptVerifierFinal | `0x7c9381d7472c271a8c0f5186429a41e5cac9a76a` | retired |  | `0xb9afcbb485d40cfa090e7c71e539c28780d338c1` |
| CloakRouter | `0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7` | legacy | nothing held on Dec 23. The relay still sends its claims, exits and refunds | `0xf9e30f01ef3b385464a2267e928c8deab4de2b1d` |
| CloakRoutePools | `0xcaac86c744c54ed779cfa311e4f399c6f5f8964e` | retired |  | `0x6423cf5ce19899bc54203c063314b53362cff20d` |
| CloakRouterSettings | `0x6395e345ba9ee2a8eeeab3dbc0fb12ef4a8e4ec2` | retired |  | `0x19ba04a17ccd3e3f84760a5c92a850b7bdb73163` |
| CloakQuoter | `0x287d4b6374b6550f120843167ea7cfefe3eeeafb` | retired |  | `0x3e13fca28871ac48ea2ec98f93ca9d0cb916432c` |
| CloakTradeFee | `0x3e78f474124119e8963ef74bf0071d2b41667429` | retired |  | `0xba1ce78df29d74448456a0fe593a64307cece020` |
| otc.tokenList | `0xfc23caeb03c30ea47f655f8a678a9e5a40f82b77` | retired |  | `0x0ac80f5423d50c8d7377bd186c5f466bb123dab1` |
| otc.saleFactory | `0x29f5298695ad46861ea0b032e8368b1440b970c9` | retired |  | `0xe4cf6d5c0b7e730be1c622d586b918a1e5370207` |
| otc.dealLink | `0xd9c2068fd6d50b78cce938ff7ef757094fb62bbe` | retired |  | `0x2d3e96a0353a9b698a0bbb49049bd285999cc8dd` |
| otc.wantedPost | `0xff8c6ba073df924d105c54145744b2f839529ff3` | retired |  | `0xe81d8ac128d2e87823d0917f4c95ca006b46ad3e` |
| CloakBatcher | `0x6f648cb063401484df2ada3025358e22a81b1afa` | legacy | nothing held on Dec 23. The relay still sends its claims, exits and refunds | `0xa0e2346a5b54bb02e1e6d5c1b9b1d3ad1c198a8f` |
| CloakReceive | `0xeba22344f608c6b645517ef867922d09dd25f0e2` | legacy | nothing held on Dec 23. The relay still sends its claims, exits and refunds | `0xb65c7d71a079a7f85696e40c7dc6f4a509023ee6` |
| CloakBids | `0x9c72868153a1c1eac8c88f042887cf06325a8596` | legacy | nothing held on Dec 23. The relay still sends its claims, exits and refunds | `0x2d81166dc3da14b181cd37bdab91406c3f0dce99` |
| CloakBuyback | `0xc860facc4c66b4069d7dc899fb46afd3554f5dcb` | retired |  | `0xd4ad21a5d1e6bb5ec6f9da1d461bef1d2011461d` |
| CloakGovernor | `0xe1b964433bdbee455df0edec8f129f04b9587016` | legacy | nothing held on Dec 23. The relay still sends its claims, exits and refunds | `0x566c8b7b7639664780c5bfb915dd7f11484608cc` |

## Before Dec 12: legacy (5)

| Contract | Address | Why it's still needed | Replaced by |
|---|---|---|---|
| Gloam's old vault | `0x89d3042390204f57b8b4F8949D3c2203E4002164` | Gloam's, not Cloak's. Holds users' HYPE, USDC, $CLOAK and KNTQ (5.63 HYPE on Dec 12) until they move it with Gloam's move router. Gloam decides when it closes | Gloam's post-quantum vault `0x10c4…87e1` |
| CloakLaunchVault (old) | `0x849097aa6081aa9977ceaf30b6d1cd8467b01726` | Holds 10.02 ECASH of users' notes until they move them (CloakVaultMove). Deposit limits go to zero on launch day; withdrawals and moves never stop | the new CloakLaunchVault |
| CloakFactory (Nov 13) | `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12` | Its 4 launches stay listed. New launches use the premium factory (Bob, Dec 12) | CloakFactory (premium launches) |
| CloakConfig | `0xbf9d133d2be0572c9ab94adcdb2d00ac8f0e3080` | The 4 launches' settings and where their trading fees go (moving to CloakBuyback after a 3-day wait, launch step 8c) | CloakConfig (premium launches) |
| CloakV4Hook | `0x0df8E5771Cad0DEb29b7544b3bDe5A993D342a80` | Runs the pools of ECASH and RLY (GLOAK and CCAT have none). The new router approves it, so they keep trading | CloakV4Hook (premium launches) |

## Before Dec 12: retired (17)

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
