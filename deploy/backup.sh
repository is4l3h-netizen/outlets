#!/usr/bin/env bash
# Daily backup (systemd timer from bootstrap.sh): database dump + uploaded files.
# Keeps 14 days of database dumps and 7 days of files in /var/backups/outlets.
#
# Off-server copy (optional, set up once with ./setup-offsite-backup.sh):
# encrypts both files with a passphrase only you hold and uploads them to
# S3-compatible storage (Cloudflare R2, Backblaze B2, AWS S3…) with rclone,
# keeping 30 days there.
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

# ───────────── off-server copy ─────────────
[[ -f backup.env ]] || { echo "off-server copy: not set up (run ./setup-offsite-backup.sh)"; exit 0; }
BACKUP_REMOTE=$(grep -E '^BACKUP_REMOTE=' backup.env | cut -d= -f2-)
PASSFILE=$(mktemp) && chmod 600 "$PASSFILE"
trap 'rm -f "$PASSFILE" "$DIR"/*.gpg' EXIT
grep -E '^BACKUP_PASSPHRASE=' backup.env | cut -d= -f2- | tr -d '\n' > "$PASSFILE"
[[ -n "$BACKUP_REMOTE" && -s "$PASSFILE" ]] || { echo "off-server copy: backup.env is incomplete" >&2; exit 1; }
for f in "db-$TS.dump" "files-$TS.tgz"; do
  gpg --batch --yes --pinentry-mode loopback --passphrase-file "$PASSFILE" --symmetric --cipher-algo AES256 -o "$DIR/$f.gpg" "$DIR/$f"
done
rclone() { docker run --rm -v "$PWD/rclone.conf:/config/rclone/rclone.conf:ro" -v "$DIR":/data rclone/rclone:1 "$@"; }
rclone copy /data "$BACKUP_REMOTE" --include "*-$TS.*.gpg" --s3-no-check-bucket
rclone delete "$BACKUP_REMOTE" --min-age 30d --include "*.gpg"
echo "off-server copy ok: $BACKUP_REMOTE ($TS)"
