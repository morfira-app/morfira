#!/usr/bin/env bash
# Morfira — guard: files on disk survive an upgrade.
#
# Rule: every directory that the core writes to disk from the factory (settings with a
# `./data/…` default: note attachments, vault mirror) lies in the bundle on a **named volume**.
#
# Why a guard of its own: the database keeps its metadata, the container file system does not.
# If the volume is missing, every note survives the next `up --build` — and every embedded image becomes
# a 404. The error is visible only weeks later, at the first upgrade, and then it is
# no longer repairable.
#
# Rule 2: a volume written to by a service running **without root** is handed over before its start by
# a one-off service (same volume name, `depends_on … service_completed_successfully`).
# Docker takes over permissions from the image only when a volume is first created — an older one belonged to
# root, and Core could never save an attachment (2026-10-05). Having a volume is not enough;
# one must also be allowed to write into it.
#
# Runs in the root CI (job `bundle`) and locally: scripts/check-compose-persistence.sh
set -euo pipefail

cd "$(dirname "$0")/.."

export DB_PASSWORD=dummy JWT_SECRET=dummy COOKIE_SECRET=dummy \
  CORE_ENCRYPTION_KEY=dummy CORE_API_KEY=dummy CORE_ADMIN_KEY=dummy \
  APPS_CORS_ORIGIN=https://dummy.example

# The service whose default paths are checked, and its working directory in the image.
SERVICE="core-backend"
WORKDIR="/app"
SEED="morfira-core/backend/app/db/seed_data.py"

PYCODE=$(cat << 'PY'
import json, re, sys

service, workdir, seed_path = sys.argv[1], sys.argv[2], sys.argv[3]
compose = json.load(sys.stdin)
svc = compose["services"].get(service)
if svc is None:
    print(f"✗ Service {service} is missing in Compose")
    sys.exit(1)

# All target paths of the mounts of this service (named volumes and bind mounts).
mounts = [m.get("target", "") for m in svc.get("volumes", []) if m.get("target")]

# The default paths from the settings seed: `value="./data/…"`.
seed = open(seed_path, encoding="utf-8").read()
defaults = sorted(set(re.findall(r'value="(\./data/[^"]+)"', seed)))
if not defaults:
    print(f"✗ No ./data default paths found in {seed_path} — the guard checks nothing")
    sys.exit(1)

errors = []
for default in defaults:
    absolute = f"{workdir}/{default[2:]}"
    if not any(absolute == m or absolute.startswith(f"{m.rstrip('/')}/") for m in mounts):
        errors.append(f"{default} (in the container {absolute}) is on no volume of {service}")

if errors:
    print("✗ Files on disk without a volume:")
    for e in errors:
        print(f"    - {e}")
    print(f"    existing mounts: {mounts or '(none)'}")
    sys.exit(1)
print(f"✓ Persistence: {len(defaults)} default path(s) of {service} are on a volume")

# Rule 2 — who writes into it? The service runs as image USER (not root); every named volume
# must have been handed over beforehand by a one-off service that it waits for.
volumes = [m.get("source") for m in svc.get("volumes", []) if m.get("type") == "volume"]
deps = svc.get("depends_on") or {}
prepared = set()
for dep, cond in deps.items():
    if (cond or {}).get("condition") != "service_completed_successfully":
        continue
    init = compose["services"].get(dep, {})
    if str(init.get("user", "")) not in ("0", "root"):
        continue
    prepared.update(m.get("source") for m in init.get("volumes", []) if m.get("type") == "volume")
missing = [v for v in volumes if v not in prepared]
if missing:
    print(f"✗ {service} writes as non-root into volumes that nobody hands over first: {missing}")
    print("    Fix: a one-off service as root with chown on the volume, core-backend waits for it")
    sys.exit(1)
print(f"✓ Write access: {len(volumes)} volume(s) of {service} are handed over before the start")
PY
)

docker compose -f docker-compose.morfira.yml config --format json \
  | python3 -c "$PYCODE" "$SERVICE" "$WORKDIR" "$SEED"
