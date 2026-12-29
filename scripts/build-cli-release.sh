#!/bin/sh
# Builds the CLI archive the installer downloads, for the machine this runs on.
#   scripts/build-cli-release.sh <mac|linux> <arm64|x64> <version> <output dir>
set -eu
cd "$(dirname "$0")/.."
platform=$1 arch=$2 version=$3 out=$4
PATH="$PWD/node_modules/.bin:$PATH"
export APP_VERSION="$version"

(cd apps/web && vp build)
(cd apps/server && node scripts/cli.ts build && node scripts/cli.ts build-exe)
# The build uses the development icons.
node scripts/apply-web-brand-assets.ts production apps/server/dist/client
monitor=$(mktemp -d)
trap 'rm -rf "$monitor"' EXIT
# release-local.sh compiles this one beforehand, because Rust crashes in an emulated container.
if [ -n "${MAEVIS_RESOURCE_MONITOR:-}" ]; then
  cp "$MAEVIS_RESOURCE_MONITOR" "$monitor/maevis-resource-monitor"
else
  cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml
  cp native/resource-monitor/target/release/maevis-resource-monitor "$monitor/"
fi
mkdir -p "$out"
node scripts/build-cli-archive.ts --platform "$platform" --arch "$arch" --version "$version" \
  --resource-monitor-dir "$monitor" --output-dir "$out"
