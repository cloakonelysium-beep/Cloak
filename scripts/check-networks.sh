#!/bin/sh
# Is testnet behind mainnet, and is anything in the wrong place? Run before and after every merge (docs/PIPELINE.md).
#   sh scripts/check-networks.sh
# Reads git only. Exits 1 if something needs fixing.
set -u
git fetch -q origin main continuous-innovation || { echo "can't reach origin"; exit 1; }
M=origin/main
T=origin/continuous-innovation
bad=0

behind=$(git rev-list --count "$T..$M")
if [ "$behind" -eq 0 ]; then echo "ok    testnet has all of main"
else
  echo "FIX   testnet is $behind commit(s) behind main. Merge main into continuous-innovation today:"
  git log --oneline "$T..$M" | sed 's/^/        /'
  bad=1
fi

ahead=$(git rev-list --count "$M..$T")
echo "info  testnet is $ahead commit(s) ahead of main (work waiting for testnet checks and Bob's approval)"

# the files that keep the two networks apart must match on both branches
for f in render.yaml apps/web/scripts/vercel-ignore.sh apps/web/api/_net.js docs/NETWORKS.md docs/PIPELINE.md; do
  if [ "$(git show "$M:$f" 2>/dev/null)" = "$(git show "$T:$f" 2>/dev/null)" ]; then echo "ok    $f is the same on both"
  else echo "FIX   $f differs between main and continuous-innovation"; bad=1; fi
done

# mainnet deploy records only change on main (a mainnet deploy is Bob's call); testnet ones only on continuous-innovation
mrec=$(git diff --name-only "$M...$T" -- 'deployments/elysium-mainnet-*')
if [ -z "$mrec" ]; then echo "ok    no mainnet deploy record changed on continuous-innovation"
else echo "CHECK mainnet deploy records changed on continuous-innovation (only with Bob's approval):"; echo "$mrec" | sed 's/^/        /'; fi

exit $bad
