#!/bin/bash
# Create the fix worktree of a slice from origin/<INTEG> with node_modules cloned (APFS copy-on-write, no disk, seconds)
# from the integration worktree. Env: REPO (main checkout), WT (worktrees dir), INTEG (integration branch, default loop/integration),
# INTEG_WT (its worktree, default $WT/gf-loop-integ). Usage: mkwt.sh <slice>
set -e
S="$1"; REPO="${REPO:?}"; WT="${WT:?}"; INTEG="${INTEG:-loop/integration}"; INTEG_WT="${INTEG_WT:-$WT/gf-loop-integ}"
D="$WT/gf-loop-fix-$S"; [ -d "$D" ] && { echo "exists: $D"; exit 0; }
git -C "$REPO" fetch -q origin "$INTEG"
git -C "$REPO" worktree add -q "$D" -b "fix/loop-$S" "origin/$INTEG"
(cd "$D" && node scripts/fetch-plugins.mjs)
for d in . server client server/src/plugins/guest-app/apps/guest server/src/plugins/guest-app/apps/studio control-plane/server control-plane/client; do
  [ -d "$INTEG_WT/$d/node_modules" ] && cp -Rc "$INTEG_WT/$d/node_modules" "$D/$d/node_modules"
done
echo "created: $D (fix/loop-$S)"
