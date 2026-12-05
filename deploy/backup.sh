#!/usr/bin/env bash
# Daily backup (systemd timer from bootstrap.sh): database dump + uploaded files.
# Keeps 14 days of database dumps and 7 days of files in /var/backups/outlets.
# Copy them off the server from time to time, or sync them to object storage.
set -euo pipefail
DIR="${BACKUP_DIR:-/var/backups/outlets}"
cd "$(dirname "$0")"
TS=$(date +%F-%H%M)
mkdir -p "$DIR" && chmod 700 "$DIR"
docker compose -f compose.yml exec -T db pg_dump -U postgres -Fc platform > "$DIR/db-$TS.dump.part"
mv "$DIR/db-$TS.dump.part" "$DIR/db-$TS.dump"
docker run --rm -v outlets_storage:/data:ro -v "$DIR":/backup busybox tar czf "/backup/files-$TS.tgz" -C /data .
find "$DIR" -name 'db-*.dump' -mtime +14 -delete
find "$DIR" -name 'files-*.tgz' -mtime +7 -delete
echo "backup ok: $DIR/db-$TS.dump"
