#!/bin/sh
# Prüft, baut und veröffentlicht die App über den Branch gh-pages (nur das Ergebnis, kein Quellcode).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
npm run check
npm test
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
npx vite build --mode server --outDir "$tmp/app"
grep -q 'supabase.co' "$tmp/app/index.html" || { echo "Server-Angaben fehlen"; exit 1; }
touch "$tmp/app/.nojekyll"
git fetch -q origin
parent=$(git rev-parse -q --verify refs/remotes/origin/gh-pages || true)
(cd "$tmp/app" && GIT_DIR="$root/.git" GIT_WORK_TREE="$tmp/app" GIT_INDEX_FILE="$tmp/index" git add -A .)
tree=$(GIT_INDEX_FILE="$tmp/index" git write-tree)
commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "Veröffentlichung $(git rev-parse --short HEAD)")
git push -q origin "$commit:refs/heads/gh-pages"
echo "Veröffentlicht: $commit"
