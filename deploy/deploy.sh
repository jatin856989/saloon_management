#!/usr/bin/env bash
# Runs on the server: deploy.sh <dir> <source dir> <tag>
# Builds, migrates, then swaps one app server at a time. Any failed check puts the previous release back.
set -euo pipefail
DIR=$1; SRC=$2; NEW=$3
cd "$DIR"
set -a; . ./compose.env; set +a
OLD=$(cat .release 2>/dev/null || true)
dc() { docker compose -p "$PROJECT" --env-file compose.env --env-file .env -f compose.yml "$@"; }
export IMAGE=$PROJECT
healthy() { # <service>
  for _ in $(seq 45); do
    s=$(docker inspect -f '{{.State.Health.Status}}' "$(TAG=$2 dc ps -q "$1")" 2>/dev/null || true)
    [ "$s" = healthy ] && return 0
    sleep 2
  done
  echo "$1 did not become healthy"; TAG=$2 dc logs --tail 30 "$1"; return 1
}
smoke() { for _ in 1 2 3 4 5 6 7 8 9 10; do curl -fsS -m 5 "http://127.0.0.1:$HOST_PORT/readyz" >/dev/null || return 1; done; }

echo "== build $NEW"
docker build -q -t "$PROJECT:$NEW" "$SRC"
[ -n "$OLD" ] && docker image inspect "$PROJECT:$OLD" >/dev/null 2>&1 || OLD=""
cp "$SRC"/deploy/{compose.yml,haproxy.cfg,backup.sh} .
mkdir -p backups
echo "== database"
TAG=$NEW dc up -d --wait db redis
TAG=$NEW dc run --rm --no-deps -T app_a node dist/migrate.js </dev/null

roll() { # <tag>
  for s in app_a app_b; do TAG=$1 dc up -d --no-deps "$s"; healthy "$s" "$1" || return 1; sleep 7; done
  TAG=$1 dc up -d --no-deps worker; healthy worker "$1" || return 1
  TAG=$1 dc up -d --no-deps lb backup ${EXTRA:-}
  sleep 7; smoke
}
echo "== roll out"
if roll "$NEW"; then
  echo "$NEW" > .release
  echo "== live: $NEW"
  docker images "$PROJECT" --format '{{.Tag}}' | tail -n +4 | xargs -r -I{} docker rmi "$PROJECT:{}" >/dev/null || true
else
  echo "== FAILED"
  if [ -n "$OLD" ]; then echo "== rolling back to $OLD"; roll "$OLD" && echo "== back on $OLD"; fi
  exit 1
fi
