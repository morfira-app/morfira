#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Morfira — set up the return path for interventions (Apps ADR 0519)
#
# Creates a systemd user timer that runs scripts/rueckweg.sh every minute: it reports a
# heartbeat and picks up jobs that a caretaker has placed in the maintenance window (today only
# `neustart`). Without the timer the instance accepts no such job. Run as a normal user
# (the one the bundle belongs to) — not with sudo; the user needs access to Docker.
#
# So that the timer also runs without a logged-in session, the user needs “linger”
# (`loginctl enable-linger <name>`, once with administrator rights); the script says so if it is missing.
#
# The path to the script is fixed in the unit. If the bundle is moved, the timer is silent afterwards
# — the operations check says so after 10 minutes (“Rückweg meldet sich nicht”, return path does not report in); then run this script
# again at the new location.
#
#   Usage: scripts/enable-rueckweg.sh            (set up + run once)
#          scripts/enable-rueckweg.sh --aus      (remove timer)
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."
SUITE="$(pwd)"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
NAME=morfira-rueckweg

if [[ "${1:-}" == --aus ]]; then
  systemctl --user disable --now "$NAME.timer" 2>/dev/null || true
  rm -f -- "${UNIT_DIR:?}/${NAME:?}.service" "${UNIT_DIR:?}/${NAME:?}.timer"
  systemctl --user daemon-reload
  t enable_rueckweg.abgeschaltet
  exit 0
fi

mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/$NAME.service" <<UNIT
[Unit]
Description=$(t enable_rueckweg.unit_service)
Documentation=file:$SUITE/docs/BACKUP-UPGRADE.md

[Service]
Type=oneshot
ExecStart=$SUITE/scripts/rueckweg.sh
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
UNIT
cat > "$UNIT_DIR/$NAME.timer" <<UNIT
[Unit]
Description=$(t enable_rueckweg.unit_timer)

[Timer]
OnCalendar=minutely
AccuracySec=10s

[Install]
WantedBy=timers.target
UNIT

systemctl --user daemon-reload
systemctl --user enable --now "$NAME.timer"
t enable_rueckweg.eingerichtet "$NAME.timer"
if [[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != "yes" ]]; then
  t enable_rueckweg.ohne_linger "$USER" "$USER"
fi
t enable_rueckweg.erster_lauf
"$SUITE/scripts/rueckweg.sh"
