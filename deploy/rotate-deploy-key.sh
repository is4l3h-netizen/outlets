#!/usr/bin/env bash
# Replaces the SSH key GitHub Actions uses to deploy (for example after it was
# shared by mistake). The old key stops working immediately; the new private
# key is printed once for the DEPLOY_SSH_KEY secret and then deleted.
#   sudo bash /opt/outlets/deploy/rotate-deploy-key.sh
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo" >&2; exit 1; }
AUTH=/home/deploy/.ssh/authorized_keys
PREFIX='command="/opt/outlets/deploy/deploy.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty'

touch "$AUTH"
sed -i '/outlets-actions-deploy/d' "$AUTH"
tmp=$(mktemp -d)
ssh-keygen -q -t ed25519 -N "" -C "outlets-actions-deploy" -f "$tmp/key"
echo "$PREFIX $(cat "$tmp/key.pub")" >> "$AUTH"
chown deploy:deploy "$AUTH"
chmod 600 "$AUTH"

echo "The old deploy key no longer works."
echo
echo "Paste the key below ONLY into GitHub → Settings → Secrets and variables → Actions → DEPLOY_SSH_KEY."
echo "Do not send it in chat or email. It is shown once and then deleted from this server."
echo
cat "$tmp/key"
shred -u "$tmp/key" 2>/dev/null || rm -f "$tmp/key"
rm -rf "$tmp"
