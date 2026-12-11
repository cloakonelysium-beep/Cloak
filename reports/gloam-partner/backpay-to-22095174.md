# Gloam partner report: backpay-to-22095174

Blocks 6038202 to 22095174 on Elysium (99901). Made by `node scripts/gloam-partner-report.mjs` with the same arguments;
anyone can run it against any Elysium RPC and get the same rows. The rule and the addresses are in
`deployments/elysium-mainnet-partner.json`. Fees are the vault's own `WithdrawFee` records.

## Cloak's withdrawals

| Asset | Withdrawals | Amount | Gloam's fee | Cloak's half |
|---|---|---|---|---|
| HYPE | 52 | 52.794662451142030188 | 0.263973312255710147 | **0.131986656127855069** |
| USDC | 9 | 7.689961 | 0.038447 | **0.019222** |
| KNTQ | 1 | 5.117885002749246589 | 0.025589425013746232 | **0.012794712506873116** |

Paid in the asset each fee was taken in. Every row, with its transaction, is in the CSV next to this file.

**Pay Cloak's half to Cloak's Gloam address on Elysium:**

`gloamr1.MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEnRp8IEoUV8We-HMgRTUlxz1v4J-xD9-KVbO0ISFCKQy1u533xbH5vwt7eeAbpZsFwHVSacmMjtuLpXjGpo2drQ`

## For context: other withdrawals in the same blocks (not counted)

| Asset | Withdrawals | Amount | Gloam's fee |
|---|---|---|---|
| USDC | 1 | 4.16508 | 0.020825 |
| HYPE | 68 | 138.931982 | 0.69465991 |

Not counted: a Cloak user who builds and sends a withdrawal from their own wallet, outside Cloak's keeper and
contracts. It looks like anyone else's on chain.
