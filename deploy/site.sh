#!/usr/bin/env bash
# site.sh <domain> <port> <project>: certificate and nginx site. nginx reloads only if its whole config is valid.
set -euo pipefail
D=$1; PORT=$2; P=$3; HERE=$(dirname "$0")
A=/etc/nginx/sites-available/$P; E=/etc/nginx/sites-enabled/$P
mkdir -p /var/www/salon-acme
put() { ln -sf "$A" "$E"; if nginx -t 2>/dev/null; then systemctl reload nginx; else rm -f "$E"; echo "nginx config invalid, site removed"; exit 1; fi; }
render() { sed "s/__DOMAIN__/$D/g; s/__PORT__/$PORT/g; s/__PROJECT__/$P/g" "$HERE/nginx.conf.template"; }
if [ ! -d "/etc/letsencrypt/live/$D" ]; then
  render | awk '/^server/{n++} n<2' > "$A"; put; sleep 1
  certbot certonly --webroot -w /var/www/salon-acme -d "$D" --non-interactive --agree-tos --deploy-hook "systemctl reload nginx" | tail -3
fi
render > "$A"; put; echo "site $D ready"
