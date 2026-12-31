#!/bin/sh
# Puts a built release on dl.maevis.ai and GitHub, then makes it the current one.
#   scripts/publish-release.sh <version> <dir with every built file>
# Needs MAEVIS_DL_TOKEN and GH_TOKEN. Safe to run again: dl.maevis.ai accepts the
# same bytes twice, and nobody sees the release until its last files are up.
set -eu
version=$1 files=$2
root=$(cd "$(dirname "$0")/.." && pwd)
url="${MAEVIS_DL_URL:-https://dl.maevis.ai}"
notes=$("$root/scripts/release-notes.sh" "$version" < "$root/CHANGELOG.md")
cd "$files"

app="maevis-$version-arm64"
# dl.maevis.ai/latest/Maevis.dmg redirects to this name.
cp "$app.dmg" "Maevis_$version.dmg"
set -- "maevis-$version-darwin-arm64.tar.gz" "maevis-$version-linux-arm64.tar.gz" \
  "maevis-$version-linux-x64.tar.gz" "Maevis_$version.dmg" "$app.zip" "$app.zip.blockmap"
sha256sum "$@" > SHA256SUMS
"$root/scripts/dl-upload.sh" "v$version" "$@" SHA256SUMS

gh release view "v$version" >/dev/null 2>&1 ||
  gh release create "v$version" --verify-tag --title "v$version" --notes "$notes"
gh release upload "v$version" "$@" SHA256SUMS --clobber

# From here people see it. The first v2 release starts the list.
code=$(curl -sS -o releases.json -w '%{http_code}' "$url/releases.json")
case "$code" in
  200) ;;
  404) echo '[]' > releases.json ;;
  *) echo "could not read $url/releases.json (HTTP $code)" >&2; exit 1 ;;
esac
node "$root/scripts/release-pointers.ts" --version "$version" --index releases.json \
  --mac-manifest latest-mac.yml --output-dir pointers
echo "v$version" > pointers/latest
"$root/scripts/dl-upload.sh" . pointers/releases.json pointers/latest-mac.yml pointers/latest
