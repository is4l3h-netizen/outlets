#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu server (26.04 or 24.04) for the platform.
#
#   curl -fsSLo bootstrap.sh https://raw.githubusercontent.com/is4l3h-netizen/outlets/main/deploy/bootstrap.sh
#   sudo bash bootstrap.sh --domain example.sa --email you@example.sa
#
# It installs Docker, a firewall, swap, automatic security updates and
# fail2ban; clones the repository (with a read-only deploy key if private); writes
# deploy/.env with fresh random secrets; starts PostgreSQL + web + worker +
# Caddy (HTTPS); schedules a daily backup; and creates the SSH key GitHub
# Actions uses to deploy on every merge to main. Safe to run again.
set -euo pipefail

REPO="https://github.com/is4l3h-netizen/outlets.git"
# For a private repository: --repo git@github.com:is4l3h-netizen/outlets.git
# (the script then makes a read-only deploy key and asks you to add it in GitHub).
BRANCH="main"
APP_DIR="/opt/outlets"
DOMAIN=""
EMAIL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m%s\033[0m\n' "$*"; }
die() { printf '\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run as root: sudo bash bootstrap.sh --domain example.sa --email you@example.sa"
[[ -n "$DOMAIN" && -n "$EMAIL" ]] || die "Usage: sudo bash bootstrap.sh --domain example.sa --email you@example.sa"
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || die "Domain looks wrong: $DOMAIN (lowercase, no https://)"

. /etc/os-release
[[ "$ID" == "ubuntu" ]] || die "This script is for Ubuntu (found $ID)."
case "$VERSION_ID" in 26.04|24.04) ;; *) warn "Tested on Ubuntu 26.04 and 24.04; you have $VERSION_ID. Continuing." ;; esac
export DEBIAN_FRONTEND=noninteractive

# ───────────── base system ─────────────
say "Updating the system"
apt-get update -q
apt-get -y -q upgrade
apt-get -y -q install ca-certificates curl git ufw fail2ban unattended-upgrades openssl
dpkg-reconfigure -f noninteractive unattended-upgrades
timedatectl set-timezone Asia/Riyadh || true

if [[ -z "$(swapon --show --noheadings)" ]]; then
  say "Adding 2 GB swap (helps the build on small servers)"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

IP=$(curl -fs4 --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')

# ───────────── Docker ─────────────
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker"
  install -m 0755 -d /etc/apt/keyrings
  if curl -fsI "https://download.docker.com/linux/ubuntu/dists/${VERSION_CODENAME}/Release" >/dev/null; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
    apt-get update -q
    apt-get -y -q install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  else
    warn "Docker's repository has no ${VERSION_CODENAME} yet; using Ubuntu's packages."
    apt-get -y -q install docker.io docker-compose-v2 docker-buildx
  fi
  systemctl enable --now docker
fi
docker compose version

# ───────────── firewall ─────────────
say "Firewall: SSH, HTTP and HTTPS only"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null
ufw --force enable
systemctl enable --now fail2ban >/dev/null 2>&1 || true

# ───────────── deploy user and keys ─────────────
if ! id deploy >/dev/null 2>&1; then
  say "Creating the deploy user"
  useradd -m -s /bin/bash deploy
fi
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh

# A private repository needs a read-only deploy key; a public one is cloned over HTTPS.
if [[ "$REPO" == git@github.com:* ]]; then
  READ_KEY=/home/deploy/.ssh/github_read
  [[ -f $READ_KEY ]] || sudo -u deploy ssh-keygen -q -t ed25519 -N "" -C "outlets-server-read" -f "$READ_KEY"
  printf 'Host github.com\n  IdentityFile %s\n  IdentitiesOnly yes\n' "$READ_KEY" > /home/deploy/.ssh/config
  chown deploy:deploy /home/deploy/.ssh/config
  sudo -u deploy bash -c 'ssh-keyscan -t ed25519 github.com 2>/dev/null >> ~/.ssh/known_hosts; sort -u -o ~/.ssh/known_hosts ~/.ssh/known_hosts'
  until sudo -u deploy git ls-remote "$REPO" HEAD >/dev/null 2>&1; do
    say "Step for you: give this server read access to the repository"
    echo "GitHub → the repository → Settings → Deploy keys → Add deploy key"
    echo "Title: server (read)    Allow write access: leave unchecked    Key:"
    echo
    cat "$READ_KEY.pub"
    echo
    read -r -p "Press Enter after adding it… " _ </dev/tty
  done
fi

# ───────────── code and secrets ─────────────
if [[ ! -d $APP_DIR/.git ]]; then
  say "Cloning the code"
  install -d -o deploy -g deploy "$APP_DIR"
  sudo -u deploy git clone --branch "$BRANCH" "$REPO" "$APP_DIR"
fi

ENV_FILE=$APP_DIR/deploy/.env
if [[ ! -f $ENV_FILE ]]; then
  say "Writing deploy/.env with new random secrets"
  rnd() { openssl rand -hex 24; }
  cat > "$ENV_FILE" <<EOF
# Written by bootstrap.sh on $(date -I). Keep a copy in a password manager:
# MASTER_KEY decrypts every saved key (payments, WhatsApp, AI…). Losing it loses them.
DOMAIN=$DOMAIN
ACME_EMAIL=$EMAIL
PLATFORM_URL=https://$DOMAIN
ROOT_DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(rnd)
APP_USER_PASSWORD=$(rnd)
APP_PLATFORM_PASSWORD=$(rnd)
MASTER_KEY=$(openssl rand -base64 32)
SIGNING_KEY=$(openssl rand -base64 48 | tr -d '\n')
PAYMENTS_DRIVER=sandbox
AI_DRIVER=fake
GEOCODER_USER_AGENT=outlets-platform/1.0 (${EMAIL})
EOF
  chown deploy:deploy "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi

# ───────────── start ─────────────
say "Building and starting (the first build takes a few minutes)"
chmod +x "$APP_DIR"/deploy/*.sh
sudo -u deploy docker compose -f "$APP_DIR/deploy/compose.yml" up -d --build
for _ in $(seq 1 60); do
  status=$(docker inspect --format '{{.State.Health.Status}}' "$(sudo -u deploy docker compose -f "$APP_DIR/deploy/compose.yml" ps -q web)" 2>/dev/null || true)
  [[ "$status" == "healthy" ]] && break
  sleep 5
done
[[ "${status:-}" == "healthy" ]] || warn "The app is not healthy yet. Check: cd $APP_DIR/deploy && docker compose logs web"

# ───────────── daily backup ─────────────
say "Daily backup at 03:30 to /var/backups/outlets"
cat > /etc/systemd/system/outlets-backup.service <<EOF
[Unit]
Description=Back up the outlets database and files
[Service]
Type=oneshot
ExecStart=$APP_DIR/deploy/backup.sh
EOF
cat > /etc/systemd/system/outlets-backup.timer <<'EOF'
[Unit]
Description=Daily outlets backup
[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now outlets-backup.timer >/dev/null

# ───────────── GitHub Actions deploy key ─────────────
DEPLOY_KEY_LINE_PREFIX='command="/opt/outlets/deploy/deploy.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty'
if ! grep -q "outlets-actions-deploy" /home/deploy/.ssh/authorized_keys 2>/dev/null; then
  tmp=$(mktemp -d)
  ssh-keygen -q -t ed25519 -N "" -C "outlets-actions-deploy" -f "$tmp/key"
  echo "$DEPLOY_KEY_LINE_PREFIX $(cat "$tmp/key.pub")" >> /home/deploy/.ssh/authorized_keys
  chown deploy:deploy /home/deploy/.ssh/authorized_keys
  chmod 600 /home/deploy/.ssh/authorized_keys
  say "Step for you: add 3 secrets in GitHub (repository → Settings → Secrets and variables → Actions → New repository secret)"
  echo "This key can only run the deploy script on this server. It is shown once and then deleted from the server."
  echo "Paste these ONLY into GitHub Secrets. Never send the key in chat or email."
  echo "If it leaks: sudo bash $APP_DIR/deploy/rotate-deploy-key.sh"
  echo
  echo "Name: DEPLOY_HOST"
  echo "$IP"
  echo
  echo "Name: DEPLOY_KNOWN_HOSTS"
  ssh-keyscan -t ed25519 localhost 2>/dev/null | sed "s/^localhost/$IP/"
  echo
  echo "Name: DEPLOY_SSH_KEY   (copy everything, including the BEGIN and END lines)"
  cat "$tmp/key"
  echo
  shred -u "$tmp/key" 2>/dev/null || rm -f "$tmp/key"
  rm -rf "$tmp"
fi

say "Done"
cat <<EOF
DNS (at your domain registrar), both pointing to this server's IP:
  A   $DOMAIN      → $IP
  A   *.$DOMAIN    → $IP
HTTPS certificates are issued automatically on the first visit.

Create your first store and owner account:
  cd $APP_DIR/deploy && sudo -u deploy ./new-store.sh --email $EMAIL --slug mystore --store "اسم المتجر" --admin

Save a copy of $ENV_FILE in a password manager (sudo cat $ENV_FILE).
EOF
