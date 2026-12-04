#!/usr/bin/env bash
# ==============================================================================
# Verdant - 1-Click Update Script for Proxmox VE LXC, Docker & Linux Installs
# ==============================================================================
set -euo pipefail

# Auto-detect install directory if run from inside repo, otherwise default to /opt/verdant
if [ -n "${VERDANT_DIR:-}" ]; then
  INSTALL_DIR="$VERDANT_DIR"
elif [ -f "$(pwd)/server.ts" ] && [ -f "$(pwd)/package.json" ]; then
  INSTALL_DIR="$(pwd)"
elif [ -d "/opt/verdant" ]; then
  INSTALL_DIR="/opt/verdant"
elif [ -d "/root/verdant" ]; then
  INSTALL_DIR="/root/verdant"
else
  INSTALL_DIR="/opt/verdant"
fi

# Delegate to clean backup & restore script if requested
if [[ "${1:-}" =~ ^(--clean|--fresh|-c|-f|--backup-restore)$ ]]; then
  SCRIPT_PATH="$(dirname "$0")/scripts/clean-update-restore.sh"
  if [ -f "$SCRIPT_PATH" ]; then
    exec bash "$SCRIPT_PATH" "${@:2}"
  fi
fi

GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${CYAN}========================================================================${NC}"
echo -e "${CYAN}             Updating Verdant in ${INSTALL_DIR}                        ${NC}"
echo -e "${CYAN}========================================================================${NC}"

if [ ! -d "$INSTALL_DIR" ]; then
  echo -e "${RED}[ERROR] Directory ${INSTALL_DIR} does not exist.${NC}"
  exit 1
fi

cd "$INSTALL_DIR"

# 1. Fetch latest code
if [ -d ".git" ]; then
  echo -e "\n${CYAN}1/4: Pulling latest changes from git...${NC}"
  git fetch --all --tags
  git reset --hard origin/main || git pull --rebase
else
  echo -e "\n${CYAN}1/4: Initializing git repository link...${NC}"
  git init
  git remote add origin https://github.com/riquitinchiquitin-lab/Verdant.git 2>/dev/null || git remote set-url origin https://github.com/riquitinchiquitin-lab/Verdant.git
  if git fetch --depth 1 origin main 2>/dev/null; then
    git reset --hard origin/main
    echo -e "${GREEN}✓ Git repository connected and updated to origin/main.${NC}"
  else
    echo -e "${YELLOW}Git remote fetch failed, falling back to release tarball...${NC}"
    curl -fsSL https://github.com/riquitinchiquitin-lab/Verdant/archive/refs/heads/main.tar.gz | tar -xz --strip-components=1 -C "$INSTALL_DIR"
  fi
fi

# Check if running via Docker Compose
if [ -f "$INSTALL_DIR/docker-compose.yml" ] && command -v docker >/dev/null 2>&1 && { docker compose ps -q 2>/dev/null | grep -q . || [ -n "${CF_UNIFIED_TOKEN:-}" ] || grep -q "CF_UNIFIED_TOKEN" "$INSTALL_DIR/.env" 2>/dev/null; }; then
  echo -e "\n${CYAN}2/4: Rebuilding & restarting Docker Compose stack...${NC}"
  # Ensure host service isn't occupying port 3000
  if command -v systemctl >/dev/null 2>&1; then
    systemctl stop verdant 2>/dev/null || true
    systemctl disable verdant 2>/dev/null || true
  fi
  fuser -k 3000/tcp 2>/dev/null || true
  mkdir -p "$INSTALL_DIR/data"
  chown -R 1000:1000 "$INSTALL_DIR/data"
  chmod 700 "$INSTALL_DIR/data"
  docker compose up -d --build --remove-orphans
  echo -e "\n${CYAN}3/4: Pruning old Docker images, containers & build cache...${NC}"
  rm -rf "$INSTALL_DIR/node_modules" "$INSTALL_DIR/dist"
  docker container prune -f >/dev/null 2>&1 || true
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f --keep-storage=2GB >/dev/null 2>&1 || true
  docker network prune -f >/dev/null 2>&1 || true
  [[ $EUID -eq 0 ]] && command -v journalctl >/dev/null 2>&1 && journalctl --vacuum-size=50M >/dev/null 2>&1 || true
  if [[ $EUID -eq 0 ]] && [ -f "$INSTALL_DIR/scripts/harden-lxc-ssh.sh" ]; then
    echo -e "\n${CYAN}Verifying host OS & OpenSSH CVE patches...${NC}"
    bash "$INSTALL_DIR/scripts/harden-lxc-ssh.sh" || true
  fi
  echo -e "\n${GREEN}========================================================================${NC}"
  echo -e "${GREEN}✓ Verdant Docker stack updated & old Docker files cleaned!${NC}"
  echo -e "Check status: ${YELLOW}docker compose ps${NC}"
  echo -e "Live logs:    ${YELLOW}docker compose logs -f --tail=50${NC}"
  echo -e "${GREEN}========================================================================${NC}"
  exit 0
fi

# 2. Ensure Node.js >= 24 LTS & install dependencies
echo -e "\n${CYAN}2/4: Installing NPM dependencies...${NC}"
NODE_MAJOR=$(node -v 2>/dev/null | sed 's/^v//' | cut -d. -f1 || echo 0)
if [ "${NODE_MAJOR:-0}" -lt 24 ] && [[ $EUID -eq 0 ]] && command -v apt-get >/dev/null 2>&1; then
  echo -e "${YELLOW}[!] Node.js $(node -v 2>/dev/null || echo 'missing') is below v24. Upgrading to Node.js 24 LTS...${NC}"
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
  apt-get clean >/dev/null 2>&1 || true
  echo -e "${GREEN}✓ Upgraded to Node.js $(node -v)${NC}"
fi
if [[ $EUID -eq 0 ]]; then
  npm install -g npm@latest >/dev/null 2>&1 || true
fi
npm install --legacy-peer-deps --no-audit

# 3. Build production bundle (Vite) & prune devDependencies
echo -e "\n${CYAN}3/4: Building production bundle & pruning devDependencies...${NC}"
# Sanitize .env if NODE_ENV is set inside it to avoid Vite build warnings
if [ -f "$INSTALL_DIR/.env" ]; then
  sed -i '/^NODE_ENV=/d' "$INSTALL_DIR/.env"
fi
npm run build
npm prune --omit=dev --legacy-peer-deps >/dev/null 2>&1 || true
npm cache clean --force >/dev/null 2>&1 || true
[[ $EUID -eq 0 ]] && command -v journalctl >/dev/null 2>&1 && journalctl --vacuum-size=50M >/dev/null 2>&1 || true

# Ensure symlink /opt/verdant exists if installed in /root/verdant
if [ "$INSTALL_DIR" = "/root/verdant" ] && [ ! -e "/opt/verdant" ] && [[ $EUID -eq 0 ]]; then
  ln -s /root/verdant /opt/verdant 2>/dev/null || true
fi

# 4. Enforce strict permissions for data security & restart service
echo -e "\n${CYAN}4/4: Hardening permissions & restarting service...${NC}"
if id -u verdant >/dev/null 2>&1; then
  chown -R verdant:verdant "$INSTALL_DIR"
fi
[ -d "$INSTALL_DIR/data" ] && chmod 700 "$INSTALL_DIR/data"
[ -f "$INSTALL_DIR/.env" ] && chmod 600 "$INSTALL_DIR/.env"

# Auto-configure and restart systemd service if running on Linux with systemd
if command -v systemctl >/dev/null 2>&1 && [[ $EUID -eq 0 ]]; then
  if ! systemctl list-unit-files 2>/dev/null | grep -q "verdant.service"; then
    echo -e "${YELLOW}[!] verdant.service not registered. Creating /etc/systemd/system/verdant.service...${NC}"
    NPM_BIN="$(command -v npm || echo /usr/bin/npm)"
    cat <<EOF > /etc/systemd/system/verdant.service
[Unit]
Description=Verdant Plant Management System
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=${INSTALL_DIR}
ExecStart=${NPM_BIN} start
Restart=always
Environment=NODE_ENV=production
Environment=PORT=3000

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable verdant
  fi

  # Stop any rogue standalone background process on port 3000 before restarting service
  pkill -f "tsx server.ts" 2>/dev/null || true
  systemctl restart verdant
  echo -e "${GREEN}✓ verdant.service is active and running.${NC}"
elif systemctl list-unit-files 2>/dev/null | grep -q "verdant.service"; then
  systemctl restart verdant
  echo -e "${GREEN}✓ verdant.service restarted successfully.${NC}"
fi

# Apply OS/OpenSSH CVE patches & hardening when running as root on Linux/LXC
if [[ $EUID -eq 0 ]] && [ -f "$INSTALL_DIR/scripts/harden-lxc-ssh.sh" ]; then
  echo -e "\n${CYAN}Verifying OS & OpenSSH CVE patches (CVE-2024-6387, CVE-2023-28531, CVE-2026-35385)...${NC}"
  bash "$INSTALL_DIR/scripts/harden-lxc-ssh.sh" || true
fi

# Ensure daily 4:00 AM auto-update timer/cron is active
if [ -f "$INSTALL_DIR/scripts/install-daily-autoupdate.sh" ]; then
  echo -e "\n${CYAN}Verifying daily 4:00 AM auto-update scheduler...${NC}"
  bash "$INSTALL_DIR/scripts/install-daily-autoupdate.sh" || true
fi

echo -e "\n${GREEN}========================================================================${NC}"
echo -e "${GREEN}✓ Verdant has been successfully updated!${NC}"
echo -e "Check status: ${YELLOW}systemctl status verdant${NC}"
echo -e "Live logs:    ${YELLOW}journalctl -u verdant -f -n 30${NC}"
echo -e "${GREEN}========================================================================${NC}"
