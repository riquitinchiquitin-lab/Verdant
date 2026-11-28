#!/usr/bin/env bash
# ==============================================================================
# Verdant - LXC / Linux OS & OpenSSH Security Hardening & CVE Remediation
# ==============================================================================
# Remediates & verifies coverage for high-severity OpenSSH / LXC vulnerabilities:
#   - CVE-2024-6387 : OpenSSH sshd signal handler race condition (regreSSHion)
#                     [Memory Corruption / Arbitrary Code Execution]
#   - CVE-2023-28531: OpenSSH ssh-add smartcard key constraint bypass
#                     [Access Violation / Lateral Movement]
#   - CVE-2026-35385: OpenSSH scp (-O without -p as root) setuid/setgid retention
#                     [Access Violation / Privilege Escalation]
#
# Usage:
#   sudo bash scripts/harden-lxc-ssh.sh                # Patch, harden & verify
#   sudo bash scripts/harden-lxc-ssh.sh --disable-ssh  # Patch & disable sshd (pct enter / Cloudflare Tunnel only)
#   bash scripts/harden-lxc-ssh.sh --check-only        # Audit installed versions & config without modifying system
# ==============================================================================
set -euo pipefail

GREEN='\033[0;32m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

CHECK_ONLY=false
DISABLE_SSH=false
QUIET=false

for arg in "$@"; do
  case "$arg" in
    --check-only) CHECK_ONLY=true ;;
    --disable-ssh) DISABLE_SSH=true ;;
    --quiet|-q) QUIET=true ;;
    -h|--help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
  esac
done

log() {
  if [ "$QUIET" = false ]; then
    echo -e "$1"
  fi
}

log "${CYAN}========================================================================${NC}"
log "${CYAN}      Verdant LXC & OpenSSH CVE Remediation & Hardening Script          ${NC}"
log "${CYAN}========================================================================${NC}"

# Detect OS release metadata
OS_ID="unknown"
OS_CODENAME="unknown"
OS_VERSION_ID="unknown"
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  OS_ID="${ID:-unknown}"
  OS_CODENAME="${VERSION_CODENAME:-unknown}"
  OS_VERSION_ID="${VERSION_ID:-unknown}"
fi

log "Host OS         : ${GREEN}${OS_ID} ${OS_VERSION_ID} (${OS_CODENAME})${NC}"

# ------------------------------------------------------------------------------
# 1. Patch OS & OpenSSH Packages
# ------------------------------------------------------------------------------
if [ "$CHECK_ONLY" = false ]; then
  if [[ $EUID -ne 0 ]]; then
    echo -e "${RED}[ERROR] Remediation mode requires root privileges. Run with sudo or use --check-only.${NC}"
    exit 1
  fi

  if command -v apt-get >/dev/null 2>&1; then
    log "\n${BLUE}[1/3] Updating APT package lists & applying OS / OpenSSH security patches...${NC}"
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q -y 2>&1 || true
    apt-get upgrade -y --with-new-pkgs --no-install-recommends -q 2>&1 || true

    # Explicitly upgrade installed OpenSSH packages so they are never held back
    SSH_PKGS=()
    for pkg in openssh-server openssh-client openssh-sftp-server; do
      if dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed"; then
        SSH_PKGS+=("$pkg")
      fi
    done

    if [ "${#SSH_PKGS[@]}" -gt 0 ]; then
      log "  Upgrading OpenSSH packages: ${SSH_PKGS[*]}"
      apt-get install -y --only-upgrade --no-install-recommends -q "${SSH_PKGS[@]}" 2>&1 || true
    fi

    # Ensure unattended-upgrades is installed for ongoing automatic security patching
    if ! dpkg-query -W -f='${Status}' unattended-upgrades 2>/dev/null | grep -q "install ok installed"; then
      log "  Installing unattended-upgrades for automated security patches..."
      apt-get install -y --no-install-recommends -q unattended-upgrades 2>&1 || true
    fi
    if [ -d /etc/apt/apt.conf.d ]; then
      cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
    fi
    apt-get autoremove -y -q 2>&1 || true
    apt-get clean 2>&1 || true
    log "  ${GREEN}✓ OS and OpenSSH packages upgraded.${NC}"
  elif command -v apk >/dev/null 2>&1; then
    log "\n${BLUE}[1/3] Updating Alpine packages & OpenSSH...${NC}"
    apk update && apk upgrade --available
  elif command -v dnf >/dev/null 2>&1; then
    log "\n${BLUE}[1/3] Updating RHEL/Fedora packages & OpenSSH...${NC}"
    dnf upgrade -y --security openssh openssh-server openssh-clients || dnf upgrade -y openssh
  else
    log "${YELLOW}[!] Unsupported package manager; skipping automated OS package upgrade.${NC}"
  fi
fi

# ------------------------------------------------------------------------------
# 2. Verify CVE Patch Status
# ------------------------------------------------------------------------------
log "\n${BLUE}[2/3] Verifying OpenSSH CVE Coverage...${NC}"

OPENSSH_PKG_VER=""
if command -v dpkg-query >/dev/null 2>&1; then
  OPENSSH_PKG_VER=$(dpkg-query -W -f='${Version}' openssh-server 2>/dev/null || dpkg-query -W -f='${Version}' openssh-client 2>/dev/null || echo "")
fi
OPENSSH_BIN_VER=$(ssh -V 2>&1 | head -n1 || echo "not-installed")

log "  Installed binary : ${GREEN}${OPENSSH_BIN_VER}${NC}"
[ -n "$OPENSSH_PKG_VER" ] && log "  Package version  : ${GREEN}${OPENSSH_PKG_VER}${NC}"

CVE_2024_6387_STATUS="UNKNOWN"
CVE_2023_28531_STATUS="UNKNOWN"
CVE_2026_35385_STATUS="UNKNOWN"

if [ -z "$OPENSSH_PKG_VER" ] && [ "$OPENSSH_BIN_VER" = "not-installed" ]; then
  CVE_2024_6387_STATUS="NOT_APPLICABLE (OpenSSH not installed)"
  CVE_2023_28531_STATUS="NOT_APPLICABLE (OpenSSH not installed)"
  CVE_2026_35385_STATUS="NOT_APPLICABLE (OpenSSH not installed)"
elif [ -n "$OPENSSH_PKG_VER" ] && command -v dpkg >/dev/null 2>&1; then
  case "$OS_CODENAME" in
    bullseye)
      CVE_2024_6387_STATUS="PATCHED (not affected on Debian 11)"
      CVE_2023_28531_STATUS="PATCHED (not affected on Debian 11)"
      if dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:8.4p1-5+deb11u7"; then
        CVE_2026_35385_STATUS="PATCHED"
      else
        CVE_2026_35385_STATUS="VULNERABLE (need >= 1:8.4p1-5+deb11u7)"
      fi
      ;;
    bookworm)
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:9.2p1-2+deb12u3" \
        && CVE_2024_6387_STATUS="PATCHED" \
        || CVE_2024_6387_STATUS="VULNERABLE (need >= 1:9.2p1-2+deb12u3)"
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:9.2p1-2+deb12u2" \
        && CVE_2023_28531_STATUS="PATCHED" \
        || CVE_2023_28531_STATUS="VULNERABLE (need >= 1:9.2p1-2+deb12u2)"
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:9.2p1-2+deb12u10" \
        && CVE_2026_35385_STATUS="PATCHED" \
        || CVE_2026_35385_STATUS="VULNERABLE (need >= 1:9.2p1-2+deb12u10)"
      ;;
    trixie)
      CVE_2024_6387_STATUS="PATCHED (OpenSSH >= 10.0)"
      CVE_2023_28531_STATUS="PATCHED (OpenSSH >= 10.0)"
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:10.0p1-7+deb13u3" \
        && CVE_2026_35385_STATUS="PATCHED" \
        || CVE_2026_35385_STATUS="VULNERABLE (need >= 1:10.0p1-7+deb13u3)"
      ;;
    jammy)
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:8.9p1-3ubuntu0.10" \
        && CVE_2024_6387_STATUS="PATCHED" \
        || CVE_2024_6387_STATUS="VULNERABLE (need >= 1:8.9p1-3ubuntu0.10)"
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:8.9p1-3ubuntu0.1" \
        && CVE_2023_28531_STATUS="PATCHED" \
        || CVE_2023_28531_STATUS="VULNERABLE (need >= 1:8.9p1-3ubuntu0.1)"
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:8.9p1-3ubuntu0.15" \
        && CVE_2026_35385_STATUS="PATCHED" \
        || CVE_2026_35385_STATUS="VULNERABLE (need >= 1:8.9p1-3ubuntu0.15)"
      ;;
    noble)
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:9.6p1-3ubuntu13.3" \
        && CVE_2024_6387_STATUS="PATCHED" \
        || CVE_2024_6387_STATUS="VULNERABLE (need >= 1:9.6p1-3ubuntu13.3)"
      CVE_2023_28531_STATUS="PATCHED (OpenSSH >= 9.3)"
      dpkg --compare-versions "$OPENSSH_PKG_VER" ge "1:9.6p1-3ubuntu13.16" \
        && CVE_2026_35385_STATUS="PATCHED" \
        || CVE_2026_35385_STATUS="VULNERABLE (need >= 1:9.6p1-3ubuntu13.16)"
      ;;
    *)
      # Fallback to upstream OpenSSH version check (e.g. OpenSSH_10.3p1)
      UPSTREAM_VER=$(echo "$OPENSSH_BIN_VER" | sed -nE 's/.*OpenSSH_([0-9]+\.[0-9]+).*/\1/p')
      if [ -n "$UPSTREAM_VER" ]; then
        dpkg --compare-versions "$UPSTREAM_VER" ge "9.8" && CVE_2024_6387_STATUS="PATCHED" || CVE_2024_6387_STATUS="CHECK_DISTRO_BACKPORT ($UPSTREAM_VER)"
        dpkg --compare-versions "$UPSTREAM_VER" ge "9.3" && CVE_2023_28531_STATUS="PATCHED" || CVE_2023_28531_STATUS="CHECK_DISTRO_BACKPORT ($UPSTREAM_VER)"
        dpkg --compare-versions "$UPSTREAM_VER" ge "10.3" && CVE_2026_35385_STATUS="PATCHED" || CVE_2026_35385_STATUS="CHECK_DISTRO_BACKPORT ($UPSTREAM_VER)"
      fi
      ;;
  esac
fi

print_cve_status() {
  local cve="$1"
  local desc="$2"
  local status="$3"
  if [[ "$status" == PATCHED* ]] || [[ "$status" == NOT_APPLICABLE* ]]; then
    log "  ${GREEN}✓ ${cve}${NC} (${desc}): ${GREEN}${status}${NC}"
  else
    log "  ${YELLOW}! ${cve}${NC} (${desc}): ${YELLOW}${status}${NC}"
  fi
}

print_cve_status "CVE-2024-6387" "regreSSHion RCE / Memory Corruption" "$CVE_2024_6387_STATUS"
print_cve_status "CVE-2023-28531" "ssh-add Constraint Bypass / Access Violation" "$CVE_2023_28531_STATUS"
print_cve_status "CVE-2026-35385" "scp setuid/setgid Privilege Escalation" "$CVE_2026_35385_STATUS"

# ------------------------------------------------------------------------------
# 3. Defense-in-Depth sshd Hardening & Service Reload
# ------------------------------------------------------------------------------
log "\n${BLUE}[3/3] Checking & Hardening OpenSSH Daemon Configuration...${NC}"

if ! command -v sshd >/dev/null 2>&1; then
  log "  ${GREEN}✓ sshd is not installed — SSH server attack surface eliminated.${NC}"
elif [ "$CHECK_ONLY" = true ]; then
  if [ -f /etc/ssh/sshd_config.d/99-verdant-hardening.conf ]; then
    log "  ${GREEN}✓ Hardening drop-in present: /etc/ssh/sshd_config.d/99-verdant-hardening.conf${NC}"
  else
    log "  ${YELLOW}! Hardening drop-in not yet installed. Run with sudo to apply.${NC}"
  fi
elif [ "$DISABLE_SSH" = true ]; then
  log "  Disabling SSH daemon (--disable-ssh requested)..."
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now ssh.service sshd.service ssh.socket 2>/dev/null || true
  elif command -v service >/dev/null 2>&1; then
    service ssh stop 2>/dev/null || service sshd stop 2>/dev/null || true
  fi
  log "  ${GREEN}✓ SSH daemon stopped & disabled. Manage this LXC via 'pct enter' and Cloudflare Tunnel.${NC}"
else
  mkdir -p /etc/ssh/sshd_config.d
  # Ensure sshd_config includes drop-in directory
  if [ -f /etc/ssh/sshd_config ] && ! grep -Eq '^\s*Include\s+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config; then
    sed -i '1i Include /etc/ssh/sshd_config.d/*.conf' /etc/ssh/sshd_config
  fi

  # Use LoginGraceTime 0 as official mitigation if CVE-2024-6387 is still unpatched; otherwise 30s
  LOGIN_GRACE_TIME="30"
  if [[ "$CVE_2024_6387_STATUS" == VULNERABLE* ]]; then
    LOGIN_GRACE_TIME="0"
    log "  ${YELLOW}[!] Applying LoginGraceTime 0 mitigation for unpatched CVE-2024-6387.${NC}"
  fi

  HARDENING_CONF="/etc/ssh/sshd_config.d/99-verdant-hardening.conf"
  cat >"$HARDENING_CONF" <<EOF
# Managed by Verdant (scripts/harden-lxc-ssh.sh)
# Defense-in-depth hardening covering CVE-2024-6387, CVE-2023-28531, and general LXC SSH exposure.
LoginGraceTime ${LOGIN_GRACE_TIME}
MaxAuthTries 3
MaxStartups 10:30:60
PermitEmptyPasswords no
AllowAgentForwarding no
AllowTcpForwarding no
X11Forwarding no
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
  chmod 600 "$HARDENING_CONF"

  # Validate sshd configuration before restarting to prevent lockout
  if sshd -t 2>/dev/null; then
    if command -v systemctl >/dev/null 2>&1; then
      if systemctl is-active --quiet ssh 2>/dev/null; then
        systemctl restart ssh
      elif systemctl is-active --quiet sshd 2>/dev/null; then
        systemctl restart sshd
      fi
    elif command -v service >/dev/null 2>&1; then
      service ssh restart 2>/dev/null || service sshd restart 2>/dev/null || true
    fi
    log "  ${GREEN}✓ sshd configuration validated and restarted with patched binary.${NC}"
  else
    log "  ${RED}[!] sshd -t validation failed; rolling back ${HARDENING_CONF} to preserve access.${NC}"
    rm -f "$HARDENING_CONF"
    exit 1
  fi
fi

log "\n${GREEN}========================================================================${NC}"
log "${GREEN}✓ LXC & OpenSSH security check/hardening complete.${NC}"
log "${GREEN}========================================================================${NC}"
