#!/usr/bin/env bash
# Morfira — guard: container hardening and proxy trust of the bundle.
#
# Rule 1: EVERY service carries `no-new-privileges` and a PID limit — in every build form, also in the
#          overlays that bring services of their own (proxy, embedder). Until 2026-09 the
#          suite Compose had neither, while Core's own prod Compose had long set it.
# Rule 2: Services that demonstrably run without root drop all capabilities (`cap_drop: ALL`).
#          The list is below; whoever switches a service to root must take it out here —
#          and justify why.
# Rule 3: Every third-party image is pinned to a digest — in Compose (`image:`) and in the
#          Dockerfiles (`FROM` and `COPY --from=<image>`), and `:latest` appears nowhere. A moving tag
#          means: what a `pull` or a build brings is decided by the tag of the day, not by a commit —
#          and for a released image nobody could name the source code of the packages it carries
#          (Apps ADR 0631). Raising the pins: scripts/base-images.sh --update.
# Rule 4 (Apps ADR 0177): The Apps backend trusts exactly as many proxy tiers as the build form
#          puts in front of it — 1 without, 2 with TLS overlay —, and under TLS the frontend ports are closed.
#          Too few tiers lump all clients into ONE rate limit (that is how the HTTPS instance ran until
#          2026-09-24); too many or an open path past nginx make the address forgeable.
# Rule 5 (Apps ADR 0311): Without the prod overlay the frontends publish only on 127.0.0.1. There
#          runs the dev mode with dev login over HTTP; on all interfaces a
#          shared password would have stood in plaintext on the network. For the network there are TLS overlay and prod overlay.
#
# Runs in the root CI (job `bundle`) and locally: scripts/check-compose-haertung.sh
set -euo pipefail

cd "$(dirname "$0")/.."

# Fill mandatory variables (`:?`) with dummies only for parsing — nothing is started.
export DB_PASSWORD=dummy JWT_SECRET=dummy COOKIE_SECRET=dummy \
  CORE_ENCRYPTION_KEY=dummy CORE_API_KEY=dummy CORE_ADMIN_KEY=dummy \
  APPS_CORS_ORIGIN=https://dummy.example MORFIRA_SITE=dummy.example
# What is checked is the default, not a value from the environment of whoever starts the script.
unset APPS_TRUST_PROXY_HOPS APPS_HTTP_BIND CORE_HTTP_BIND

# Demonstrably run without root (image `USER`; on 2026-09-24 CapPrm/CapEff = 0 on every process).
NON_ROOT='apps-backend,solver,core-backend,core-frontend'

# stdin carries the compose JSON, hence the Python code comes as a -c argument (not via heredoc stdin).
PYCODE=$(cat << 'PY'
import json, re, sys

label, non_root, mode = sys.argv[1], set(sys.argv[2].split(",")), sys.argv[3]
tls = mode == "tls"
services = json.load(sys.stdin)["services"]
digest = re.compile(r"@sha256:[0-9a-f]{64}$")
errors = []
for name, svc in sorted(services.items()):
    if "no-new-privileges:true" not in (svc.get("security_opt") or []):
        errors.append(f"{name}: without security_opt no-new-privileges:true")
    pids = svc.get("pids_limit")
    if not isinstance(pids, int) or pids <= 0:
        errors.append(f"{name}: without a PID limit (pids_limit, is: {pids!r})")
    if name in non_root and "ALL" not in (svc.get("cap_drop") or []):
        errors.append(f"{name}: runs without root but does not drop all capabilities (cap_drop: [ALL])")
    image = svc.get("image")
    if image and "build" not in svc and not digest.search(image):
        errors.append(f"{name}: image not pinned to a digest ({image})")

missing = non_root - services.keys()
if missing:
    errors.append(f"services from the non-root list are missing in Compose: {sorted(missing)} — update the list")

hops = (services.get("apps-backend", {}).get("environment") or {}).get("TRUST_PROXY_HOPS")
expected = "2" if tls else "1"
if str(hops) != expected:
    errors.append(f"apps-backend: TRUST_PROXY_HOPS is {hops!r}, expected {expected!r} (proxy hops of the build form)")
if tls:
    for fe in ("apps-frontend", "core-frontend"):
        if services.get(fe, {}).get("ports"):
            errors.append(f"{fe}: still publishes ports under TLS — a way around Caddy makes the client address forgeable")

if mode == "dev":
    for fe in ("apps-frontend", "core-frontend"):
        for port in services.get(fe, {}).get("ports") or []:
            if port.get("host_ip") != "127.0.0.1":
                errors.append(f"{fe}: publishes without the prod overlay on {port.get('host_ip') or 'all interfaces'} — by default only 127.0.0.1")

if errors:
    print(f"✗ {label}:")
    for e in errors:
        print(f"    - {e}")
    sys.exit(1)
print(f"✓ {label}: {len(services)} services hardened, images pinned, TRUST_PROXY_HOPS={expected}")
PY
)

fail=0
check() {
  local label="$1" mode="$2"; shift 2
  docker compose "$@" config --format json | python3 -c "$PYCODE" "$label" "$NON_ROOT" "$mode" || fail=1
}

BASE=(-f docker-compose.morfira.yml)
PROD=(-f docker-compose.morfira.prod.yml)
TLS=(-f docker-compose.morfira.tls.yml)
EMB=(-f docker-compose.morfira.embedder.yml)
EIN=(-f docker-compose.morfira.einvoice.yml)
BLK=(-f docker-compose.morfira.blick.yml)
DIK=(-f docker-compose.morfira.diktat.yml)
check "Base Compose" dev "${BASE[@]}"
check "Base + prod" plain "${BASE[@]}" "${PROD[@]}"
check "Base + TLS (HTTPS without prod)" tls "${BASE[@]}" "${TLS[@]}"
check "Base + prod + TLS" tls "${BASE[@]}" "${PROD[@]}" "${TLS[@]}"
check "Base + embedder" dev "${BASE[@]}" "${EMB[@]}"
check "Base + prod + TLS + embedder" tls "${BASE[@]}" "${PROD[@]}" "${TLS[@]}" "${EMB[@]}"
check "Base + e-invoice validation service" dev "${BASE[@]}" "${EIN[@]}"
check "Base + prod + TLS + embedder + validation service" tls "${BASE[@]}" "${PROD[@]}" "${TLS[@]}" "${EMB[@]}" "${EIN[@]}"
# Service “Blick” (Apps ADR 0396): a browser — hardened like everything else, precisely because it loads pages.
check "Base + Blick" dev "${BASE[@]}" "${BLK[@]}"
check "Full setup + Blick" tls "${BASE[@]}" "${PROD[@]}" "${TLS[@]}" "${EMB[@]}" "${EIN[@]}" "${BLK[@]}"
# Dictation (Apps ADR 0522): one third-party image, three services — pinned and hardened like everything else.
check "Base + dictation" dev "${BASE[@]}" "${DIK[@]}"
check "Full setup + Blick + dictation" tls "${BASE[@]}" "${PROD[@]}" "${TLS[@]}" "${EMB[@]}" "${EIN[@]}" "${BLK[@]}" "${DIK[@]}"

# Rule 3 in the Dockerfiles: base images (`FROM`) and tool images from which only is copied
# (`COPY --from=<registry/image>`) carry a version AND a digest, never `:latest`. Build stages
# (`FROM deps`) are names, not images, and are skipped.
df_fail=0
while IFS= read -r df; do
  stages="$(grep -ioE '^FROM[[:space:]]+[^[:space:]]+[[:space:]]+AS[[:space:]]+[^[:space:]]+' "$df" | awk '{print tolower($4)}')"
  while IFS= read -r ref; do
    [[ -z "$ref" ]] && continue
    grep -qx "$(printf '%s' "$ref" | tr '[:upper:]' '[:lower:]')" <<< "$stages" && continue
    if [[ ! "$ref" =~ :[^:@/]+@sha256:[0-9a-f]{64}$ || "$ref" == *":latest@"* ]]; then
      echo "✗ $df: base image $ref is not pinned to version + digest (scripts/base-images.sh --update)"; df_fail=1
    fi
  done < <(grep -iE '^FROM[[:space:]]' "$df" | awk '{print $2}')
  while IFS= read -r ref; do
    [[ -z "$ref" ]] && continue
    grep -qx "$(printf '%s' "$ref" | tr '[:upper:]' '[:lower:]')" <<< "$stages" && continue
    if [[ ! "$ref" =~ :[^:@/]+@sha256:[0-9a-f]{64}$ || "$ref" == *":latest@"* ]]; then
      echo "✗ $df: COPY --from=$ref is not pinned to version + digest"; df_fail=1
    fi
  done < <(grep -oE -- '--from=[^[:space:]]+' "$df" | sed 's/^--from=//')
done < <(find . -name Dockerfile -not -path '*/node_modules/*' | sort)
if [[ $df_fail -eq 0 ]]; then echo "✓ Dockerfiles: no floating images"; else fail=1; fi

# Rule 3 b: whoever installs a version-bound package in an Alpine stage (`postgresql16-client`)
# names the Alpine branch in the base tag (`node:22-alpine3.24`). On 2026-12-05 `node:22-alpine` moved to
# Alpine 3.25, which no longer carries client 16 — the build of the Apps backend broke, an upgrade
# likewise, and every fresh build by a stranger would have too.
if python3 - <<'PY'
import pathlib, re, sys
fehler = []
for df in sorted(pathlib.Path(".").rglob("Dockerfile")):
    if "node_modules" in df.parts:
        continue
    basis, aktuell = {}, None
    for zeile in df.read_text(encoding="utf-8").splitlines():
        m = re.match(r"\s*FROM\s+(\S+)(?:\s+AS\s+(\S+))?", zeile, re.I)
        if m:
            ref = m.group(1)
            aktuell = basis.get(ref.lower(), ref)
            if m.group(2):
                basis[m.group(2).lower()] = aktuell
            continue
        if aktuell and "alpine" in aktuell and re.search(r"apk add.*\b[a-z]+\d+-[a-z]", zeile):
            if not re.search(r"alpine3\.\d+", aktuell):
                fehler.append(f"{df}: version-bound package on floating Alpine ({aktuell}): {zeile.strip()}")
for f in fehler:
    print(f"✗ {f}")
sys.exit(1 if fehler else 0)
PY
then echo "✓ Dockerfiles: version-bound Alpine packages are on a fixed branch"; else fail=1; fi

[[ $fail -eq 0 ]] || exit 1
echo "== Hardening check passed =="
