#!/bin/sh
# Run at the repository root, after dependency builds. Full type checking
# stays in CI. Compare every release file with the normal build before merge.
set -eu
case "${1:-}" in
  database)
    cd packages/database
    exec node --max-old-space-size=896 --max-semi-space-size=8 \
      node_modules/typescript/bin/tsc -p tsconfig.build.json
    ;;
  api)
    cd apps/api
    exec node --max-old-space-size=1152 --max-semi-space-size=8 \
      node_modules/typescript/bin/tsc -p tsconfig.build.json \
      --isolatedModules true --noCheck --incremental false
    ;;
  web)
    cd apps/web
    export GOMAXPROCS=2 RAYON_NUM_THREADS=2 GOMEMLIMIT=64MiB
    exec node --optimize-for-size --max-old-space-size=800 --max-semi-space-size=4 \
      node_modules/vite/bin/vite.js build --config vite.config.ts
    ;;
  *) echo "Usage: sh infra/bamrak/emit.sh database|api|web" >&2; exit 2 ;;
esac
