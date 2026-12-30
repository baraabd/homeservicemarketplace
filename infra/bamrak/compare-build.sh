#!/bin/sh
# Run after the ordinary, type-checked build. Both builds use the same path
# so that source maps, Vite asset names and decorator metadata are compared.
set -eu
case "${1:-}" in
  database) dist=packages/database/dist; test -s "$dist/deploy.js" ;;
  api) dist=apps/api/dist; test -s "$dist/main.js" ;;
  web) dist=apps/web/dist; test -s "$dist/index.html" ;;
  *) echo "Expected database, api or web" >&2; exit 2 ;;
esac
work=$(mktemp -d)
mv "$dist" "$work/reference"
restore() {
  if [ -e "$dist" ]; then mv "$dist" "$work/candidate" || return 1; fi
  mv "$work/reference" "$dist" && rm -rf "$work"
}
trap restore EXIT
sh infra/bamrak/emit.sh "$1"
diff -qr --exclude=.tsbuildinfo "$work/reference" "$dist"
echo "Verified $1 release output against the full build"
