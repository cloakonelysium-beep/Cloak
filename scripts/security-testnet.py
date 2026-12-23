#!/usr/bin/env python3
"""Rewrites the testnet group of apps/web/src/pages/security/data.ts from deployments/elysium-testnet.json (Cloak's
post-quantum baseline) and deployments/elysium-testnet-pq.json, with each contract's state-changing functions read from
its compiled ABI. The legacy HYPE vaults are listed as legacy. Run from the repo root after the contracts are built:

    python3 scripts/security-testnet.py
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "apps/web/src/pages/security/data.ts")
D = json.load(open(os.path.join(ROOT, "deployments/elysium-testnet.json")))
PQ = json.load(open(os.path.join(ROOT, "deployments/elysium-testnet-pq.json")))

OUTS = {"g": "contracts-gloam/out", "c": "contracts/out", "v4": "contracts-v4/out", "gloam": "vendor/gloam/contracts/out"}


def fns(where, file, name):
    p = os.path.join(ROOT, OUTS[where], file, name + ".json")
    abi = json.load(open(p))["abi"]
    return [f["name"] for f in abi if f.get("type") == "function" and f.get("stateMutability") not in ("view", "pure")]


GUARD = "Its VaultOwnerGuard, held by the testnet main wallet. Limits and fees change through it. It can never swap a proof checker."
MAIN = "The testnet main wallet."


def row(name, address, what, control, abi=None, status="testing", note=None, replaced=None):
    r = {"group": "testnet", "name": name, "address": address, "what": what, "status": status, "control": control,
         "fns": fns(*abi) if abi else [], "by": None, "note": note, "per": None}
    if replaced:
        r["replacedBy"] = replaced
    return r


def old_router(r):
    one = r.get("why", "").startswith("one note")
    x = row("CloakRouter (one note per trade)" if one else "CloakRouter (before Dec 23)" if "Dec 23" in r.get("why", "") else "CloakRouter (before Dec 22)", r["address"], "An earlier router. Trades made there still claim their leftovers.", "No owner.", ("g", "CloakRouter.sol", "CloakRouter"), "legacy", replaced="CloakRouter")
    if one:
        x["fns"] = [f for f in x["fns"] if f not in ("cancel", "claimMany")]  # added after it
    return x


o = D["otc"]
rows = [
    row("Post-quantum test vault (ShieldPoolPayments)", PQ["pqVault"], "Cloak's copy of Gloam's post-quantum vault, testnet only. Holds HYPE, test USDC, test KNTQ and tCLOAK. Every spend is checked with a hash-based post-quantum proof.", GUARD, ("gloam", "ShieldPoolPayments.sol", "ShieldPoolPayments"), note="Byte for byte Gloam's mainnet post-quantum vault, except its Poseidon hash address."),
    row("Post-quantum test vault owner (VaultOwnerGuard)", PQ["pqGuard"], "Owns the post-quantum test vault and forwards only limit and fee changes.", MAIN, ("gloam", "VaultOwnerGuard.sol", "VaultOwnerGuard")),
    row("Post-quantum proof check (DualProofVerifier)", PQ["dualProofVerifier"], "Checks cash out and private send proofs for the post-quantum test vault and Cloak's launch and ecosystem vaults.", "None. Fixed at deploy.", ("gloam", "DualProofVerifier.sol", "DualProofVerifier")),
    row("Post-quantum deposit check (PQInputCheck)", PQ["pqInputChecks"]["shield"], "Checks deposit proofs for the same three vaults.", "None. Fixed at deploy.", ("gloam", "PQInputCheck.sol", "PQInputCheck")),
    row("Move router (GloamVaultMigrate)", PQ["pqRouter"], "Moves a note from the legacy test vault into the post-quantum test vault in one transaction.", "None. Fixed at deploy.", ("gloam", "GloamVaultMigrate.sol", "GloamVaultMigrate")),
    row("GloamProofStage", PQ["proofStage"], "Holds a large proof's parts for one transaction, so a post-quantum spend fits Elysium's transaction size.", "None. Gloam's, the same address on every chain.", ("gloam", "GloamProofStage.sol", "GloamProofStage")),
    row("CloakLaunchVault", D["CloakLaunchVault"], "Holds launch tokens privately from their first trade. Admits each settled launch of CloakFactory.", GUARD + " New factories and higher caps wait 3 days.", ("g", "CloakLaunchVault.sol", "CloakLaunchVault")),
    row("Launch vault owner (VaultOwnerGuard)", D["CloakLaunchVaultGuard"], "Owns CloakLaunchVault and forwards only limit and fee changes.", MAIN, ("gloam", "VaultOwnerGuard.sol", "VaultOwnerGuard")),
    row("CloakEcosystemVault", D["CloakEcosystemVault"], "Holds outside tokens Cloak approves, each listed after a public 3 days.", GUARD, ("g", "CloakEcosystemVault.sol", "CloakEcosystemVault")),
    row("Ecosystem vault owner (VaultOwnerGuard)", D["CloakEcosystemVaultGuard"], "Owns CloakEcosystemVault and forwards only limit and fee changes.", MAIN, ("gloam", "VaultOwnerGuard.sol", "VaultOwnerGuard")),
    row("CloakFactory", D["CloakFactory"], "Makes sealed-bid launches with $CLOAK holders' premium bids built in.", "No owner.", ("c", "CloakPremiumFactory.sol", "CloakPremiumFactory")),
    row("CloakConfig", D["CloakConfig"], "The launch fee, bid caps and treasury for launches and drops.", "The testnet main wallet. Loosening a rule waits 3 days, tightening is instant.", ("c", "CloakConfig.sol", "CloakConfig")),
    row("CloakV4Hook", D["CloakV4Hook"], "Seeds each launch's Uniswap v4 pool and looks after it.", "No owner. Its fees are fixed.", ("v4", "CloakV4Hook.sol", "CloakV4Hook")),
    row("CloakVestingDeployer", D["CloakVestingDeployer"], "Makes each launch creator's vesting contract.", "No owner.", ("c", "CloakVesting.sol", "CloakVestingDeployer")),
    row("CloakPremiumConfig", D["CloakPremiumConfig"], "Premium bids. Holders of 1M tCLOAK bid 15% higher, proved privately.", "The testnet main wallet. Loosening waits 3 days.", ("c", "CloakPremiumConfig.sol", "CloakPremiumConfig")),
    row("CloakDropFactory", D["CloakDropFactory"], "Makes sealed NFT drops with premium bids.", "No owner.", ("c", "CloakDropPremium.sol", "CloakPremiumDropFactory")),
    row("CloakEscrowDropFactory", D["CloakEscrowDropFactory"], "Makes sealed auctions of NFTs that already exist, with premium bids.", "No owner.", ("c", "CloakEscrowDropPremium.sol", "CloakPremiumEscrowDropFactory")),
    row("CloakRouter", D["CloakRouter"], "Every private swap, between the post-quantum test vault and Cloak's vaults.", "No owner. What it may trade through is in CloakRouterSettings.", ("g", "CloakRouter.sol", "CloakRouter")),
    *[old_router(r) for r in D.get("previousRouters", [])],
    row("CloakRoutePools", D["CloakRoutePools"], "The router's library for pool swaps.", "None.", ("g", "CloakRoutePools.sol", "CloakRoutePools")),
    row("CloakRouterSettings", D["CloakRouterSettings"], "Which hooks and pool kinds the router may use.", "The testnet main wallet. Adding one waits 3 days, removing one is instant.", ("g", "CloakRouterSettings.sol", "CloakRouterSettings")),
    row("CloakQuoter", D["CloakQuoter"], "Quotes the router's routes.", "None.", ("g", "CloakQuoter.sol", "CloakQuoter")),
    row("CloakTradeFee", D["CloakTradeFee"], f"Cloak's {D['tradeFeeBps'] / 100:g}% on sales out of Cloak's vaults, paid to CloakBuyback.", "The testnet main wallet. It can only lower the fee at once.", ("g", "CloakTradeFee.sol", "CloakTradeFee")),
    *([row("CloakBuyFee", D["CloakBuyFee"], "Cloak's 0.25% on private swaps out of the post-quantum test vault, paid to CloakBuyback. The same contract as CloakTradeFee.", "The testnet main wallet. It can only lower the fee at once.", ("g", "CloakTradeFee.sol", "CloakTradeFee"))] if D.get("CloakBuyFee") else []),
    row("CloakBatcher", D["CloakBatcher"], "Batch orders, filled together each round.", "No owner.", ("g", "CloakBatcher.sol", "CloakBatcher")),
    row("CloakReceive", D["CloakReceive"], "Receive addresses anyone can pay, moved into the private balance.", "No owner.", ("g", "CloakReceive.sol", "CloakReceive")),
    row("CloakBids", D["CloakBids"], "Sealed bids paid from the private balance.", "No owner.", ("g", "CloakBids.sol", "CloakBids")),
    row("CloakFundsGate", D["CloakFundsGate"], "Holder proofs for premium bids and gated launches, without showing the balance.", "No owner.", ("g", "CloakFundsGate.sol", "CloakFundsGate"), note="Checked with Gloam's funds circuit on the ceremony's final keys. It never moves money."),
    row("Funds proof checker (GloamFundsVerifierFinal)", D["GloamFundsVerifierFinal"], "Checks holder proofs for CloakFundsGate.", "None. Fixed at deploy.", ("g", "GloamFundsVerifierFinal.sol", "GloamFundsVerifierFinal")),
    row("CloakReceiptCheck", D["CloakReceiptCheck"], "Checks private payment receipts.", "No owner.", ("g", "CloakReceiptCheck.sol", "CloakReceiptCheck")),
    row("Receipt proof checker (GloamReceiptVerifierFinal)", D["GloamReceiptVerifierFinal"], "Checks receipts for CloakReceiptCheck.", "None. Fixed at deploy.", ("g", "GloamReceiptVerifierFinal.sol", "GloamReceiptVerifierFinal")),
    row("CloakGovernor", D["CloakGovernor"], "Private conviction voting with $CLOAK held privately. Lockers earn the HYPE their locked $CLOAK earns.", "A guardian can cancel or kill a proposal with a public reason, and lower the cap on what it holds. Settings change after 3 days.", ("g", "CloakGovernor.sol", "CloakGovernor")),
    row("CloakBuyback", D["CloakBuyback"], "Takes all revenue. 40% to the treasury, 60% buys $CLOAK, 75% of which is burned.", "No owner. The treasury names the keeper. The splits are fixed.", ("g", "CloakBuyback.sol", "CloakBuyback")),
    row("CloakBurner (testnet)", D["CloakBurner"], "Burns the $CLOAK it receives.", "No owner.", ("g", "CloakBurner.sol", "CloakBurner")),
    row("Test $CLOAK", D["cloak"], "tCLOAK, a faucet token standing in for $CLOAK on testnet.", "None.", None, status="outside"),
    row("CloakOtcTokenList", o["tokenList"], "The tokens Cloak OTC takes.", "The testnet main wallet.", ("c", "CloakOtcTokenList.sol", "CloakOtcTokenList")),
    row("CloakOtcTokenSaleFactory", o["saleFactory"], "Sealed auctions of token blocks.", "Fees only, by the testnet main wallet.", ("c", "CloakOtcTokenSale.sol", "CloakOtcTokenSaleFactory")),
    row("CloakDealLink", o["dealLink"], "Private deals between two parties by link.", "Fees only, by the testnet main wallet.", ("c", "CloakDealLink.sol", "CloakDealLink")),
    row("CloakWantedPost", o["wantedPost"], "Wanted posts answered with an offer.", "Fees only, by the testnet main wallet.", ("c", "CloakWantedPost.sol", "CloakWantedPost")),
    row("HYPE pool v1", D["legacy"]["hypePoolV1"], "The first testnet HYPE pool. Open for withdrawals to a receive address only.", "Nothing new goes in.", None, status="legacy", replaced="Post-quantum test vault"),
    row("Test vault (v2)", D["legacy"]["testVault"], "The testnet vault before the post-quantum one. Its HYPE moves into the post-quantum test vault through the move router.", "Its VaultOwnerGuard. Nothing new goes in.", None, status="legacy", replaced="Post-quantum test vault"),
]

s = open(DATA).read()
a = s.index("export const CONTRACTS: Contract[] = ") + len("export const CONTRACTS: Contract[] = ")
b = s.rindex("]") + 1
arr = json.loads(s[a:b])
# keep what isn't testnet; Ramses' two (planned for mainnet, not on testnet) keep their place under their baseline name
kept = [c for c in arr if c["group"] != "testnet" or "Ramses" in c["name"]]
for c in kept:
    if c["name"] == "CloakPremiumFactory (Ramses launches)":
        c["name"] = "CloakFactory (Ramses launches)"
first_testnet = next((i for i, c in enumerate(kept) if c["group"] == "testnet"), len(kept))
out = kept[:first_testnet] + rows + kept[first_testnet:]
open(DATA, "w").write(s[:a] + json.dumps(out, indent=1, ensure_ascii=False) + s[b:])
print(f"{len(rows)} testnet rows written, {len(out)} in all")
