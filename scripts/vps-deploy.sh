#!/bin/sh
# Runs on the VPS, from the TesPlay checkout, when GitHub Actions deploys.
# Usage: sh scripts/vps-deploy.sh <repository-url> <commit-sha>
#
# It fast-forwards the checkout to the given commit, rebuilds the Compose
# services and waits for the app's health check. It never discards local
# commits or edits: if the checkout has diverged, it stops and says so.
set -eu

repo_url="${1:?repository URL required}"
target_sha="${2:?commit SHA required}"

log() { printf '[deploy] %s\n' "$*"; }

if [ ! -f compose.yaml ]; then
  log "compose.yaml not found in $(pwd). Set DEPLOY_PATH to the TesPlay folder."
  exit 1
fi

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  log "The checkout has uncommitted edits to tracked files. Commit or stash them, then redeploy:"
  git status --short --untracked-files=no
  exit 1
fi

log "Fetching $target_sha"
git fetch --quiet "$repo_url" main

if ! git merge-base --is-ancestor HEAD "$target_sha"; then
  log "The checkout has commits that are not on main, so it cannot fast-forward."
  log "Local-only commits:"
  git log --oneline "$target_sha..HEAD"
  exit 1
fi

git merge --ff-only --quiet "$target_sha"
log "Checkout now at $(git log --oneline -1)"

# Compose reads COMPOSE_PROFILES from .env, so optional services such as the
# tunnel are rebuilt too when they are enabled there.
log "Building and restarting containers"
docker compose up -d --build --remove-orphans

container="$(docker compose ps -q app)"
if [ -z "$container" ]; then
  log "The app container is not running."
  docker compose logs --tail 80 app || true
  exit 1
fi

log "Waiting for the app health check"
i=0
while [ "$i" -lt 60 ]; do
  status="$(docker inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || echo unknown)"
  case "$status" in
    healthy)
      log "App is healthy"
      docker image prune -f >/dev/null 2>&1 || true
      exit 0
      ;;
    unhealthy)
      break
      ;;
  esac
  i=$((i + 1))
  sleep 3
done

log "The app did not become healthy (last status: $status)."
docker compose logs --tail 80 app || true
exit 1
