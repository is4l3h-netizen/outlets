#!/usr/bin/env bash
# Creates a store and its owner on the server:
#   ./new-store.sh --email you@example.sa --slug mystore --store "اسم المتجر" [--name "اسمك"] [--charity] [--admin]
set -euo pipefail
cd "$(dirname "$0")"
docker compose -f compose.yml run --rm --no-deps web node_modules/.bin/tsx scripts/create-store.ts "$@"
