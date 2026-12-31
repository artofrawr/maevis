#!/bin/sh
# Prints one version's section of the CHANGELOG.md on stdin, and fails if it has none.
#   scripts/release-notes.sh 0.3.0 < CHANGELOG.md
set -eu
version=${1:?usage: scripts/release-notes.sh <version> < CHANGELOG.md}
notes=$(awk -v heading="## $version - " '/^## / { on = index($0, heading) == 1; next } on')
[ -n "$notes" ] || { echo "describe $version in CHANGELOG.md first: ## $version - YYYY-MM-DD" >&2; exit 1; }
printf '%s\n' "$notes"
