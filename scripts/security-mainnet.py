#!/usr/bin/env python3
"""Rewrites the mainnet groups of apps/web/src/pages/security/data.ts for the post-quantum switch (docs/MAINNET-LAUNCH.md
step 4b, review Q-7), from deployments/elysium-mainnet.json (deploy-baseline-mainnet.mjs) and Gloam's
vendor/gloam/contracts/deployments/pq-plan.json. Each new contract gets a row with its state-changing functions read
from its compiled ABI. Nothing the switch replaces is removed: each old contract is
kept and marked legacy (still working for what was made with it, or still holding money) or retired (nothing uses it),
with what replaced it. The list and the reasons are in docs/MAINNET-CONTRACTS.md. Mainnet only: testnet never uses retired.

    python3 scripts/security-mainnet.py
    python3 scripts/security-mainnet.py --from deployments/elysium-mainnet-baseline.rehearsal.json --out /tmp/data.ts   # a dry run

Run from the repo root after the contracts are built. A second run on the same record changes nothing.
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "apps/web/src/pages/security/data.ts")
arg = lambda k: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None
SRC = arg("--from") or "deployments/elysium-mainnet.json"
OUT = arg("--out") or DATA
D = json.load(open(os.path.join(ROOT, SRC)))
if "REHEARSAL" in (D.get("note") or "") and OUT == DATA:
    sys.exit("refusing to write a rehearsal's addresses into the site: pass --out for a dry run")
PQ = json.load(open(os.path.join(ROOT, "vendor/gloam/contracts/deployments/pq-plan.json")))["networks"]["elysium-mainnet"]

OUTS = {"g": "contracts-gloam/out", "c": "contracts/out", "v4": "contracts-v4/out", "gloam": "vendor/gloam/contracts/out"}


def fns(where, file, name):
    abi = json.load(open(os.path.join(ROOT, OUTS[where], file, name + ".json")))["abi"]
    return [f["name"] for f in abi if f.get("type") == "function" and f.get("stateMutability") not in ("view", "pure")]


OWNER = "The owner wallet."
GUARD = "Its VaultOwnerGuard, controlled by the owner wallet. New tokens and higher caps wait a public 3 days. Lowering a cap is instant. It can never swap a proof checker, and nobody can move a user's funds."


def row(group, name, address, what, control, abi=None, status="pending", note=None):
    return {"group": group, "name": name, "address": address, "what": what, "status": status, "control": control,
            "fns": fns(*abi) if abi else [], "by": None, "note": note, "per": None}


V = PQ["pqVerifiers"]
new = {
    "gloam": [
        row("gloam", "Gloam's post-quantum vault (ShieldPoolPayments)", PQ["pqVault"], "Holds every private balance in HYPE, USDC, $CLOAK and the assets Gloam lists. Every spend is checked with a hash-based post-quantum proof.", "Gloam's VaultOwnerGuard. New assets and higher caps wait a public 3 days. Lowering a cap is instant. Nobody can move a user's funds.", ("gloam", "ShieldPoolPayments.sol", "ShieldPoolPayments"), note="The same vault code Kann audited, checked byte for byte at deploy. Its post-quantum proof checks haven't had an outside review yet."),
        row("gloam", "Gloam's post-quantum vault owner (VaultOwnerGuard)", PQ["pqGuard"], "Owns Gloam's post-quantum vault and forwards only limit and fee changes.", "Gloam.", ("gloam", "VaultOwnerGuard.sol", "VaultOwnerGuard")),
        row("gloam", "Post-quantum deposit check", V["shield"], "Checks deposit proofs for Gloam's post-quantum vault.", "None. Fixed at deploy."),
        row("gloam", "Post-quantum cash out check", V["unshield"], "Checks cash out proofs for Gloam's post-quantum vault.", "None. Fixed at deploy."),
        row("gloam", "Post-quantum send check", V["transfer"], "Checks private send proofs for Gloam's post-quantum vault.", "None. Fixed at deploy."),
        row("gloam", "Move router (GloamVaultMigrate)", PQ["pqRouter"], "Moves a note from Gloam's old vault into its post-quantum vault in one transaction.", "None. Fixed at deploy.", ("gloam", "GloamVaultMigrate.sol", "GloamVaultMigrate")),
        row("gloam", "GloamProofStage", D["proofStage"], "Holds a large proof's parts for one transaction, so a post-quantum spend fits Elysium's transaction size.", "None. Gloam's, the same address on every chain.", ("gloam", "GloamProofStage.sol", "GloamProofStage")),
    ],
    "private": [
        row("private", "CloakLaunchVault", D["CloakLaunchVault"], "Private balances for tokens launched on Cloak, on Gloam's post-quantum proofs. Admits each settled launch of Cloak's launch factories.", GUARD + " The launch pauser can only stop new admissions.", ("g", "CloakLaunchVault.sol", "CloakLaunchVault")),
        row("private", "Launch vault owner (VaultOwnerGuard)", D["CloakLaunchVaultGuard"], "Owns CloakLaunchVault and forwards only limit and fee changes.", OWNER, ("gloam", "VaultOwnerGuard.sol", "VaultOwnerGuard")),
        row("private", "CloakEcosystemVault", D["CloakEcosystemVault"], "Private balances for outside tokens Cloak lists, each after a public 3 days.", GUARD, ("g", "CloakEcosystemVault.sol", "CloakEcosystemVault")),
        row("private", "Ecosystem vault owner (VaultOwnerGuard)", D["CloakEcosystemVaultGuard"], "Owns CloakEcosystemVault and forwards only limit and fee changes.", OWNER, ("gloam", "VaultOwnerGuard.sol", "VaultOwnerGuard")),
        row("private", "CloakVaultMove (launch vault)", D["CloakVaultMove"]["launchVault"], "Moves a note from Cloak's old launch vault into the new one in one transaction. Gloam's move router code, unchanged.", "None. Fixed at deploy.", ("gloam", "GloamVaultMigrate.sol", "GloamVaultMigrate")),
        row("private", "CloakVaultMove (ecosystem vault)", D["CloakVaultMove"]["ecosystemVault"], "Moves a note from Cloak's old ecosystem vault into the new one in one transaction. Gloam's move router code, unchanged.", "None. Fixed at deploy.", ("gloam", "GloamVaultMigrate.sol", "GloamVaultMigrate")),
        row("private", "CloakRouter", D["CloakRouter"], "Every private swap, between Gloam's post-quantum vault and Cloak's vaults. Each swap runs in a one time escrow bound by the user's proof.", "Nobody. What it may trade through is in CloakRouterSettings. Every swap has an exit after a timeout.", ("g", "CloakRouter.sol", "CloakRouter")),
        row("private", "CloakRoutePools", D["CloakRoutePools"], "The router's library for pool swaps.", "None.", ("g", "CloakRoutePools.sol", "CloakRoutePools")),
        row("private", "CloakRouterSettings", D["CloakRouterSettings"], "Which hooks and pool kinds the router may use.", "The owner wallet. Adding one waits 3 days, removing one is instant.", ("g", "CloakRouterSettings.sol", "CloakRouterSettings")),
        row("private", "CloakQuoter", D["CloakQuoter"], "Quotes the router's routes.", "None.", ("g", "CloakQuoter.sol", "CloakQuoter")),
        row("private", "CloakTradeFee", D["CloakTradeFee"], "Cloak's 0.5% on sales out of Cloak's vaults, paid to CloakBuyback.", "The owner wallet. It can only lower the fee at once.", ("g", "CloakTradeFee.sol", "CloakTradeFee")),
        *([row("private", "CloakBuyFee", D["CloakBuyFee"], "Cloak's 0.25% on private swaps out of Gloam's vault, paid to CloakBuyback. The same contract as CloakTradeFee.", "The owner wallet. It can only lower the fee at once.", ("g", "CloakTradeFee.sol", "CloakTradeFee"))] if D.get("CloakBuyFee") else []),
        row("private", "CloakBatcher", D["CloakBatcher"], "Batch orders, filled together each round at a time-weighted price.", "No owner.", ("g", "CloakBatcher.sol", "CloakBatcher")),
        row("private", "CloakBids", D["CloakBids"], "Sealed bids paid from the private balance.", "No owner.", ("g", "CloakBids.sol", "CloakBids")),
        row("private", "CloakReceive", D["CloakReceive"], "Receive addresses anyone can pay, moved into the private balance.", "No owner.", ("g", "CloakReceive.sol", "CloakReceive")),
        row("private", "CloakFundsGate", D["CloakFundsGate"], "Holder proofs for premium bids and gated launches, without showing the balance.", "No owner.", ("g", "CloakFundsGate.sol", "CloakFundsGate"), note="Checked with Gloam's funds circuit on the ceremony's final keys."),
        row("private", "Funds proof checker (GloamFundsVerifierFinal)", D["GloamFundsVerifierFinal"], "Checks holder proofs for CloakFundsGate.", "None. Fixed at deploy.", ("g", "GloamFundsVerifierFinal.sol", "GloamFundsVerifierFinal")),
        row("private", "CloakReceiptCheck", D["CloakReceiptCheck"], "Checks private payment receipts.", "No owner.", ("g", "CloakReceiptCheck.sol", "CloakReceiptCheck")),
        row("private", "Receipt proof checker (GloamReceiptVerifierFinal)", D["GloamReceiptVerifierFinal"], "Checks receipts for CloakReceiptCheck.", "None. Fixed at deploy.", ("g", "GloamReceiptVerifierFinal.sol", "GloamReceiptVerifierFinal")),
    ],
    "launches": [
        row("launches", "CloakFactory (premium launches)", D["CloakFactoryPremium"], "Makes sealed-bid launches with $CLOAK holders' premium bids built in.", "No owner.", ("c", "CloakPremiumFactory.sol", "CloakPremiumFactory")),
        row("launches", "CloakConfig (premium launches)", D["CloakConfigPremium"], "The launch fee, bid caps and treasury for premium launches and drops.", "The owner wallet. Loosening a rule waits 3 days, tightening is instant.", ("c", "CloakConfig.sol", "CloakConfig")),
        row("launches", "CloakV4Hook (premium launches)", D["CloakV4HookPremium"], "Seeds each premium launch's Uniswap v4 pool and looks after it.", "No owner. Its fees are fixed.", ("v4", "CloakV4Hook.sol", "CloakV4Hook")),
        *([row("launches", "CloakV4Hook (Ramses backup)", D["CloakV4HookRamsesBackup"], "Holds the Uniswap v4 pool of a Ramses launch whose Ramses pools couldn't be used.", "No owner. Its fees are fixed.", ("v4", "CloakV4Hook.sol", "CloakV4Hook"))] if D.get("CloakV4HookRamsesBackup") else []),
        row("launches", "CloakPremiumConfig", D["CloakPremiumConfig"], "Premium bids. Holders of 1M $CLOAK bid 15% higher, proved privately.", "The owner wallet. Loosening waits 3 days.", ("c", "CloakPremiumConfig.sol", "CloakPremiumConfig")),
        row("launches", "CloakFactory (Ramses launches)", D["CloakFactoryRamses"], "Makes premium launches whose market is a Ramses pool.", "No owner.", ("c", "CloakPremiumFactory.sol", "CloakPremiumFactory")),
        row("launches", "CloakConfig (Ramses launches)", D["CloakConfigRamses"], "The launch fee, bid caps and treasury for Ramses launches.", "The owner wallet. Loosening a rule waits 3 days, tightening is instant.", ("c", "CloakConfig.sol", "CloakConfig")),
        row("launches", "CloakRamsesSeeder", D["CloakRamsesSeeder"], "Opens each Ramses launch's pool and holds its position.", "No owner.", ("c", "CloakRamsesSeeder.sol", "CloakRamsesSeeder")),
        *[row("launches", f"CloakVestingDeployer ({k} launches)", D[f"CloakVestingDeployer{k}"], "Makes the vesting contract that holds a launch creator's tokens on a schedule.", "The owner wallet, for the one-time GLOAK door only.", ("c", "CloakVesting.sol", "CloakVestingDeployer")) for k in ("Premium", "Ramses") if D.get(f"CloakVestingDeployer{k}")],
    ],
    "drops": [
        row("drops", "CloakDropFactory (premium)", D["CloakDropFactory"], "Makes sealed NFT drops with premium bids.", "No owner.", ("c", "CloakDropPremium.sol", "CloakPremiumDropFactory")),
        row("drops", "CloakEscrowDropFactory (premium)", D["CloakEscrowDropFactory"], "Makes sealed auctions of NFTs that already exist, with premium bids.", "No owner.", ("c", "CloakEscrowDropPremium.sol", "CloakPremiumEscrowDropFactory")),
        *([
            row("drops", "CloakOtcTokenList (OTC)", D["otc"]["tokenList"], "Which tokens OTC may sell. $CLOAK, USDC and KNTQ at launch.", "The owner wallet. Adding a token waits a delay.", ("c", "CloakOtcTokenList.sol", "CloakOtcTokenList")),
            row("drops", "CloakOtcTokenSaleFactory (OTC)", D["otc"]["saleFactory"], "Makes sealed-bid sales of token blocks, with premium bids. 1% fee to the buyback.", "The owner wallet sets the fee. Raising it waits a delay, cutting it is instant.", ("c", "CloakOtcTokenSale.sol", "CloakOtcTokenSaleFactory")),
            row("drops", "CloakDealLink (OTC)", D["otc"]["dealLink"], "Private deals at a set price, by link. 0.5% fee to the buyback.", "The owner wallet sets the fee, as above.", ("c", "CloakDealLink.sol", "CloakDealLink")),
            row("drops", "CloakWantedPost (OTC)", D["otc"]["wantedPost"], "Wanted posts that sellers fill with sealed offers. 0.5% fee to the buyback.", "The owner wallet sets the fee, as above.", ("c", "CloakWantedPost.sol", "CloakWantedPost")),
        ] if D.get("otc") else []),
    ],
    "token": [
        row("token", "CloakBuyback", D["CloakBuyback"], "Takes Cloak's revenue. 40% to the treasury, 60% buys $CLOAK, 75% of which is burned. Capped at 0.1 HYPE a buy and 0.5 a day.", "No owner. The treasury names the keeper. The splits are fixed.", ("g", "CloakBuyback.sol", "CloakBuyback")),
        row("token", "CloakGovernor", D["CloakGovernor"], "Private conviction voting with $CLOAK held privately. Locked $CLOAK keeps the HYPE holder rewards it earns, passed to the lockers.", "A guardian (the owner wallet) can cancel or kill a proposal with a public reason, and lower the cap on what it holds. Settings changes wait 3 days.", ("g", "CloakGovernor.sol", "CloakGovernor")),
    ],
}

# What the switch replaces, mainnet only (testnet clears its old contracts instead). Nothing is deleted, so the switch
# can be undone (Bob, Dec 12). Matched by address, so a rerun is a no-op.
#   legacy:  old, still working for what was made with it or still holding money (docs/MAINNET-CONTRACTS.md says why)
#   retired: old, nothing on Cloak uses it any more, left on chain untouched
low = lambda a: (a or "").lower()
GM = json.load(open(os.path.join(ROOT, "deployments/elysium-mainnet-gloam.json")))
DR = json.load(open(os.path.join(ROOT, "deployments/elysium-mainnet-drops.json")))
V2 = json.load(open(os.path.join(ROOT, "deployments/elysium-mainnet-v2-factory.json")))
legacy = {
    low(PQ["oldVault"]): "Gloam's post-quantum vault (ShieldPoolPayments)",
    low(D["legacy"]["launchVault"]): "CloakLaunchVault",
    low(V2["factory"]): "CloakFactory (premium launches)",
    low(V2["config"]): "CloakConfig (premium launches)",
    low(V2["v4Hook"]): "CloakV4Hook (premium launches)",
}
retired = {
    low(GM["router"]): "CloakRouter",
    low(GM["launchSwapV4"]): "CloakRouter",
    low(GM["batcherV4"]): "CloakBatcher",
    low(GM["bids"]): "CloakBids",
    low(GM["fundsGate"]): "CloakFundsGate",
    low(GM["receiptCheck"]): "CloakReceiptCheck",
    low(GM["fundsVerifier"]): "Funds proof checker (GloamFundsVerifierFinal)",
    low(GM["receiptVerifier"]): "Receipt proof checker (GloamReceiptVerifierFinal)",
    low(GM["tradeFee"]["address"]): "CloakTradeFee",
    # used once more on launch day to set the old launch vault's deposit limits to zero, then only for a revert (Bob)
    low(GM["launchVaultGuard"]): "Launch vault owner (VaultOwnerGuard)",
    low(DR["spotBook"]): None,  # spot selling left the site (Dec), nothing replaced it
    # never used on mainnet (read on chain Dec 12): no deposit, no drop, no vesting
    low(D["legacy"]["ecosystemVault"]): "CloakEcosystemVault",
    low(GM["ecosystemVaultGuard"]): "Ecosystem vault owner (VaultOwnerGuard)",
    low(DR["dropFactory"]): "CloakDropFactory (premium)",
    low(DR["escrowDropFactory"]): "CloakEscrowDropFactory (premium)",
    low(V2["vestingDeployer"]): None,
    # nothing waits at its addresses, and users share their new receive address (Bob, Dec 12)
    low(GM["receive"]): "CloakReceive",
}

# A redeploy of the baseline: everything of the set it replaced (its record is kept in `replaced`) is retired, except the
# two vaults people move their money out of, and the router and governor that still pay out. The vaults before those are
# empty by then (the deploy checks).
def flat(d):
    moves = {f"CloakVaultMove.{k}": v for k, v in d.get("CloakVaultMove", {}).items()}
    otc = {f"otc.{k}": v for k, v in d.get("otc", {}).items() if isinstance(v, str)}
    return {k: v for k, v in {**d, **moves, **otc}.items() if isinstance(v, str) and v.startswith("0x") and len(v) == 42}


if D.get("replaced"):
    was, now = flat(D["replaced"]), flat(D)
    inuse = {low(x) for x in now.values()}
    for k, v in was.items():
        if low(v) in inuse:
            continue
        retired.pop(low(v), None)
        still = k in ("CloakLaunchVault", "CloakEcosystemVault", "CloakRouter", "CloakGovernor")
        (legacy if still else retired)[low(v)] = k if k in now else None
    for k, name in (("launchVault", "CloakLaunchVault"), ("ecosystemVault", "CloakEcosystemVault")):
        retired[low(D["replaced"]["legacy"][k])] = name

# a Ramses launch set replaced on its own (deploy-ramses-mainnet.mjs): no launch was ever made on it
RAMSES = {"CloakFactoryRamses": "CloakFactory (Ramses launches)", "CloakRamsesSeeder": "CloakRamsesSeeder", "CloakV4HookRamsesBackup": "CloakV4Hook (Ramses backup)",
          "CloakConfigRamses": "CloakConfig (Ramses launches)", "CloakVestingDeployerRamses": "CloakVestingDeployer (Ramses launches)"}
for old in D.get("previousRamses", []):
    for k, v in old.items():
        retired[low(v)] = RAMSES[k]

s = open(DATA).read()
a = s.index("export const CONTRACTS: Contract[] = ") + len("export const CONTRACTS: Contract[] = ")
b = s.rindex("]") + 1
arr = json.loads(s[a:b])
fresh = {low(r["address"]) for rs in new.values() for r in rs}
arr = [c for c in arr if c["group"] == "testnet" or low(c["address"]) not in fresh]  # a rerun replaces its own rows
marked = 0
for c in arr:
    if c["group"] == "testnet":
        continue
    k = low(c["address"])
    if k in legacy:
        c["status"], c["replacedBy"] = "legacy", legacy[k]
        marked += 1
    elif k in retired:
        c["status"], c["replacedBy"] = "retired", retired[k]
        marked += 1
        if (c.get("note") or "").startswith("Not open yet"):
            c.pop("note")
out = []
for g in ["gloam", "circuits", "private", "launches", "drops", "token", "outside", "testnet"]:
    rows = new.get(g, [])
    olds = [c for c in arr if c["group"] == g]
    out += rows + [c for c in olds if c["status"] not in ("legacy", "retired")] + [c for c in olds if c["status"] == "legacy"] + [c for c in olds if c["status"] == "retired"]
out += [c for c in arr if c["group"] not in {"gloam", "circuits", "private", "launches", "drops", "token", "outside", "testnet"}]
# Two labels only, pending or audited (Bob, Dec 23). Audited: an outside firm went through the contract and its fixes.
# Shieldara: audit commit d429222, fix commit fa4b354. Phage Security: d429222, fixes rechecked Dec 21. What changed after
# that says so in its note. CloakRouter and its libraries stay pending: their newest code came after both.
AUDITED = ["CloakQuoter", "CloakTradeFee", "CloakBuyFee", "CloakReceive", "CloakFundsGate", "Funds proof checker", "CloakReceiptCheck",
           "Receipt proof checker", "CloakWHYPE", "CloakFactory", "CloakConfig", "CloakV4Hook", "CloakRamsesSeeder", "CloakVestingDeployer", "CloakAuction",
           "CloakToken", "CloakVesting", "CloakDropFactory", "CloakEscrowDropFactory", "CloakDrop", "CloakEscrowDrop",
           "CloakBuyback", "CloakBurner",
           # by Phage Security, fixes rechecked Dec 21 (Bob, Dec 23)
           "CloakLaunchVault", "CloakEcosystemVault", "CloakBids", "CloakRouterSettings", "CloakPremiumConfig",
           "CloakBatcher", "CloakGovernor", "CloakOtcTokenList", "CloakOtcTokenSaleFactory", "CloakDealLink", "CloakWantedPost"]
# audited, then changed again before the deploy: the row says what changed
LAPSE = "Changed after the audit. A queued change now lapses after 14 days."
VAULT = "The audit covers Cloak's code. The vault code underneath is Gloam's."
SINCE = {"CloakGovernor": "Changed after the audit. Each action's account is now a small proxy, and queued rules lapse after 14 days.",
         "CloakOtcTokenList": LAPSE, "CloakOtcTokenSaleFactory": LAPSE, "CloakDealLink": LAPSE, "CloakWantedPost": LAPSE, "CloakPremiumConfig": LAPSE,
         "CloakLaunchVault": VAULT, "CloakEcosystemVault": VAULT}
# not open yet, and their newest code came after the audits
NOT_OPEN = ["CloakFactory (Ramses launches)", "CloakV4Hook (Ramses backup)"]
NEWER = "Trades of several notes and the swap fee came after the audit, so this version is waiting for its own."
for c in out:
    if c["name"] in NOT_OPEN and c["status"] in ("pending", "audited"):
        c["status"], c["note"] = "pending", "Not open yet. Changed after the audit, so this version is waiting for its own."
    elif c["status"] == "pending" and c["group"] in ("private", "launches", "drops", "token") and c["name"].split(" (")[0] in AUDITED:
        c["status"] = "audited"
        c["note"] = SINCE.get(c["name"].split(" (")[0], c["note"])
    if c["status"] == "pending" and c["name"] in ("CloakRouter", "CloakRoutePools"):
        c["note"] = NEWER
open(OUT, "w").write(s[:a] + json.dumps(out, indent=1, ensure_ascii=False) + s[b:])
print(f"{sum(len(r) for r in new.values())} new mainnet rows, {marked} marked legacy or retired, {len(out)} in all. Wrote {os.path.relpath(OUT, ROOT)}")
