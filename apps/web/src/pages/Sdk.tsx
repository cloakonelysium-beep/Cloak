import { useState } from "react";
import { Link } from "../router";
import { GITHUB } from "../ui";
import { CHAIN_ID } from "../config";

const EX: Record<string, string> = {
  Launchpad: `import { Cloak, deploymentFor } from "@cloakely/sdk";

// wired from the deployment record: new launches are premium where the network has them
const cloak = Cloak.forNetwork(publicClient, walletClient, deploymentFor(chainId));

// a sealed-bid launch with liquidity locked at the clearing price
const { auction, token } = await cloak.createLaunch({
  name: "Shade", symbol: "SHADE",
  saleSupply: 1_000_000n * 10n ** 18n,
  minPrice: 10n ** 12n, tickSize: 10n ** 12n, numTicks: 100,
  commitEnd, revealEnd,
  lpBps: 5000, lpLockUntil: "burn",
});`,
  Bidder: `// sealed + timelock-encrypted to the drand round after bidding closes.
// The deposit is rounded up to a bucket so it doesn't reveal the bid.
const bid = await cloak.bid(auction, {
  maxPrice: parseEther("0.00002"),
  quantity: parseEther("10000"),
});

// later: anyone can reveal, settle and push claims
await cloak.revealAll(auction);
await cloak.settle(auction);
await cloak.claimAll(auction);`,
  "Private trading": `import { GloamPrivate, deployments, gloamRelaySubmitter, privateConfigFor, provingFor } from "@cloakely/sdk";

const d = deployments[${CHAIN_ID}];
// one signature opens every vault the network has: the same account on every device
const priv = await GloamPrivate.unlock(walletClient, {
  ...privateConfigFor(d), publicClient, chainId: ${CHAIN_ID},
  provers: provingFor(d), submit: gloamRelaySubmitter(KEEPER_URL),
});
await priv.loadMarkets();

await priv.shieldHype(walletClient, parseEther("1"));      // the one public step
await priv.buy(token, parseEther("0.25"));                 // instant, wallet never shows up
await priv.batch(token, "buy", parseEther("0.37"));        // batch: size hidden too
await priv.send(token, "cloak:gloamr2.…", parseEther("100")); // private transfer to a gloamr2 address (a retired gloamr1 still receives)
await priv.unshieldHype(freshAddress, parseEther("0.5"));  // back to a wallet`,
  "Payment links": `import { GloamPrivate, buildClaimLink, gloamLinkAddress, gloamLinkKeys, newLinkSecret, openGloamLinkKeys, parseClaimLink } from "@cloakely/sdk";

// send: fund a throwaway private account and put its secret in the link
const secret = newLinkSecret();
const tx = await priv.send(WHYPE, gloamLinkAddress(await gloamLinkKeys(secret, "elysium")), parseEther("0.1"));
const url = buildClaimLink({ secret, block, token: "HYPE", amount: "0.1", locked: true, hint: "Our chain?" });

// claim: open the link's account and move everything out, no gas needed
const l = parseClaimLink(url);
const link = new GloamPrivate({ ...config, spendReceived: true }, await openGloamLinkKeys(l, "Elysium"));
await link.loadMarkets();
await link.sweep(WHYPE, "0xFreshWallet…");                 // or a cloak: address to stay private`,
  Contracts: `// From Solidity: launch through the network's launch factory, with the project as creator.
// FACTORY is the network's launch factory (deploymentFor(chainId).factory), whose launches take $CLOAK holders'
// premium bids.
CloakAuction.Params memory p = CloakAuction.Params({
  creator: project, saleSupply: 1_000_000e18, lpReserve: 500_000e18, // the pool's 50% of the sale
  minPrice: 1e12, tickSize: 1e12, numTicks: 100,
  commitEnd: uint64(block.timestamp + 1 days), revealEnd: uint64(block.timestamp + 1 days + 1 hours),
  lpBps: 5000, noRevealPenaltyBps: 2000, lpLockUntil: 0, tlockRound: round
});
// creator share: up to 20% of the sale, its pool and the share together, vesting over at least 30 days (here: none)
(address auction, address token) = CloakFactory(FACTORY).createLaunch("Shade", "SHADE", 0, 0, p, uri);`,
};

const API: [string, [string, string][]][] = [
  ["Cloak · launches", [
    ["createLaunch(params)", "Deploy a token and its sealed-bid auction, premium where the network has it, into a Uniswap v4 pool or, with { ramses: true }, a Ramses pool. Returns { auction, token }."],
    ["bid(auction, { maxPrice, quantity, deposit? })", "Seal and commit a bid (tlock-encrypted, bucketed deposit). Returns the bid secret."],
    ["revealAll(auction)", "Decrypt every sealed bid whose drand round has passed and reveal them in batches."],
    ["settle(auction) · claimAll(auction)", "Compute the clearing price and seed the pool, then push tokens and refunds to bidders."],
    ["payOut(auction)", "Pull a settled launch's money out: the creator's proceeds, and the launch fee to the treasury."],
    ["getAuction · demandCurve · bidsOf · listLaunches", "Read state: phase, clearing price, the revealed demand per price level, a bidder's bids."],
  ]],
  ["GloamPrivate · private balances", [
    ["GloamPrivate.unlock(wallet, config)", "Open the private account from one EIP-712 signature bound to this chain only, on every vault: the main vault (Gloam's, on mainnet) and Cloak's own. The same wallet always restores it."],
    ["claimPrivately(wallet, auction, bidId)", "Claim a won sealed bid to the wallet and shield it, so what you do with the tokens next can't be linked to the bid."],
    ["bidPrivately(auction, …) · finishPrivateBids(auction)", "A sealed bid paid from the private balance, and its tokens and refund back into it once the launch settles."],
    ["shieldHype · shieldToken(wallet, …, amount)", "Public HYPE or a token → a private note."],
    ["buy · sell(token, amount)", "Instant private swap through the token's own pool (Uniswap v4 or Ramses), submitted by the relayer."],
    ["trade(tokenIn, tokenOut, amount) · tradePlan(…)", "Any two markets in one private swap, through HYPE (USDC to a launch token, say). It goes in parts when no single note holds the amount (Gloam spends one note per trade and never merges notes) or the output is over a vault's per-deposit cap. tradePlan shows how many first, tradePlanWhy says why."],
    ["depositCaps(token)", "A vault's caps right now: the most one deposit can be, and the room left. Shields, trades and bids split to fit them automatically."],
    ["receiveAddress(n) · collectReceived()", "A normal address anyone can pay (a wallet, an exchange, a bridge), and moving what arrived into the private balance."],
    ["batch(token, side, amount)", "Split into standard sizes and place sealed orders in the current round."],
    ["send(token, cloakAddress, amount)", "Private transfer inside the vault. No sender, recipient or amount on-chain."],
    ["unshieldHype · unshieldToken(…, to, amount) · planSplitWithdraw", "Withdraw to any address, at once or in pieces over time."],
    ["balance(pool) · address() · roundInfo()", "Your private balance, your cloak: address, and the batch round clock."],
  ]],
  ["Payment links", [
    ["newLinkSecret() · gloamLinkKeys(secret, passcode?) · gloamLinkAddress(keys)", "A link's throwaway private account: send to its address, and whoever has the secret (and passcode) controls it."],
    ["buildClaimLink({ secret, block, token, amount, message, locked, hint, shares }) · parseClaimLink(url)", "The claim link and back. Everything sits after the #, so servers never see it."],
    ["priv.sweep(token, to, onStatus?, { one? })", "Empty a balance in one relayed call to a cloak: or 0x address (no gas needed). `one` takes a single share of a split link."],
    ["buildRequestLink({ to, token, amount?, note?, name? }) · parseRequestLink(url)", "A link that asks to be paid HYPE, USDC, $CLOAK or KNTQ, to a cloak: or 0x address."],
  ]],
  ["Helpers", [
    ["provingFor(deployment) · gloamHolderProver(\"funds\")", "Provers for the network's vaults (post-quantum where they are) and Gloam's holder circuits (final keys, from jsDelivr at Gloam's pinned commit, hash-checked), running on the user's device."],
    ["gloamRelaySubmitter(url) · walletCoreSubmitter(…)", "How private calls are submitted: via Cloak's relay (private), or from the user's own wallet, which writes a proof too big for one transaction in parts first."],
    ["sealBid · unsealBid · drandRoundAt", "drand timelock primitives used by sealed bids."],
    ["relayQuote · relayStatus", "Bridge into Elysium through Relay, from 20 chains or an exchange, to a receive address."],
    ["standardSizesFor(amount, notes, max) · budgetBuckets(cost)", "Standard sizes for batches, and deposit buckets for bids."],
  ]],
];

export function Sdk() {
  const [tab, setTab] = useState("Launchpad");
  const [copied, setCopied] = useState(false);
  return (
    <>
      <main>
        <section className="wrap" style={{ paddingTop: 12 }}>
          <div className="deep dev" style={{ alignItems: "start" }}>
            <div>
              <div className="eyebrow" style={{ color: "var(--deep-soft)" }}>@cloakely/sdk</div>
              <h1 className="display-2" style={{ marginTop: 14 }}>Sealed launches and private trading, in one package</h1>
              <p className="lede" style={{ marginTop: 18 }}>
                Give any Elysium launchpad fair launches with locked liquidity, and give its users private balances, swaps, batches and sends. It's TypeScript on viem, with proofs made in the browser.
              </p>
              <div className="hero-actions">
                <a href={`${GITHUB}/tree/main/packages/sdk`} target="_blank" rel="noreferrer" className="btn btn-primary">View on GitHub</a>
                <Link to="/docs#sdk" className="arrow" style={{ color: "var(--on-deep)" }}>Read the docs</Link>
              </div>
            </div>
            <div>
              <div className="code">
                <div className="code-head">
                  <span>@cloakely/sdk · packages/sdk · TypeScript</span>
                  <button className="copy" onClick={() => { navigator.clipboard?.writeText(EX[tab]).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy"}</button>
                </div>
                <div style={{ display: "flex", gap: 4, padding: "10px 12px 0", flexWrap: "wrap" }}>
                  {Object.keys(EX).map((k) => (
                    <button key={k} className="copy" style={{ padding: "6px 10px", borderRadius: 999, background: tab === k ? "var(--deep-line)" : "transparent", color: tab === k ? "var(--on-deep)" : undefined }} onClick={() => setTab(k)}>{k}</button>
                  ))}
                </div>
                <pre>{EX[tab]}</pre>
              </div>
              <p className="xs" style={{ color: "var(--deep-soft)", marginTop: 12 }}>Install it with <code>npm install @cloakely/sdk viem</code>. It's on <a href="https://www.npmjs.com/package/@cloakely/sdk" target="_blank" rel="noreferrer">npm</a>, published with provenance from this repo. Addresses come built in: <code>deploymentFor({CHAIN_ID})</code>.</p>
            </div>
          </div>
        </section>

        <section className="wrap section-sm">
          <div className="pillars" style={{ paddingTop: 0 }}>
            <div className="pillar"><div className="eyebrow">Launchpads</div><h3>Fair-launch mode in one call</h3><p>Call <code>createLaunch</code> from your backend, or <code>CloakFactory.createLaunch</code> from your contracts with the project as creator.</p></div>
            <div className="pillar"><div className="eyebrow">Wallets & apps</div><h3>Private balances for users</h3><p>Unlock with one signature, then shield, swap, batch, send and withdraw. Proofs stay on the device.</p></div>
            <div className="pillar"><div className="eyebrow">Operators</div><h3>Run a keeper</h3><p>Reveal bids, settle launches and rounds, and relay private transactions. It's permissionless, and several keepers can run at once.</p></div>
          </div>
        </section>

        <section className="wrap section">
          <h2 className="display-2">API</h2>
          <div style={{ display: "grid", gap: 36, marginTop: 30 }}>
            {API.map(([g, rows]) => (
              <div key={g}>
                <div className="eyebrow" style={{ marginBottom: 10 }}>{g}</div>
                <div className="card" style={{ padding: 0, overflow: "hidden" }}>
                  {rows.map(([sig, desc], i) => (
                    <div key={sig} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.3fr)", gap: 20, padding: "16px 22px", borderTop: i ? "1px solid var(--line)" : undefined }}>
                      <code className="mono small" style={{ wordBreak: "break-word" }}>{sig}</code>
                      <span className="small soft">{desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </>
  );
}
