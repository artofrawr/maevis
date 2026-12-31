#!/bin/sh
# Builds a release on this Mac instead of GitHub's machines, and publishes it.
#   git tag v0.3.0 && scripts/release-local.sh 0.3.0
# A version such as 0.3.0-preview.20270101.1 builds and checks the same files without
# publishing them. Run it again after a failure: finished files are kept.
# See docs/operations/release.md for what this Mac needs.
set -eu
version=${1:?usage: scripts/release-local.sh <version>}
root=$(cd "$(dirname "$0")/.." && pwd)
tag="v$version"
case "$version" in
  *-preview.*) publish=false ;;
  *[!0-9.]*) echo "$version is not X.Y.Z or a preview" >&2; exit 1 ;;
  *) publish=true ;;
esac

commit=$(git -C "$root" rev-parse --verify --quiet "refs/tags/$tag^{commit}") ||
  { echo "tag the commit first: git tag $tag" >&2; exit 1; }
work="$HOME/Library/Caches/maevis-release/$version"
out="$work/out" src="$work/src" logs="$work/logs"
mkdir -p "$out" "$logs"
if [ "$(cat "$work/commit" 2>/dev/null || echo "$commit")" != "$commit" ]; then
  echo "$tag moved since $work was built. Delete that folder to start over." >&2; exit 1
fi
echo "$commit" > "$work/commit"

# Everything that can stop a release is checked before the long build.
export MAEVIS_NOTARY_KEYCHAIN_PROFILE=maevis APPLE_KEYCHAIN_PROFILE=maevis
export MAEVIS_DESKTOP_UPDATE_URL=https://dl.maevis.ai GH_REPO=artofrawr/maevis
MAEVIS_CLI_MAC_SIGN_IDENTITY=$(security find-identity -v -p codesigning |
  sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)
[ -n "$MAEVIS_CLI_MAC_SIGN_IDENTITY" ] || { echo "no Developer ID Application certificate in the keychain" >&2; exit 1; }
export MAEVIS_CLI_MAC_SIGN_IDENTITY
xcrun notarytool history --keychain-profile maevis >/dev/null 2>&1 ||
  { echo "store the notarization login: xcrun notarytool store-credentials maevis" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "start Docker" >&2; exit 1; }
if $publish; then
  git -C "$root" show "$commit:CHANGELOG.md" | "$root/scripts/release-notes.sh" "$version" >/dev/null
  MAEVIS_DL_TOKEN=$(security find-generic-password -s maevis-dl-token -w 2>/dev/null) ||
    { echo "store the upload token: security add-generic-password -a maevis -s maevis-dl-token -w" >&2; exit 1; }
  gh auth status >/dev/null 2>&1 || { echo "sign in: gh auth login" >&2; exit 1; }
fi

node=$(sed -n 's/.*"node": "\([0-9.]*\)".*/\1/p' "$root/package.json" | head -1)
pnpm=$(sed -n 's/.*"packageManager": "pnpm@\([0-9.]*\)".*/\1/p' "$root/package.json")
[ "$(node -v)" = "v$node" ] || { echo "use Node.js $node" >&2; exit 1; }
CARGO=$(rustup which cargo 2>/dev/null) && PATH="$(dirname "$CARGO"):$PATH"
(cd / && cargo --version >/dev/null 2>&1) || { echo "install Rust: https://rustup.rs" >&2; exit 1; }

# The tagged commit, so nothing uncommitted gets into a release.
rm -rf "$src" && mkdir -p "$src"
git -C "$root" archive "$commit" | tar -x -C "$src"

image() {
  docker build -q --platform "linux/$2" --build-arg NODE_VERSION="$node" \
    --build-arg PNPM_VERSION="$pnpm" -t "maevis-release-$1" - < "$root/scripts/release-linux.Dockerfile"
}

linux() {
  arch=$1 platform=$2 target=$3
  file="maevis-$version-linux-$arch.tar.gz"
  [ -f "$out/$file" ] && return
  mkdir -p "$work/linux-$arch"
  image arm64 arm64
  docker run --rm --init --platform linux/arm64 -v "$src:/src:ro" -v "$work/linux-$arch:/out" \
    maevis-release-arm64 sh -euxc "
      cargo build --locked --release --manifest-path /src/native/resource-monitor/Cargo.toml \
        --target $target --target-dir /tmp/target
      cp /tmp/target/$target/release/maevis-resource-monitor /out/"
  image "$arch" "$platform"
  docker run --rm --init --platform "linux/$platform" -e VERSION="$version" -e ARCH="$arch" \
    -e MAEVIS_RESOURCE_MONITOR=/out/maevis-resource-monitor \
    -v "$src:/src:ro" -v "$work/linux-$arch:/out" -v "maevis-release-pnpm-$arch:/root/.local/share/pnpm" \
    "maevis-release-$arch" sh -euxc '
      cp -a /src/. . && git init -q
      pnpm install --frozen-lockfile
      export PATH="$PWD/node_modules/.bin:$PATH"
      node scripts/update-release-package-versions.ts "$VERSION"
      scripts/build-cli-release.sh linux "$ARCH" "$VERSION" /out
      node scripts/smoke-cli-archive.ts --archive "/out/maevis-$VERSION-linux-$ARCH.tar.gz" --expect-version "$VERSION"'
  mv "$work/linux-$arch/$file" "$out/$file"
}

mac() {
  cli="maevis-$version-darwin-arm64.tar.gz" app="maevis-$version-arm64"
  [ -f "$out/$cli" ] && [ -f "$out/latest-mac.yml" ] && return
  tree="$work/mac" built="$work/mac-out"
  rm -rf "$tree" "$built" && mkdir -p "$tree" "$built"
  cp -R "$src/." "$tree" && cd "$tree" && git init -q
  npx --yes "pnpm@$pnpm" install --frozen-lockfile
  # pnpm is not installed on every Mac, and the build calls it.
  mkdir -p "$work/bin"
  printf '#!/bin/sh\nexec npx --yes pnpm@%s "$@"\n' "$pnpm" > "$work/bin/pnpm" && chmod +x "$work/bin/pnpm"
  export PATH="$tree/node_modules/.bin:$work/bin:$PATH"
  node scripts/update-release-package-versions.ts "$version"
  scripts/build-cli-release.sh mac arm64 "$version" "$built"
  node scripts/smoke-cli-archive.ts --archive "$built/$cli" --expect-version "$version"
  node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64 \
    --build-version "$version" --signed --output-dir "$built"
  # What a Mac checks when someone opens the download.
  mkdir "$work/mac-check" && ditto -xk "$built/$app.zip" "$work/mac-check"
  codesign --verify --deep --strict "$work"/mac-check/*.app
  xcrun stapler validate "$work"/mac-check/*.app
  spctl --assess --type execute --verbose "$work"/mac-check/*.app
  rm -rf "$work/mac-check"
  cp "$built"/* "$out/"
}

echo "building $tag, logs in $logs"
( set -eux; mac ) > "$logs/mac.log" 2>&1 &
mac_pid=$!
( set -eux; linux arm64 arm64 aarch64-unknown-linux-gnu; linux x64 amd64 x86_64-unknown-linux-gnu ) > "$logs/linux.log" 2>&1 &
linux_pid=$!
trap 'kill $mac_pid $linux_pid 2>/dev/null' INT TERM
failed=
wait $linux_pid || { failed=1; echo "the Linux build failed:" >&2; tail -20 "$logs/linux.log" >&2; }
wait $mac_pid || { failed=1; echo "the Mac build failed:" >&2; tail -20 "$logs/mac.log" >&2; }
[ -z "$failed" ] || exit 1
rm -rf "$src" "$work/mac" "$work/mac-out" "$work"/linux-*
ls -l "$out"

if ! $publish; then echo "built $tag without publishing it: $out"; exit 0; fi
git -C "$root" push "git@github.com:$GH_REPO.git" "refs/tags/$tag"
MAEVIS_DL_TOKEN=$MAEVIS_DL_TOKEN "$root/scripts/publish-release.sh" "$version" "$out"
echo "published $tag"
