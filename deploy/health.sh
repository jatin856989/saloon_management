#!/bin/sh
# Docker does not restart a container that is stuck but running. After 3 failed checks in a row this ends the
# process, and "restart: unless-stopped" starts a fresh one.
if [ "$1" = worker ]; then
  ok=$(node -e 'const t=+require("fs").readFileSync("/tmp/worker-beat","utf8");process.stdout.write(Date.now()-t<120000?"1":"0")' 2>/dev/null)
else
  wget -q -T 5 -O /dev/null http://127.0.0.1:3000/healthz && ok=1
fi
if [ "$ok" = 1 ]; then rm -f /tmp/fails; exit 0; fi
echo x >> /tmp/fails
[ "$(wc -l < /tmp/fails)" -ge 3 ] && rm -f /tmp/fails && kill -TERM 1
exit 1
