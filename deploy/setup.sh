#!/usr/bin/env bash
# First-time setup of one environment: setup.sh <dir> <project> <host port> <domain>
# Writes secrets once and never overwrites them.
set -euo pipefail
DIR=$1; PROJECT=$2; PORT=$3; DOMAIN=$4
mkdir -p "$DIR/backups" && cd "$DIR" && chmod 700 .
r() { openssl rand -hex "$1"; }
[ -f compose.env ] || printf 'PROJECT=%s\nHOST_PORT=%s\nTRACE_PORT=%s\nEXTRA=%s\n' "$PROJECT" "$PORT" "$((PORT + 10))" "${EXTRA:-}" > compose.env
if [ ! -f .env ]; then
  umask 077
  PG=$(r 24); A=$(r 24); S=$(r 24)
  openssl ecparam -genkey -name prime256v1 -noout -out k.pem 2>/dev/null
  b64() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
  PRIV=$(openssl ec -in k.pem -outform DER 2>/dev/null | tail -c +8 | head -c 32 | b64)
  PUB=$(openssl ec -in k.pem -pubout -outform DER 2>/dev/null | tail -c 65 | b64)
  rm -f k.pem
  cat > .env <<X
PUBLIC_URL=https://$DOMAIN
POSTGRES_PASSWORD=$PG
DATABASE_ADMIN_URL=postgres://postgres:$PG@db:5432/salon
DATABASE_APP_URL=postgres://salon_app:$A@db:5432/salon
DATABASE_SYS_URL=postgres://salon_sys:$S@db:5432/salon
DB_POOL=10
REDIS_URL=redis://redis:6379
ENCRYPTION_KEY=$(r 32)
VAPID_PUBLIC=$PUB
VAPID_PRIVATE=$PRIV
VAPID_SUBJECT=https://$DOMAIN
WA_VERIFY_TOKEN=$(r 16)
WA_APP_SECRET=
SENTRY_DSN=
X
  [ -n "${EXTRA:-}" ] && echo "OTEL_EXPORTER_OTLP_ENDPOINT=http://traces:4318" >> .env
  echo "secrets written"
else echo "secrets kept"; fi
