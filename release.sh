#!/bin/bash
# guestFlow release packaging script
# Usage: ./release.sh <release-name>
# Example: ./release.sh guestflow-1.2.0
#
# Produces `<release-name>.tar.gz` plus its SHA-256. The archive is what the in-app updater
# downloads, verifies and installs (specs/hosting/self-update-and-releases.md §3.A rule 7), so its layout is
# a contract: a single top-level directory named after the archive, containing `server/`,
# `client/build/`, `plugins-dist/` and the root `package.json` — no node_modules, no database.
#
# Environment variables:
#   REBUILD_CLIENT=true   Force a fresh `cd client && npm run build` even if `client/dist`
#                          already exists. Default: skip rebuild when artifact present.
#                          The deploy workflow already builds the client before calling this
#                          script — skipping the rebuild here saves time per deploy on the Pi.

set -e

RELEASE_NAME=${1:-guestflow-release}
RELEASE_DIR="$RELEASE_NAME"

echo "Creating release archive: ${RELEASE_NAME}.tar.gz"
echo "Release directory: ${RELEASE_DIR}"

# Clean up any previous release
rm -rf "$RELEASE_DIR" "$RELEASE_NAME.tar.gz" "$RELEASE_NAME.tar.gz.sha256"

# Create release directory structure
mkdir -p "$RELEASE_DIR"

# Compile the React client.
#
# Vite (post-CRA migration) writes to `client/dist` and is
# configured with `build.sourcemap = false` directly in `client/vite.config.js` — no env
# var override required (the security regression H1 spotted in the 2026-06-01 audit is now
# guarded inside the config itself). The deploy workflow still pre-builds the client in its
# dedicated step (`⚛️ Build React client`), so by the time this script runs in CI the
# `client/dist` directory is already present.
#
# Behaviour:
#   - `client/dist` exists + `REBUILD_CLIENT` not set → skip (CI's normal path).
#   - `client/dist` missing OR `REBUILD_CLIENT=true` → run `npm run build`.
if [ -d client/dist ] && [ "$REBUILD_CLIENT" != "true" ]; then
  echo "ℹ client/dist already exists — skipping rebuild (set REBUILD_CLIENT=true to force)"
else
  echo "Building client (vite build)..."
  (cd client && npm run build)
fi

# Copy server: the files Git tracks, never the working directory. A developer's checkout holds
# `server/.env.local` (encryption key, session secret, VAPID private key), the SQLite database with its
# -wal/-shm, `licence.jws`, TLS keys and uploaded photos — none of them tracked, none of them shippable
# (specs/hosting/self-update-and-releases.md rule 42). `check-release-tree.mjs` below refuses the archive if one
# slipped through anyway.
git ls-files server | rsync -a --files-from=- --exclude='node_modules' --exclude='*.log' \
  --exclude='/server/plugins' --exclude='/server/plugin-data' . "$RELEASE_DIR/"

# Copy client build (must be built before running this script).
# The Pi PM2 entry expects the bundle at `current/client/build` (legacy CRA name) so we
# rename `dist` to `build` inside the archive. This keeps the deployed layout backwards
# compatible with the PM2 process file + any caddy/nginx config that references it.
#
# `--mkpath` (GNU rsync ≥ 3.2.3) creates the missing intermediate parent
# `$RELEASE_DIR/client/` on the fly. Without it, rsync only mkdir's the leaf (`build/`) and
# fails because the prior step in this script (line ~46) only created `$RELEASE_DIR/server/`
# — `$RELEASE_DIR/client/` never existed. Regression introduced in the CRA → Vite migration
# (PR #111): the previous CRA path copied `client/build/` directly, so the parent layout
# was created by a different rsync invocation.
#
# The deploy runner (Pi) runs GNU rsync 3.4.1 — `--mkpath` is supported there. Note for
# local dev on macOS: the default `rsync` shipped by Apple is openrsync (BSD fork) which
# does NOT understand `--mkpath`; if you want to test this script locally, install GNU
# rsync via Homebrew (`brew install rsync`) and prepend its path to your shell.
if [ ! -d client/dist ]; then
  echo "Error: client/dist does not exist. Run 'cd client && npm run build' first."
  exit 1
fi
rsync -av --mkpath --exclude '.vite' client/dist/ "$RELEASE_DIR/client/build/"

# Copy root files
cp package.json "$RELEASE_DIR/"

# The plugin packages (specs/plugins/plugins-phase-4-registry.md rule 23, P24): one `<id>-<version>.tgz` per
# plugin, the same package unpacked under `<id>/` (what an installed `bundled` plugin runs from) and
# their SHA256SUMS, itself covered by the release's own checksum. Built here when absent.
if [ ! -f plugins-dist/SHA256SUMS ] || [ "$REBUILD_CLIENT" = "true" ]; then
  echo "Building plugin packages..."
  node scripts/build-plugin-packages.mjs --out plugins-dist --published
fi
cp -R plugins-dist "$RELEASE_DIR/plugins-dist"

# Ship the root `scripts/` directory.
#
# `scripts/bootstrap-vm.sh` is the one-time host migration, and the README tells the operator to run
# it as `~/guestflow/current/scripts/bootstrap-vm.sh` — a path that only exists if the archive
# carries it. Without this, the very script that makes a host self-updatable has to be copied over
# by hand (which is exactly what had to be done for the first 2.0.0 install).
rsync -a --exclude='__pycache__' scripts "$RELEASE_DIR/"

# Refuse the archive if a secret or a runtime file reached the staging tree.
node scripts/check-release-tree.mjs "$RELEASE_DIR"

# Create the archive.
#
# tar.gz rather than zip: the updater refuses any member that is a symlink, an absolute path or a
# `..` traversal, and `tar -tzf` / `tar -tvzf` give it the two listings it checks. `--no-same-owner`
# on extraction keeps the files owned by whoever installs them.
tar -czf "$RELEASE_NAME.tar.gz" "$RELEASE_DIR"

# Publish the checksum next to the archive: the in-app updater refuses to install an archive whose
# SHA-256 does not match the one published in the release (§3.D rule 23).
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$RELEASE_NAME.tar.gz" > "$RELEASE_NAME.tar.gz.sha256"
else
  # macOS ships shasum, not sha256sum. Same output format.
  shasum -a 256 "$RELEASE_NAME.tar.gz" > "$RELEASE_NAME.tar.gz.sha256"
fi

# Cleanup
rm -rf "$RELEASE_DIR"

echo "Release archive created: $RELEASE_NAME.tar.gz"
cat "$RELEASE_NAME.tar.gz.sha256"
