Adds Cloak's TVL adapter (`projects/cloak/index.js`). The fees and volume adapters are in a separate pull request in dimension-adapters: the pull request from `cloakonelysium-beep:cloak` in DefiLlama/dimension-adapters (https://github.com/cloakonelysium-beep/dimension-adapters/tree/cloak)

##### Name (to be shown on DefiLlama):
Cloak

##### Twitter Link:
https://x.com/cloakonelysium

##### List of audit links if any:
Cloak's own contracts are reviewed internally, and an outside audit is next. The shielded vault Cloak runs on is Gloam's, audited by Kann Audits (listed at https://oncloak.xyz/security).

##### Website Link:
https://oncloak.xyz

##### Logo (High resolution, will be shown with rounded borders):
https://oncloak.xyz/brand/cloak-mark.svg

##### Current TVL:
Close to $0 today. Cloak's vaults hold launch tokens, and DefiLlama has no price for them yet.

##### Treasury Addresses (if the protocol has treasury)
-

##### Chain:
Elysium

##### Coingecko ID (so your TVL can appear on Coingecko, leave empty if not listed):

##### Coinmarketcap ID (so your TVL can appear on Coinmarketcap, leave empty if not listed):

##### Short Description (to be shown on DefiLlama):
Private token launches and NFT sales on Elysium, using sealed-bid auctions with one fair clearing price. Trading after launch is private, through shielded vaults.

##### Token address and ticker if any:
CLOAK, 0x5Ded55d1B995088658fd9Cd7C4df7d7005a8d877 (Elysium)

##### Category (full list at https://defillama.com/categories) *Please choose only one:
Launchpad

##### Oracle Provider(s):
None

##### Implementation Details:
No oracle. Auctions set their own clearing price from sealed bids.

##### Documentation/Proof:
https://github.com/cloakonelysium-beep/Cloak/blob/main/docs/RULES.md

##### forkedFrom (Does your project originate from another project):
None. Built on Gloam's shielded vault, so please set Gloam as a related protocol.

##### methodology (what is being counted as tvl, how is tvl being calculated):
The tokens held in Cloak's two shielded vaults on Elysium, the launch vault (found from its LaunchAdmitted events) and the ecosystem vault (found from its TokenListed events). Users' HYPE and USDC sit in Gloam's main vault, which is counted on Gloam's page, so it isn't counted here. $CLOAK in Cloak's vaults counts as staking. Launch pool liquidity is held by Uniswap v4 and isn't counted.

##### Github org/user (Optional, if your code is open source, we can track activity):
cloakonelysium-beep

##### Does this project have a referral program?
No
