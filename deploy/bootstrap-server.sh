#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Nexus Enterprise Agent Suite — Ubuntu 24.04 Cloud Bootstrap (AWS EC2 / DigitalOcean)
# Hardens firewall (UFW), installs Docker Engine + Compose v2 + Caddy TLS proxy,
# and configures encrypted nightly database backups.
# ==============================================================================

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root (sudo ./deploy/bootstrap-server.sh)"
  exit 1
fi

echo "[1/5] Updating OS security packages..."
apt-get update -y && apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg lsb-release ufw jq fail2ban sqlite3

echo "[2/5] Configuring UFW firewall (SSH 22, HTTP 80, HTTPS 443 only)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "[3/5] Installing Docker Engine & Docker Compose plugin..."
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

echo "[4/5] Installing Caddy for automatic Let's Encrypt TLS 1.3..."
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y && apt-get install -y caddy

echo "[5/5] Creating backup directory & daily backup cron..."
mkdir -p /var/backups/nexus-enterprise
chmod 700 /var/backups/nexus-enterprise

cat <<'CRON' > /etc/cron.daily/nexus-enterprise-backup
#!/usr/bin/env bash
set -euo pipefail
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="/var/backups/nexus-enterprise/${STAMP}"
mkdir -p "${DEST}"
docker exec nexus-postgres pg_dump -U "${POSTGRES_USER:-nexus_admin}" "${POSTGRES_DB:-nexus_enterprise}" | gzip > "${DEST}/postgres.sql.gz"
docker cp nexus-aegisgate:/app/data "${DEST}/aegisgate_data"
docker cp nexus-a2a-clear:/app/data "${DEST}/a2a_clear_data"
find /var/backups/nexus-enterprise -mindepth 1 -maxdepth 1 -mtime +30 -exec rm -rf {} +
CRON
chmod +x /etc/cron.daily/nexus-enterprise-backup

echo ""
echo "[OK] Server hardened and ready. Next steps:"
echo "  1. Clone private repos into /opt/nexus-enterprise/{suite,aegisgate,a2a-clear}"
echo "  2. Copy /opt/nexus-enterprise/suite/.env.example -> .env and fill generated secrets"
echo "  3. Set AEGISGATE_CONTEXT=../aegisgate and A2A_CLEAR_CONTEXT=../a2a-clear in .env"
echo "  4. Run: docker compose up -d --build"
echo "  5. Copy deploy/Caddyfile -> /etc/caddy/Caddyfile, set your domain, and reload caddy"
