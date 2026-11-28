#!/usr/bin/env bash

# Verdant Proxmox LXC Installation Script
# This script is intended to be run inside a Debian/Ubuntu LXC.

set -e

# --- Configuration ---
APP_DIR="/opt/verdant"
NODE_VERSION="24"

# --- System Update ---
echo "Updating system..."
apt-get update
apt-get upgrade -y --with-new-pkgs

# --- Install Dependencies ---
echo "Installing dependencies..."
apt-get install -y curl git build-essential python3 unattended-upgrades

# --- Install Node.js ---
echo "Installing Node.js v${NODE_VERSION}..."
curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash -
apt-get install -y nodejs
npm install -g npm@latest >/dev/null 2>&1 || true

# --- Setup Application ---
echo "Setting up Verdant application in ${APP_DIR}..."
mkdir -p ${APP_DIR}
git clone https://github.com/riquitinchiquitin-lab/verdant.git ${APP_DIR}

# --- Install NPM Packages ---
cd ${APP_DIR}
cp .env.example .env
echo "Installing NPM dependencies..."
npm install
echo "Building the application..."
npm run build


# --- Setup Systemd Service ---
echo "Creating systemd service..."
cat <<EOF > /etc/systemd/system/verdant.service
[Unit]
Description=Verdant Plant Management System
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=${APP_DIR}
ExecStart=/usr/bin/npm start
Restart=always
Environment=NODE_ENV=production
Environment=PORT=3000

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable verdant
# systemctl start verdant # Don't start yet, might need env vars

# --- Harden LXC & OpenSSH (CVE-2024-6387, CVE-2023-28531, CVE-2026-35385) ---
echo "Applying LXC & OpenSSH security patches and hardening..."
bash ${APP_DIR}/scripts/harden-lxc-ssh.sh || true

# --- Install Daily 4:00 AM Auto-Update Timer ---
echo "Installing daily 4:00 AM auto-update timer..."
bash ${APP_DIR}/scripts/install-daily-autoupdate.sh || true

echo "Installation complete!"
echo "Please configure your .env file in ${APP_DIR} and then run: systemctl start verdant"
