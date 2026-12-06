#!/bin/sh
# Vercel's "Ignored Build Step" (apps/web/vercel.json): exit 0 skips the build, exit 1 builds.
# Work branches don't build previews, and spicenet works with Privy only on oncloak.xyz.
case "$VERCEL_GIT_COMMIT_REF" in claude/*|spicenet) exit 0 ;; esac
cd ../..
# no earlier deployment to compare with (a deployment made by hand, or a branch's first): build. Guessing the last
# commit instead skipped the build whenever that commit was docs only (docs/NETWORKS.md)
[ -z "$VERCEL_GIT_PREVIOUS_SHA" ] && exit 1
PREV="$VERCEL_GIT_PREVIOUS_SHA"
# the previous commit missing from Vercel's clone: build rather than fail
git cat-file -e "$PREV" 2>/dev/null || exit 1
# a redeploy of the commit already live (say, after changing an environment variable): always build
[ "$(git rev-parse "$PREV")" = "$(git rev-parse HEAD)" ] && exit 1
# build only when something the site uses changed
git diff --quiet "$PREV" HEAD -- apps/web packages pnpm-lock.yaml package.json pnpm-workspace.yaml deployments
