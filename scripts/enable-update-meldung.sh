#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Morfira — set up the daily update report (Apps ADR 0378)
#
# Creates a systemd user timer that runs scripts/meldung-updates.sh daily, and reports
# once right away. After that the operations check shows under “Updates” whether Morfira, the operating system and
# Docker are up to date. Run as a normal user (the one the bundle belongs to) — not with sudo.
#
# So that the timer also runs without a logged-in session, the user needs “linger”
# (`loginctl enable-linger <name>`, once with administrator rights); the script says so if it is missing.
#
#   Usage: scripts/enable-update-meldung.sh            (set up + report once)
#          scripts/enable-update-meldung.sh --aus      (remove timer)
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."
SUITE="$(pwd)"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
NAME=morfira-update-meldung

if [[ "${1:-}" == --aus ]]; then
  systemctl --user disable --now "$NAME.timer" 2>/dev/null || true
  rm -f "$UNIT_DIR/$NAME.service" "$UNIT_DIR/$NAME.timer"
  systemctl --user daemon-reload
  t enable_update_meldung.abgeschaltet
  exit 0
fi

mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/$NAME.service" <<EOF
[Unit]
Description=$(t enable_update_meldung.unit_service)
Documentation=file:$SUITE/docs/BACKUP-UPGRADE.md

[Service]
Type=oneshot
ExecStart=$SUITE/scripts/meldung-updates.sh
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
EOF
cat > "$UNIT_DIR/$NAME.timer" <<EOF
[Unit]
Description=$(t enable_update_meldung.unit_timer)

[Timer]
OnCalendar=*-*-* 06:30:00
Persistent=true
RandomizedDelaySec=600

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "$NAME.timer"
t enable_update_meldung.eingerichtet "$NAME.timer"
if [[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != "yes" ]]; then
  t enable_update_meldung.ohne_linger "$USER" "$USER"
fi
t enable_update_meldung.erste_meldung
"$SUITE/scripts/meldung-updates.sh"
