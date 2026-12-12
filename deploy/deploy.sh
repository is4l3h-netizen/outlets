#!/usr/bin/env bash
# Pulls main, rebuilds and restarts. Runs as the deploy user: from GitHub
# Actions over SSH (the only command that key may run), or by hand.
# If the new version does not become healthy, the previous image is restored.
set -euo pipefail
cd "$(dirname "$0")/.."
exec 9>/tmp/outlets-deploy.lock
flock -n 9 || { echo "Another deploy is running"; exit 1; }

BRANCH="${DEPLOY_BRANCH:-main}"
DC=(docker compose -f deploy/compose.yml)

healthy() {
  local id status
  for _ in $(seq 1 40); do
    id=$("${DC[@]}" ps -q web)
    status=$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || true)
    [[ "$status" == healthy ]] && return 0
    sleep 3
  done
  return 1
}

echo "==> Fetching $BRANCH"
git fetch --quiet origin "$BRANCH"
before=$(git rev-parse HEAD)
git reset --quiet --hard "origin/$BRANCH"
echo "    ${before:0:7} -> $(git rev-parse --short HEAD)"

# Licensed font files are copied here by hand (never in git); keep the folder.
mkdir -p deploy/fonts

if docker image inspect outlets-app:latest >/dev/null 2>&1; then
  docker tag outlets-app:latest outlets-app:previous
fi
echo "==> Building"
"${DC[@]}" build --quiet
echo "==> Starting"
"${DC[@]}" up -d --remove-orphans

if healthy; then
  docker image prune -f >/dev/null
  echo "==> Deployed $(git rev-parse --short HEAD)"
else
  echo "!! The new version is not healthy; rolling back to the previous image"
  "${DC[@]}" logs --tail 50 web || true
  if docker image inspect outlets-app:previous >/dev/null 2>&1; then
    docker tag outlets-app:previous outlets-app:latest
    "${DC[@]}" up -d --no-build web worker
  fi
  git reset --quiet --hard "$before"
  exit 1
fi
