#!/usr/bin/env bash
# One-time setup of the encrypted off-server backup copy. Run on the server:
#   sudo bash /opt/outlets/deploy/setup-offsite-backup.sh
# Asks for an S3-compatible bucket (Cloudflare R2 recommended) and creates a
# random encryption passphrase. Writes deploy/rclone.conf and deploy/backup.env
# (root-only, never committed), then runs a backup to check everything works.
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }
command -v gpg >/dev/null || apt-get install -y -qq gnupg >/dev/null

echo "Off-server backup (S3-compatible). For Cloudflare R2: dashboard → R2 → create bucket,"
echo "then Manage API tokens → create token with Object Read & Write on that bucket."
read -rp "S3 endpoint URL (R2: https://<account-id>.r2.cloudflarestorage.com): " ENDPOINT
read -rp "Access key ID: " KEY_ID
read -rsp "Secret access key: " SECRET; echo
read -rp "Bucket name: " BUCKET
[[ -n "$ENDPOINT" && -n "$KEY_ID" && -n "$SECRET" && -n "$BUCKET" ]] || { echo "All four values are needed"; exit 1; }

umask 077
cat > rclone.conf <<CONF
[offsite]
type = s3
provider = Other
endpoint = $ENDPOINT
access_key_id = $KEY_ID
secret_access_key = $SECRET
acl = private
CONF

if [[ -f backup.env ]] && grep -q '^BACKUP_PASSPHRASE=' backup.env; then
  PASS=$(grep -E '^BACKUP_PASSPHRASE=' backup.env | cut -d= -f2-)
  echo "Keeping the existing encryption passphrase."
else
  PASS=$(openssl rand -base64 32 | tr -d '\n')
fi
printf 'BACKUP_REMOTE=offsite:%s/outlets\nBACKUP_PASSPHRASE=%s\n' "$BUCKET" "$PASS" > backup.env

echo
echo "Running a backup now to test the upload…"
./backup.sh
echo
echo "================================================================"
echo " Done. Save this passphrase in your password manager NOW."
echo " Without it the off-server copies cannot be opened:"
echo
echo "   $PASS"
echo
echo " To restore a copy:  gpg -d db-YYYY-MM-DD-HHMM.dump.gpg > db.dump"
echo "================================================================"
