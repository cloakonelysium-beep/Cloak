# Deploy logbook

What each network runs now, and every deploy of Cloak's contracts since the post-quantum baseline, newest first (with
the two contracts from before it that are still in use). Written by `scripts/deploy-log.mjs` from
`deployments/deploy-log.json`: don't edit it by hand. The contracts retired at the baseline are in
`docs/MAINNET-CONTRACTS.md`.

**After a deploy:** the deploy script updates `deployments/elysium-<net>.json`, then
`node scripts/deploy-log.mjs --add <net> "what" "why"` adds the entry. The testnet relay reads the record by itself.
The mainnet relay's values go into `render.yaml` with `node scripts/keeper-env.mjs mainnet --write-render`.

## In use now

| Contract | Testnet (since) | Mainnet (since) |
|---|---|---|
| CloakBatcher | `0x301b2014efb35ee9b4d93209aa17252b0491168c` (Dec 22) | `0xa0e2346a5b54bb02e1e6d5c1b9b1d3ad1c198a8f` (Dec 23) |
| CloakBids | `0x5adc2e175cbac0600747ad083161336e78488866` (Dec 22) | `0x2d81166dc3da14b181cd37bdab91406c3f0dce99` (Dec 23) |
| CloakBurner | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` (Dec 3) | `0x93a79e56efe7e185653c22b6e5966bd2778d48f9` (Dec 3) |
| CloakBuyFee | `0xf341910cfd75a132126e643b1024d7fb350483c9` (Dec 23) | `0xcc3be67c864c4399800c599c6135bdb4134e3dc5` (Dec 23) |
| CloakBuyback | `0x7e12fef3232ec4f86a0624f4c3c73f46666fc8c6` (Dec 22) | `0xd4ad21a5d1e6bb5ec6f9da1d461bef1d2011461d` (Dec 23) |
| CloakConfig | `0xcb6cbf9a7984492a11eedbbdd43eb808c6289595` (Dec 22) |  |
| CloakConfigPremium |  | `0xb720b921ce846cbffc10163f1eb55a83654fa0e9` (Dec 23) |
| CloakConfigRamses |  | `0xd019bb1543db84C7Bc7fD53a93242EE24A3E0e86` (Dec 23) |
| CloakDropFactory | `0x53f48611326542ec52f67d97cecd0aac092d98ba` (Dec 22) | `0x428d88a8e9e5f4585302af00a401018731c436d0` (Dec 23) |
| CloakEcosystemVault | `0x17e0435cde5588b010d7f5811800afebab03225c` (Dec 22) | `0x0d5e6b06d1faa0c078b4322563662856e6358261` (Dec 23) |
| CloakEcosystemVaultGuard | `0x3448f1d4c2fdc652b2c8398f720a193c5c484cc2` (Dec 22) | `0xf4fdbe90e9b5a40073ddbe255f86a69350378ca6` (Dec 23) |
| CloakEscrowDropFactory | `0xfb6a60a5050f708a7a1625a727d91f9c0d6f933a` (Dec 22) | `0xab66ffc629abed69ae767d2048a84b0b499d3119` (Dec 23) |
| CloakFactory | `0x86a19148347b1df97e15240b746f173b3007094f` (Dec 22) | `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12` (Nov 13) |
| CloakFactoryPremium |  | `0x22859119b5cd2b40b4d82de5002739a96800a2b9` (Dec 23) |
| CloakFactoryRamses |  | `0xa281E0E615A54e56cF433BBdFAf068F67E7780f6` (Dec 23) |
| CloakFundsGate | `0x5af01e6200de0ef5e953204409f6859a58b56ecb` (Dec 22) | `0x866f8c90262159e597eb442fba02a36f4da996c9` (Dec 23) |
| CloakGovernor | `0xf80e89f6b626b2f29e84e60172c0d1b8e5b6f1d3` (Dec 22) | `0x566c8b7b7639664780c5bfb915dd7f11484608cc` (Dec 23) |
| CloakLaunchVault | `0x110a43c550049fe3fb3ea43c9c1559060f307d65` (Dec 22) | `0xb26a10ed04513038f5164f7e6079411bfc7cef30` (Dec 23) |
| CloakLaunchVaultGuard | `0x988d108e10efdd5f56eaf2192e25186f27ea3633` (Dec 22) | `0x053dababd59dcd88841e4ab6c944a46bbb97281a` (Dec 23) |
| CloakPremiumConfig | `0xd90df3968f1777c8310d8d2450bb590140452c4e` (Dec 22) | `0xacbe841b66cc5deef1b0dff8777b57782cc6fe8c` (Dec 23) |
| CloakQuoter | `0x8438e50c019840ccbe3831c59fd7bf49c8dc8c54` (Dec 22) | `0x3e13fca28871ac48ea2ec98f93ca9d0cb916432c` (Dec 23) |
| CloakRamsesSeeder |  | `0x98f5808eC091097946200E0EdBF612f037104C2E` (Dec 23) |
| CloakReceiptCheck | `0xb090ce7dcf42e6118d7ae0ef5e104559f732e2bc` (Dec 22) | `0xc8c5fad5b7962bfc2f877a34914cdb3b1a1e11e2` (Dec 23) |
| CloakReceive | `0x3b1c6cea6efc0df33026297e0bc9d5f5233d5cbc` (Dec 22) | `0xb65c7d71a079a7f85696e40c7dc6f4a509023ee6` (Dec 23) |
| CloakRoutePools | `0xe9b6c8760419a0ce6178dcd9b73efee237cfebcb` (Dec 23) | `0x6423cf5ce19899bc54203c063314b53362cff20d` (Dec 23) |
| CloakRouter | `0x6e104863c64e99d3959e956e622bfb4c3655d1f5` (Dec 23) | `0xf9e30f01ef3b385464a2267e928c8deab4de2b1d` (Dec 23) |
| CloakRouterSettings | `0xb777801ad06ca045e06970ef6b24047e4674ae8d` (Dec 22) | `0x19ba04a17ccd3e3f84760a5c92a850b7bdb73163` (Dec 23) |
| CloakTradeFee | `0xc613bee2e7ba81bc7fbfcb6588627020dec58256` (Dec 22) | `0xba1ce78df29d74448456a0fe593a64307cece020` (Dec 23) |
| CloakV4Hook | `0x70Bd68A2141743c6258B18FDfdB7cE8106aCaA80` (Dec 22) |  |
| CloakV4HookPremium |  | `0x7E763b81C51fdA6F68FF0AF18151404a451EAA80` (Dec 23) |
| CloakV4HookRamsesBackup |  | `0x3f98bc9a9E2E01DedB315ec01550a876f7EbeA80` (Dec 23) |
| CloakVaultMove (ecosystemVault) |  | `0x9004dd00eabc1db805823d08ed1bfe638493324e` (Dec 23) |
| CloakVaultMove (launchVault) |  | `0xeb4b6b632eaf9be9324d530b363a124c6d3ab97e` (Dec 23) |
| CloakVestingDeployer | `0x4ff5a120ce5251525d7325fb40a55cfaf0b915cf` (Dec 22) |  |
| CloakVestingDeployerPremium |  | `0x17c2e8c6e0f5fd21f7649dd8c68d8499c7afe0bb` (Dec 23) |
| CloakVestingDeployerRamses |  | `0x3D18e9F3A966DCccb141A21EddC634F2B184eDD6` (Dec 23) |
| GloamFundsVerifierFinal | `0xbff59d4b920d663726a27effd1a248779a894aa3` (Dec 22) | `0xbb48c94f61050334dec87060c96990e4d31b18f8` (Dec 23) |
| GloamReceiptVerifierFinal | `0x238ea06e32289f280c3046b81d3c16650d43e5a6` (Dec 22) | `0xb9afcbb485d40cfa090e7c71e539c28780d338c1` (Dec 23) |
| OTC deal links | `0x906953c61a5066b672dfc6490acc449e4fed229d` (Dec 22) | `0x2d3e96a0353a9b698a0bbb49049bd285999cc8dd` (Dec 23) |
| OTC token list | `0xa9222f1808a7e4048d732433c85d5f219cc743c1` (Dec 22) | `0x0ac80f5423d50c8d7377bd186c5f466bb123dab1` (Dec 23) |
| OTC token sale factory | `0xbb603e786812ea2ec8ecec80331dd55855cf37e0` (Dec 22) | `0xe4cf6d5c0b7e730be1c622d586b918a1e5370207` (Dec 23) |
| OTC wanted posts | `0xd767ea258a5ede4d2fd4002f5b679d80c41948a9` (Dec 22) | `0xe81d8ac128d2e87823d0917f4c95ca006b46ad3e` (Dec 23) |

## Deploys

### Dec 23, 2026, mainnet: A new set of Ramses launch contracts

Settling a launch can be retried when the backup pool refuses. No launch was made on the set it replaces. Ramses launches stay coming soon in the app. 5 contracts.

| Contract | New | Replaced |
|---|---|---|
| CloakFactoryRamses | `0xa281E0E615A54e56cF433BBdFAf068F67E7780f6` | `0xd7b65c1fa664322f9dcc933f686df1a85b6ae159` |
| CloakRamsesSeeder | `0x98f5808eC091097946200E0EdBF612f037104C2E` | `0x2751fb07f1ce0778cbe00ea4f7f4286552037f85` |
| CloakV4HookRamsesBackup | `0x3f98bc9a9E2E01DedB315ec01550a876f7EbeA80` | `0x1d5F1970f93A59A30a39D7B13aA8B30630E7AA80` |
| CloakConfigRamses | `0xd019bb1543db84C7Bc7fD53a93242EE24A3E0e86` | `0xf44cff9c3c1e01835b297930a6c93dbfecf70057` |
| CloakVestingDeployerRamses | `0x3D18e9F3A966DCccb141A21EddC634F2B184eDD6` | `0xe9366d461f305c7d9efb7e76c295ce9fa84b1d92` |

### Dec 23, 2026, mainnet: The whole contract set, with both trade fees

Several notes trade in one swap. Sales out of Cloak's vaults pay 0.5% and private swaps out of Gloam's pay 0.25%, both to the buyback. Balances in the launch vault before it move with one button. 37 contracts.

| Contract | New | Replaced |
|---|---|---|
| CloakLaunchVault | `0xb26a10ed04513038f5164f7e6079411bfc7cef30` | `0xea756fb05bb259c04c9ee596285221f71ac306c2` |
| CloakLaunchVaultGuard | `0x053dababd59dcd88841e4ab6c944a46bbb97281a` | `0x1f22d16d653ed8324f7c276e24fdb81cf39b06db` |
| CloakEcosystemVault | `0x0d5e6b06d1faa0c078b4322563662856e6358261` | `0xab7669eced2876bbbdff906891f73643279e4ada` |
| CloakEcosystemVaultGuard | `0xf4fdbe90e9b5a40073ddbe255f86a69350378ca6` | `0x6cc75be38b99053aa60562fe64bfd1f8bf715b0e` |
| CloakFactoryPremium | `0x22859119b5cd2b40b4d82de5002739a96800a2b9` | `0xf2cdd24f52ec9332b2444dd88729a9514cb9c398` |
| CloakConfigPremium | `0xb720b921ce846cbffc10163f1eb55a83654fa0e9` | `0x0334c4fc6749ca90c5cdd85d2f83338d83431376` |
| CloakV4HookPremium | `0x7E763b81C51fdA6F68FF0AF18151404a451EAA80` | `0xEF1a6351886FC97635442AFa271f574c51F72a80` |
| CloakFactoryRamses | `0xd7b65c1fa664322f9dcc933f686df1a85b6ae159` | `0xe91ab0ca58a4eb88520324f36d6be61f9a9d3773` |
| CloakRamsesSeeder | `0x2751fb07f1ce0778cbe00ea4f7f4286552037f85` | `0xbe1d846afc3302fb19eff7445ff8bb45b4260690` |
| CloakV4HookRamsesBackup | `0x1d5F1970f93A59A30a39D7B13aA8B30630E7AA80` | new |
| CloakConfigRamses | `0xf44cff9c3c1e01835b297930a6c93dbfecf70057` | `0x5bd7f0e30bb8a57533a38533bd362d8c74465453` |
| CloakPremiumConfig | `0xacbe841b66cc5deef1b0dff8777b57782cc6fe8c` | `0x2d125ee28fff53ceed96c8ed3a3d6dd876aad69b` |
| CloakVestingDeployerPremium | `0x17c2e8c6e0f5fd21f7649dd8c68d8499c7afe0bb` | `0xb1c6a28e3c8da11ed25c31f4401d7423ffb1650c` |
| CloakVestingDeployerRamses | `0xe9366d461f305c7d9efb7e76c295ce9fa84b1d92` | `0xc72b6cf94d27e034769a9f311b0dfd117e916fc2` |
| CloakDropFactory | `0x428d88a8e9e5f4585302af00a401018731c436d0` | `0x2a8e7c5e0b7a580948c52f6418a788a8edeb6a8a` |
| CloakEscrowDropFactory | `0xab66ffc629abed69ae767d2048a84b0b499d3119` | `0x8babb8bafdbfa589ba419bc85d034971f5545601` |
| CloakFundsGate | `0x866f8c90262159e597eb442fba02a36f4da996c9` | `0xf4c5064805df42d2df731acd7a948a3873779e36` |
| GloamFundsVerifierFinal | `0xbb48c94f61050334dec87060c96990e4d31b18f8` | `0x97702dc376c4479f98a1f48c80b9cc28f45fdce4` |
| CloakReceiptCheck | `0xc8c5fad5b7962bfc2f877a34914cdb3b1a1e11e2` | `0xeff658f86f796ed5dfad8c3ecbc8210627a80fe5` |
| GloamReceiptVerifierFinal | `0xb9afcbb485d40cfa090e7c71e539c28780d338c1` | `0x7c9381d7472c271a8c0f5186429a41e5cac9a76a` |
| CloakRouter | `0xf9e30f01ef3b385464a2267e928c8deab4de2b1d` | `0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7` |
| CloakRoutePools | `0x6423cf5ce19899bc54203c063314b53362cff20d` | `0xcaac86c744c54ed779cfa311e4f399c6f5f8964e` |
| CloakRouterSettings | `0x19ba04a17ccd3e3f84760a5c92a850b7bdb73163` | `0x6395e345ba9ee2a8eeeab3dbc0fb12ef4a8e4ec2` |
| CloakQuoter | `0x3e13fca28871ac48ea2ec98f93ca9d0cb916432c` | `0x287d4b6374b6550f120843167ea7cfefe3eeeafb` |
| CloakTradeFee | `0xba1ce78df29d74448456a0fe593a64307cece020` | `0x3e78f474124119e8963ef74bf0071d2b41667429` |
| CloakBuyFee | `0xcc3be67c864c4399800c599c6135bdb4134e3dc5` | new |
| CloakBatcher | `0xa0e2346a5b54bb02e1e6d5c1b9b1d3ad1c198a8f` | `0x6f648cb063401484df2ada3025358e22a81b1afa` |
| CloakReceive | `0xb65c7d71a079a7f85696e40c7dc6f4a509023ee6` | `0xeba22344f608c6b645517ef867922d09dd25f0e2` |
| CloakBids | `0x2d81166dc3da14b181cd37bdab91406c3f0dce99` | `0x9c72868153a1c1eac8c88f042887cf06325a8596` |
| CloakBuyback | `0xd4ad21a5d1e6bb5ec6f9da1d461bef1d2011461d` | `0xc860facc4c66b4069d7dc899fb46afd3554f5dcb` |
| CloakGovernor | `0x566c8b7b7639664780c5bfb915dd7f11484608cc` | `0xe1b964433bdbee455df0edec8f129f04b9587016` |
| CloakVaultMove (launchVault) | `0xeb4b6b632eaf9be9324d530b363a124c6d3ab97e` | `0xb7e295d0337cd7c1c82c6ca6972f1c576d37a49d` |
| CloakVaultMove (ecosystemVault) | `0x9004dd00eabc1db805823d08ed1bfe638493324e` | `0x3052c60b298bbe12bccd3814747f6a0b0a4d50c6` |
| OTC token list | `0x0ac80f5423d50c8d7377bd186c5f466bb123dab1` | `0xfc23caeb03c30ea47f655f8a678a9e5a40f82b77` |
| OTC token sale factory | `0xe4cf6d5c0b7e730be1c622d586b918a1e5370207` | `0x29f5298695ad46861ea0b032e8368b1440b970c9` |
| OTC deal links | `0x2d3e96a0353a9b698a0bbb49049bd285999cc8dd` | `0xd9c2068fd6d50b78cce938ff7ef757094fb62bbe` |
| OTC wanted posts | `0xe81d8ac128d2e87823d0917f4c95ca006b46ad3e` | `0xff8c6ba073df924d105c54145744b2f839529ff3` |

### Dec 23, 2026, testnet: CloakRouter and CloakBuyFee

The router takes Cloak's 0.25% on private swaps out of Gloam's vault. The sale fee goes from 0.25% to 0.5% on Dec 26, after its 3 day wait. No other contract changed. 2 contracts.

| Contract | New | Replaced |
|---|---|---|
| CloakRouter | `0x6e104863c64e99d3959e956e622bfb4c3655d1f5` | `0xff1ac5ab81e1f149aa734e0e27e72252a1124502` |
| CloakBuyFee | `0xf341910cfd75a132126e643b1024d7fb350483c9` | new |

### Dec 23, 2026, testnet: CloakRouter and its pools library

The pools library updated. No other contract changed. 2 contracts.

| Contract | New | Replaced |
|---|---|---|
| CloakRouter | `0xff1ac5ab81e1f149aa734e0e27e72252a1124502` | `0xcf8d463ab990edb1f452d59f03f47da5061e2d39` |
| CloakRoutePools | `0xe9b6c8760419a0ce6178dcd9b73efee237cfebcb` | `0x0efdcad4e4f2bb58a2042fbd572c06e6057eebb8` |

### Dec 22, 2026, testnet: everything redeployed with tighter launch and settings limits

Every launch gives its pool at least half the raise, the creator share counts only usable tokens, bidding lasts at most 30 days, and queued changes lapse. 29 contracts.

| Contract | New | Replaced |
|---|---|---|
| CloakLaunchVault | `0x110a43c550049fe3fb3ea43c9c1559060f307d65` | `0x9feb90560dd448d64dbcc845bde41dbf57213ab0` |
| CloakLaunchVaultGuard | `0x988d108e10efdd5f56eaf2192e25186f27ea3633` | `0x8e0f57387c8d64d15dbb82d86f7f2493e1706859` |
| CloakEcosystemVault | `0x17e0435cde5588b010d7f5811800afebab03225c` | `0x5f230dd10e00eae0362ce4d60372e9b105b71975` |
| CloakEcosystemVaultGuard | `0x3448f1d4c2fdc652b2c8398f720a193c5c484cc2` | `0x982a891ca947d6416bbb502525172aeb7ab9e232` |
| CloakFactory | `0x86a19148347b1df97e15240b746f173b3007094f` | `0x6a2b543b394ca74dac99600c8ebb5684871e4692` |
| CloakConfig | `0xcb6cbf9a7984492a11eedbbdd43eb808c6289595` | `0xea96c52cb55938d21dc691af0ca78025d43c873d` |
| CloakV4Hook | `0x70Bd68A2141743c6258B18FDfdB7cE8106aCaA80` | `0x71BF061890c32f7bd296f87863c1255e49a1aa80` |
| CloakVestingDeployer | `0x4ff5a120ce5251525d7325fb40a55cfaf0b915cf` | `0xf58e97d4b1f9d9ce922316376d28f4efc5d4ccfa` |
| CloakPremiumConfig | `0xd90df3968f1777c8310d8d2450bb590140452c4e` | `0xab8af9ac13c209bf52e07d38c97288c42c5c97a7` |
| CloakDropFactory | `0x53f48611326542ec52f67d97cecd0aac092d98ba` | `0xfd1702818c941b9f3fbaefebb6bba7f414c55b84` |
| CloakEscrowDropFactory | `0xfb6a60a5050f708a7a1625a727d91f9c0d6f933a` | `0xfe2bdf469643ad22765fcc785ca778defdc6a094` |
| CloakFundsGate | `0x5af01e6200de0ef5e953204409f6859a58b56ecb` | `0x556a92030fd7b8906e9f351f134fb735e0698423` |
| GloamFundsVerifierFinal | `0xbff59d4b920d663726a27effd1a248779a894aa3` | `0x27670983bef2a1b7265685dfbf3145ef473a1019` |
| CloakReceiptCheck | `0xb090ce7dcf42e6118d7ae0ef5e104559f732e2bc` | `0x6127dad0e60a6bfc8fda71836a1c0705217df899` |
| GloamReceiptVerifierFinal | `0x238ea06e32289f280c3046b81d3c16650d43e5a6` | `0x4cbde09d88ac4d91001ba8d0cf971925971eb0ba` |
| CloakRouter | `0xcf8d463ab990edb1f452d59f03f47da5061e2d39` | `0xcb2636fcb7c9ee2a65174339cfc1f9cee7348a19` |
| CloakRoutePools | `0x0efdcad4e4f2bb58a2042fbd572c06e6057eebb8` | `0x2e390e50b6d267ce1c48a52eb6fcec52a52b01cb` |
| CloakRouterSettings | `0xb777801ad06ca045e06970ef6b24047e4674ae8d` | `0x3c91db11280ebc267a9ec061efab9edd83722d31` |
| CloakQuoter | `0x8438e50c019840ccbe3831c59fd7bf49c8dc8c54` | `0x2c71e7f158175511ac140303477fb50d0e052736` |
| CloakTradeFee | `0xc613bee2e7ba81bc7fbfcb6588627020dec58256` | `0x6123330a8a5484156e1da5013bf548833fbdff6c` |
| CloakBatcher | `0x301b2014efb35ee9b4d93209aa17252b0491168c` | `0xb1cf87cff57136ffe8202a0333dfd557a488a629` |
| CloakReceive | `0x3b1c6cea6efc0df33026297e0bc9d5f5233d5cbc` | `0x03098af800f15b6b9805fabb6c17fb64fcd4d08f` |
| CloakBids | `0x5adc2e175cbac0600747ad083161336e78488866` | `0xd25b8045782b499d3b1aa9ebe4b953c226ffdc32` |
| CloakBuyback | `0x7e12fef3232ec4f86a0624f4c3c73f46666fc8c6` | `0xa942b26751a004e8ce083b7be7fb25fd8c82c1e2` |
| CloakGovernor | `0xf80e89f6b626b2f29e84e60172c0d1b8e5b6f1d3` | `0x10e8fa8459ccd4eafc0f935b02d9a9d5d2ac31bd` |
| OTC token list | `0xa9222f1808a7e4048d732433c85d5f219cc743c1` | `0x6e80bee7387a977cbd8ee09b250c929bd9927205` |
| OTC token sale factory | `0xbb603e786812ea2ec8ecec80331dd55855cf37e0` | `0xeb12715b8ac84e7436b1f32695be002ebf7a2be6` |
| OTC deal links | `0x906953c61a5066b672dfc6490acc449e4fed229d` | `0xba256c46a195fd56d259ac3a43956e797b531540` |
| OTC wanted posts | `0xd767ea258a5ede4d2fd4002f5b679d80c41948a9` | `0xa7adce23b705edaf5d100d8e5ffa563ad512e09a` |

### Dec 22, 2026, testnet: CloakRouter takes several notes in one trade

A balance in many small notes trades at once. 1 contract. The router before it stays for claims of trades made there.

| Contract | New | Replaced |
|---|---|---|
| CloakRouter | `0xcb2636fcb7c9ee2a65174339cfc1f9cee7348a19` | `0x1172b5f9e18a03f40dca9bca5aea875567ec3198` |

### Dec 21, 2026, testnet: everything redeployed with the audit's fixes

Audit rounds 1 to 3, and the governor under the chain's size limit. 29 contracts. Ramses contracts aren't on testnet, because Ramses isn't.

| Contract | New | Replaced |
|---|---|---|
| CloakLaunchVault | `0x9feb90560dd448d64dbcc845bde41dbf57213ab0` | `0xbf261e0811f13dd8216fc1e29ecc2de89c266cc1` |
| CloakLaunchVaultGuard | `0x8e0f57387c8d64d15dbb82d86f7f2493e1706859` | `0x154b127f0138e131194fc4009c35c151d4e78ea1` |
| CloakEcosystemVault | `0x5f230dd10e00eae0362ce4d60372e9b105b71975` | `0x4a584c5718f98b350075b458d621c49cc92b9ded` |
| CloakEcosystemVaultGuard | `0x982a891ca947d6416bbb502525172aeb7ab9e232` | `0x5f9fc26ee7053aab97181094cd1f503c6fbb893d` |
| CloakFactory | `0x6a2b543b394ca74dac99600c8ebb5684871e4692` | `0x7d8f788cdfeab0180410ce03600526619006314a` |
| CloakConfig | `0xea96c52cb55938d21dc691af0ca78025d43c873d` | `0x6cb407dc84fe1b9af402fefd8042f6064aeb8098` |
| CloakV4Hook | `0x71BF061890c32f7bd296f87863c1255e49a1aa80` | `0xee04B45343b7da5212f8e206Fe57A65cDa556a80` |
| CloakVestingDeployer | `0xf58e97d4b1f9d9ce922316376d28f4efc5d4ccfa` | `0x0125c35e9782f7b130bc456b6e14f3084e3a38ec` |
| CloakPremiumConfig | `0xab8af9ac13c209bf52e07d38c97288c42c5c97a7` | `0x9bfc63bdff5223ed1f0b60e356c1f01016c7b7fe` |
| CloakDropFactory | `0xfd1702818c941b9f3fbaefebb6bba7f414c55b84` | `0x7b8234af92bee858348d92b7a1bf612c61d943d9` |
| CloakEscrowDropFactory | `0xfe2bdf469643ad22765fcc785ca778defdc6a094` | `0x81620fb7b74e711ca9042cb4ff0149442f6d0b48` |
| CloakFundsGate | `0x556a92030fd7b8906e9f351f134fb735e0698423` | `0xfa6fc879788f4a447a791f8803b958ac929eb924` |
| GloamFundsVerifierFinal | `0x27670983bef2a1b7265685dfbf3145ef473a1019` | `0x1c6ee646b4ac3f8ff2f2b89d4abd7120188903c6` |
| CloakReceiptCheck | `0x6127dad0e60a6bfc8fda71836a1c0705217df899` | `0x5b0c1155d9d9d8574c8dc9038891c6eb67a01eb0` |
| GloamReceiptVerifierFinal | `0x4cbde09d88ac4d91001ba8d0cf971925971eb0ba` | `0x45ca8fe24fb83f66c8e561df6630d3296ef6f3ac` |
| CloakRouter | `0x1172b5f9e18a03f40dca9bca5aea875567ec3198` | `0xdb273648647d8d42f79d4807ee1751cadb1a9a22` |
| CloakRoutePools | `0x2e390e50b6d267ce1c48a52eb6fcec52a52b01cb` | `0x79c04cc97bbf732c595a70586614149261ad319b` |
| CloakRouterSettings | `0x3c91db11280ebc267a9ec061efab9edd83722d31` | `0x2409e3adadceffe1e9f52555d43799d62179af72` |
| CloakQuoter | `0x2c71e7f158175511ac140303477fb50d0e052736` | `0x4d7eb44e930be7a570ca5c499534ecd36f94bf80` |
| CloakTradeFee | `0x6123330a8a5484156e1da5013bf548833fbdff6c` | `0x4ef34db07a3edeb4d05e819fc74d0e5be439ea9e` |
| CloakBatcher | `0xb1cf87cff57136ffe8202a0333dfd557a488a629` | `0x649d7ce6a1c2d704c1a05c15cd1429c7b6487e6c` |
| CloakReceive | `0x03098af800f15b6b9805fabb6c17fb64fcd4d08f` | `0x0b18720cd4f0a4a7308ae27bf932d3a9be8f30be` |
| CloakBids | `0xd25b8045782b499d3b1aa9ebe4b953c226ffdc32` | `0x03a4563a71a2c2c0397e4183211b8424cc719400` |
| CloakBuyback | `0xa942b26751a004e8ce083b7be7fb25fd8c82c1e2` | `0x6c5ddaee0e48d6386f8517f701e2c51739b84b57` |
| CloakGovernor | `0x10e8fa8459ccd4eafc0f935b02d9a9d5d2ac31bd` | `0x5043997e59ece60402cb4e176bfb885cf68341a8` |
| OTC token list | `0x6e80bee7387a977cbd8ee09b250c929bd9927205` | `0x6c4927ee0fcfcbfb44974888db9a9cbb790d3fbd` |
| OTC token sale factory | `0xeb12715b8ac84e7436b1f32695be002ebf7a2be6` | `0xba6b3518ba4a766668b6d65880e2b20e8f19c102` |
| OTC deal links | `0xba256c46a195fd56d259ac3a43956e797b531540` | `0xc021b387fb87f7a4f5fe7ca6867c63b9b758b133` |
| OTC wanted posts | `0xa7adce23b705edaf5d100d8e5ffa563ad512e09a` | `0x4143da124c840694c5318b0013147a0ae0d1c106` |

### Dec 12, 2026, mainnet: the post-quantum baseline and OTC

The same contracts as testnet, on Gloam's live post-quantum vault. 35 contracts. Kept: $CLOAK and its burner. The contracts before it are in `docs/MAINNET-CONTRACTS.md`.

| Contract | Address |
|---|---|
| CloakLaunchVault | `0xea756fb05bb259c04c9ee596285221f71ac306c2` |
| CloakLaunchVaultGuard | `0x1f22d16d653ed8324f7c276e24fdb81cf39b06db` |
| CloakEcosystemVault | `0xab7669eced2876bbbdff906891f73643279e4ada` |
| CloakEcosystemVaultGuard | `0x6cc75be38b99053aa60562fe64bfd1f8bf715b0e` |
| CloakFactoryPremium | `0xf2cdd24f52ec9332b2444dd88729a9514cb9c398` |
| CloakConfigPremium | `0x0334c4fc6749ca90c5cdd85d2f83338d83431376` |
| CloakV4HookPremium | `0xEF1a6351886FC97635442AFa271f574c51F72a80` |
| CloakFactoryRamses | `0xe91ab0ca58a4eb88520324f36d6be61f9a9d3773` |
| CloakRamsesSeeder | `0xbe1d846afc3302fb19eff7445ff8bb45b4260690` |
| CloakConfigRamses | `0x5bd7f0e30bb8a57533a38533bd362d8c74465453` |
| CloakPremiumConfig | `0x2d125ee28fff53ceed96c8ed3a3d6dd876aad69b` |
| CloakVestingDeployerPremium | `0xb1c6a28e3c8da11ed25c31f4401d7423ffb1650c` |
| CloakVestingDeployerRamses | `0xc72b6cf94d27e034769a9f311b0dfd117e916fc2` |
| CloakDropFactory | `0x2a8e7c5e0b7a580948c52f6418a788a8edeb6a8a` |
| CloakEscrowDropFactory | `0x8babb8bafdbfa589ba419bc85d034971f5545601` |
| CloakFundsGate | `0xf4c5064805df42d2df731acd7a948a3873779e36` |
| GloamFundsVerifierFinal | `0x97702dc376c4479f98a1f48c80b9cc28f45fdce4` |
| CloakReceiptCheck | `0xeff658f86f796ed5dfad8c3ecbc8210627a80fe5` |
| GloamReceiptVerifierFinal | `0x7c9381d7472c271a8c0f5186429a41e5cac9a76a` |
| CloakRouter | `0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7` |
| CloakRoutePools | `0xcaac86c744c54ed779cfa311e4f399c6f5f8964e` |
| CloakRouterSettings | `0x6395e345ba9ee2a8eeeab3dbc0fb12ef4a8e4ec2` |
| CloakQuoter | `0x287d4b6374b6550f120843167ea7cfefe3eeeafb` |
| CloakTradeFee | `0x3e78f474124119e8963ef74bf0071d2b41667429` |
| CloakBatcher | `0x6f648cb063401484df2ada3025358e22a81b1afa` |
| CloakReceive | `0xeba22344f608c6b645517ef867922d09dd25f0e2` |
| CloakBids | `0x9c72868153a1c1eac8c88f042887cf06325a8596` |
| CloakBuyback | `0xc860facc4c66b4069d7dc899fb46afd3554f5dcb` |
| CloakGovernor | `0xe1b964433bdbee455df0edec8f129f04b9587016` |
| CloakVaultMove (launchVault) | `0xb7e295d0337cd7c1c82c6ca6972f1c576d37a49d` |
| CloakVaultMove (ecosystemVault) | `0x3052c60b298bbe12bccd3814747f6a0b0a4d50c6` |
| OTC token list | `0xfc23caeb03c30ea47f655f8a678a9e5a40f82b77` |
| OTC token sale factory | `0x29f5298695ad46861ea0b032e8368b1440b970c9` |
| OTC deal links | `0xd9c2068fd6d50b78cce938ff7ef757094fb62bbe` |
| OTC wanted posts | `0xff8c6ba073df924d105c54145744b2f839529ff3` |

### Dec 11, 2026, testnet: Cloak OTC

Token sales, deal links and wanted posts. 4 contracts.

| Contract | Address |
|---|---|
| OTC token list | `0x6c4927ee0fcfcbfb44974888db9a9cbb790d3fbd` |
| OTC token sale factory | `0xba6b3518ba4a766668b6d65880e2b20e8f19c102` |
| OTC deal links | `0xc021b387fb87f7a4f5fe7ca6867c63b9b758b133` |
| OTC wanted posts | `0x4143da124c840694c5318b0013147a0ae0d1c106` |

### Dec 11, 2026, testnet: the post-quantum baseline

Every Cloak contract new, on Gloam's post-quantum vault. 25 contracts. Kept: the test $CLOAK token and its burner.

| Contract | Address |
|---|---|
| CloakLaunchVault | `0xbf261e0811f13dd8216fc1e29ecc2de89c266cc1` |
| CloakLaunchVaultGuard | `0x154b127f0138e131194fc4009c35c151d4e78ea1` |
| CloakEcosystemVault | `0x4a584c5718f98b350075b458d621c49cc92b9ded` |
| CloakEcosystemVaultGuard | `0x5f9fc26ee7053aab97181094cd1f503c6fbb893d` |
| CloakFactory | `0x7d8f788cdfeab0180410ce03600526619006314a` |
| CloakConfig | `0x6cb407dc84fe1b9af402fefd8042f6064aeb8098` |
| CloakV4Hook | `0xee04B45343b7da5212f8e206Fe57A65cDa556a80` |
| CloakVestingDeployer | `0x0125c35e9782f7b130bc456b6e14f3084e3a38ec` |
| CloakPremiumConfig | `0x9bfc63bdff5223ed1f0b60e356c1f01016c7b7fe` |
| CloakDropFactory | `0x7b8234af92bee858348d92b7a1bf612c61d943d9` |
| CloakEscrowDropFactory | `0x81620fb7b74e711ca9042cb4ff0149442f6d0b48` |
| CloakFundsGate | `0xfa6fc879788f4a447a791f8803b958ac929eb924` |
| GloamFundsVerifierFinal | `0x1c6ee646b4ac3f8ff2f2b89d4abd7120188903c6` |
| CloakReceiptCheck | `0x5b0c1155d9d9d8574c8dc9038891c6eb67a01eb0` |
| GloamReceiptVerifierFinal | `0x45ca8fe24fb83f66c8e561df6630d3296ef6f3ac` |
| CloakRouter | `0xdb273648647d8d42f79d4807ee1751cadb1a9a22` |
| CloakRoutePools | `0x79c04cc97bbf732c595a70586614149261ad319b` |
| CloakRouterSettings | `0x2409e3adadceffe1e9f52555d43799d62179af72` |
| CloakQuoter | `0x4d7eb44e930be7a570ca5c499534ecd36f94bf80` |
| CloakTradeFee | `0x4ef34db07a3edeb4d05e819fc74d0e5be439ea9e` |
| CloakBatcher | `0x649d7ce6a1c2d704c1a05c15cd1429c7b6487e6c` |
| CloakReceive | `0x0b18720cd4f0a4a7308ae27bf932d3a9be8f30be` |
| CloakBids | `0x03a4563a71a2c2c0397e4183211b8424cc719400` |
| CloakBuyback | `0x6c5ddaee0e48d6386f8517f701e2c51739b84b57` |
| CloakGovernor | `0x5043997e59ece60402cb4e176bfb885cf68341a8` |

### Dec 3, 2026, mainnet: CloakBurner

Burns $CLOAK. 1 contract.

| Contract | Address |
|---|---|
| CloakBurner | `0x93a79e56efe7e185653c22b6e5966bd2778d48f9` |

### Dec 3, 2026, testnet: CloakBurner

Burns $CLOAK. 1 contract.

| Contract | Address |
|---|---|
| CloakBurner | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` |

### Nov 13, 2026, mainnet: the first launch factory

Its 4 launches stay listed. New ones use CloakFactoryPremium. 1 contract.

| Contract | Address |
|---|---|
| CloakFactory | `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12` |
