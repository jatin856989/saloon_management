#!/bin/sh
# A dump at start and then every 24 h. Dumps older than 14 days are removed only after a new one succeeds.
while true; do
  f=/backups/salon-$(date -u +%Y%m%d-%H%M).dump
  if pg_dump -h db -U postgres -Fc salon > "$f.part" && pg_restore -l "$f.part" > /dev/null; then
    mv "$f.part" "$f"; echo "backup ok $f $(wc -c < "$f") bytes"
    find /backups -name 'salon-*.dump' -mtime +14 -delete
    sleep 86400
  else
    rm -f "$f.part"; echo "backup FAILED, next try in 10 min"; sleep 600
  fi
done
