# Undoing the mainnet switch

How to put mainnet back exactly as it was before the post-quantum switch, if the switch has to be undone. Written
before the switch (Dec 12), from what was read on chain and in the repo then. `docs/MAINNET-LAUNCH.md` has the switch
itself, and its "If it goes wrong" table says when undoing is still possible.

## The state before the switch

**Code.** `main` as it was: commit `4d8506b8a1e2ad7ec18b7d8ff052e927878ba2c3` (Dec 11). It stays in `main`'s history
after the merge. (A tag couldn't be pushed from Claude's session; Bob can add one with
`git tag pre-pq-switch 4d8506b && git push origin pre-pq-switch`.) That
commit holds today's site, today's keeper and today's keeper values (`render.yaml`). At the same moment
`continuous-innovation` was `8f8eea7` and `postquantum` was `0053426` and later.

**Chain.** `deployments/elysium-mainnet-pre-switch.json`, read at block 23,257,375 by `e2e-gloam/mainnet-snapshot.mjs`:
- the old launch vault's deposit limits: 1e27 per deposit and 1e29 in all for each of the 4 launch tokens (ECASH,
  GLOAK, RLY, CCAT), zero for HYPE, USDC, KNTQ and $CLOAK. It holds 10.02 ECASH;
- the old ecosystem vault's deposit limits: all zero (it never took a deposit);
- CloakConfig's fee recipient: the treasury `0xBB5D…936b`, owner the owner wallet;
- the 4 launches, settled. ECASH and RLY have pools, GLOAK and CCAT don't.

Run the snapshot again just before the switch, so the record is that day's:

```bash
NODE_USE_ENV_PROXY=1 node e2e-gloam/mainnet-snapshot.mjs --write
```

**Render (mainnet keeper).** Today's values are `render.yaml` at `4d8506b`, plus two dashboard secrets
(`KEEPER_PK`, `RPC_BACKUP`). The switch adds 7 keys that aren't there today: `GLOAM_ROUTERS`, `GLOAM_EXTRA_VAULTS`,
`GLOAM_PARTNER_VAULT`, `PREMIUM_LAUNCH_FACTORY`, `RAMSES_LAUNCH_FACTORY`, `PREMIUM_DROP_FACTORY`,
`PREMIUM_ESCROW_DROP_FACTORY`, and the secret `GLOAM_API_KEY`. Today's keeper reads one of them (`GLOAM_ROUTERS`).
**Before the merge, Bob copies the mainnet keeper's Environment page (names and values, never the secrets) into a
private note,** in case something was set by hand.

**Vercel (`cloak` project).** No setting changes with the switch. Its production branch stays `main`.

## Undoing it

Only while the old vaults still take deposits, that is before launch step 8. After step 8, raising their limits again
waits 3 days in public, so we fix forward instead. **Do step 8 only after Bob's own tests on the live site pass.**

1. **Switch the relay off.** In Render, `cloak-mainnet-keeper`: unset `GLOAM_MEMO`, save. Users send from their own
   wallets meanwhile. (Today's keeper doesn't have the relay's later fixes.)
2. **Revert the one merge on `main`:**

   ```bash
   git checkout main && git pull && git revert -m 1 <the merge commit> && git push origin main
   ```

   Vercel rebuilds today's site and Render resyncs `render.yaml` and redeploys today's keeper.
3. **In Render, delete the 7 keys the switch added** (listed above). The Blueprint doesn't delete keys that left the
   file, and today's keeper would read the new `GLOAM_ROUTERS`. Check every other value against `render.yaml` at
   `pre-pq-switch` and the private note, then redeploy. Set `GLOAM_MEMO` back as it was to switch the relay on.
4. **Check:** the keeper's `/health` shows commit `4d8506b`, the site's Portfolio, Trade and a launch page work, and
   the snapshot matches `elysium-mainnet-pre-switch.json` (`mainnet-snapshot.mjs` without `--write`).
5. **If step 8c already ran** (CloakConfig's fee recipient queued to the buyback): cancel the queued change, or queue
   the treasury back (3 days).

Nothing on chain needs undoing before step 8: the new contracts sit unused, every old contract still works, and money
anyone put into the new vaults stays theirs. The site's old build can't see it, so the SDK or the new build's move
card takes it out.
