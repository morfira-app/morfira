#!/usr/bin/env bash
# Morfira — guard: restart resilience of the bundle.
#
# Two rules, one pass through the same Compose combinations.
#
# Rule 1: EVERY long-running service of the bundle carries `restart: unless-stopped` — also in the base Compose
# (the documented evaluation path), not only in the prod overlay. The target segment is the Mittelstand (small and medium-sized businesses)
# without IT: a host reboot must not leave the suite down. The only exception: one-shot services
# (apps-migrate, core-migrate, core-data-init) with `restart: "no"`.
#
# Rule 2 (ADR 0144, spike V6): EVERY service carries a **capped** log rotation. Docker collects
# stdout without limit, and since the structured request log the bundle writes one
# line per request — an instance that updates itself unattended must not fill its own disk
# (62 GB in two days was the lesson once already).
#
# Runs in the root CI (job `bundle`) and locally: scripts/check-compose-restart.sh
set -euo pipefail

cd "$(dirname "$0")/.."

# Fill mandatory variables (`:?`) with dummies only for parsing — nothing is started.
export DB_PASSWORD=dummy JWT_SECRET=dummy COOKIE_SECRET=dummy \
  CORE_ENCRYPTION_KEY=dummy CORE_API_KEY=dummy CORE_ADMIN_KEY=dummy \
  APPS_CORS_ORIGIN=https://dummy.example MORFIRA_SITE=dummy.example

ONE_SHOT='apps-migrate,core-migrate,core-data-init,diktat-modell-init,diktat-modell'

# stdin carries the compose JSON, hence the Python code comes as a -c argument (not via heredoc stdin).
PYCODE=$(cat << 'PY'
import json, sys

label, one_shot = sys.argv[1], set(sys.argv[2].split(","))
services = json.load(sys.stdin)["services"]
errors = []
for name, svc in sorted(services.items()):
    restart = svc.get("restart")
    if name in one_shot:
        if restart not in (None, "no"):
            errors.append(f"{name}: one-off service must have restart no (is: {restart!r})")
    elif restart != "unless-stopped":
        errors.append(f"{name}: long-running service without restart unless-stopped (is: {restart!r})")

    logging = svc.get("logging") or {}
    options = logging.get("options") or {}
    if not options.get("max-size") or not options.get("max-file"):
        errors.append(f"{name}: without capped log rotation (max-size/max-file)")
if errors:
    print(f"✗ {label}:")
    for e in errors:
        print(f"    - {e}")
    sys.exit(1)
print(f"✓ {label}: all {len(services)} services restart-compliant with capped logs")
PY
)

check() {
  local label="$1"; shift
  docker compose "$@" config --format json | python3 -c "$PYCODE" "$label" "$ONE_SHOT"
}

check "Base Compose (evaluation path)" -f docker-compose.morfira.yml
check "Base + prod overlay (installation path)" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.prod.yml
# The TLS overlay brings a further long-running service into the bundle with the proxy. Without this line
# it would be the only one that a host reboot left down — and it is precisely the entrance.
check "Base + prod + TLS overlay (HTTPS path)" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.prod.yml -f docker-compose.morfira.tls.yml
# TLS is not tied to the prod overlay: whoever installed without prod (base Compose runs
# AUTH_PROVIDER=local) should still be able to switch on HTTPS -- `scripts/enable-tls.sh`
# takes over the active composition instead of forcing prod. This combination is thus a
# real operating state and deserves to be checked just as well.
check "Base + TLS overlay (HTTPS without prod)" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.tls.yml
# The embedder overlay adds the local embedding service. It too
# is a long-running service: a host reboot must not leave the knowledge base without an embedder, otherwise
# it accepts no content at the next save.
check "Base + embedder overlay (sovereign embedding)" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.embedder.yml
check "Base + prod + TLS + embedder (full setup)" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.prod.yml \
  -f docker-compose.morfira.tls.yml -f docker-compose.morfira.embedder.yml
# The validation service for e-invoices (Apps ADR 0316): if it drops out after a restart, the
# step `e_invoice` only reports “nicht geprüft” (not validated) — no error, but a silent loss of validation.
check "Base + e-invoice validation service" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.einvoice.yml
# The service “Blick” (Apps ADR 0396): if it drops out after a restart, `look_at_page` only reports
# “nicht verfügbar” (not available) — the assistant then builds blind again.
check "Base + Blick service" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.blick.yml
# Dictation (Apps ADR 0522): if the transcription service drops out after a restart, only the
# button is missing in the notebook — no error, but whoever dictates is left without it.
check "Base + dictation" \
  -f docker-compose.morfira.yml -f docker-compose.morfira.diktat.yml
