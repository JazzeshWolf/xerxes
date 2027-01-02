#!/usr/bin/env bash
# One command to rebuild both Gate Lab pages from the latest archive.
#   bash analysis/update.sh            -> analysis/out/{lab,ilab}.json and {lab,ilab}.html
# Needs: a clone of JazzeshWolf/xerxes-eod-archive next to this repo (../xerxes-eod-archive),
# Node 22+. Publishing the two .html files to their artifacts is a separate step.
set -euo pipefail
cd "$(dirname "$0")/.."
ARCH="${ARCH:-../xerxes-eod-archive}"
OUT=analysis/out
[ -d "$ARCH/.git" ] || git clone -q --depth 60 https://github.com/JazzeshWolf/xerxes-eod-archive "$ARCH"
git -C "$ARCH" pull -q --ff-only origin main
# the database rebuild and the card history don't depend on each other
(cd "$ARCH" && node scripts/rebuild.mjs >/dev/null 2>&1) & REBUILD=$!
git fetch -q --depth=20000 origin alerts-state
mkdir -p "$OUT"
node analysis/cards.mjs "$OUT/cards.json" . --live
wait "$REBUILD"
node analysis/build.mjs "$ARCH" "$OUT" "$OUT/cards.json" 2>&1 | grep -v -i experimental || true
node analysis/assemble.mjs lab "$OUT/lab.json" "$OUT/lab.html" & LAB=$!
node analysis/assemble.mjs ilab "$OUT/ilab.json" "$OUT/ilab.html"
wait "$LAB"
echo "archive: $(git -C "$ARCH" log --oneline -1)"
