#!/bin/sh
# Uploads release files to dl.maevis.ai.
#   scripts/dl-upload.sh <dir> <file>...   e.g. scripts/dl-upload.sh v0.6.0 dist/*.tar.gz
#   echo v0.6.0 > latest && scripts/dl-upload.sh . latest
# Needs MAEVIS_DL_TOKEN; MAEVIS_DL_URL overrides https://dl.maevis.ai.
set -eu
: "${MAEVIS_DL_TOKEN:?set MAEVIS_DL_TOKEN}"
url="${MAEVIS_DL_URL:-https://dl.maevis.ai}"
dir=$1
shift
for f in "$@"; do
  dest="$url/$(basename "$f")"
  [ "$dir" = . ] || dest="$url/$dir/$(basename "$f")"
  curl -fsS --retry 3 -T "$f" -H "Authorization: Bearer $MAEVIS_DL_TOKEN" "$dest" >/dev/null
  echo "uploaded $dest"
done
