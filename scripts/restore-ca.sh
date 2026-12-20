#!/usr/bin/env bash
# Morfira — restore the certificate authority of the HTTPS proxy from a backup (Apps ADR 0586).
#
# Purpose: Without a domain name Caddy issues the server certificate from a CA of its own, whose root
# is installed on every device. If the volume `caddy_data` was lost, Caddy silently created a NEW
# CA, and all devices are locked out (the operations check reports "Wurzelzertifikat
# gewechselt" (root certificate changed)). With the backed-up CA they trust the instance again, without anyone having to touch a
# device.
#
# Procedure (spike V3, 2026-12-03, proven with a throwaway Caddy):
#   1. decrypt tls_ca.tgz.gpg (gpg asks for the operator's passphrase),
#   2. stop the proxy,
#   3. restore the CA AND discard the issued server certificates. Otherwise Caddy would
#      keep presenting the certificate of the new CA until it expires.
#   4. start the proxy and name the fingerprint of the root.
#
#   Usage: scripts/restore-ca.sh backups/morfira-<timestamp> [--yes]
set -euo pipefail
umask 077

cd "$(dirname "$0")/.."
ENV_FILE=".env"

# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh

[[ -n "${1:-}" ]] || { t restore_ca.aufruf >&2; exit 1; }
SRC="$1"
ASSUME_YES="${2:-}"
[[ -f "$SRC/tls_ca.tgz.gpg" ]] || {
  t restore_ca.archiv_fehlt "$SRC"
  exit 1
}
[[ -f "$ENV_FILE" ]] || { t restore_ca.env_fehlt "$ENV_FILE"; exit 1; }
command -v gpg >/dev/null || { t restore_ca.gpg_fehlt; exit 1; }

# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
# READ the build form of the running bundle, do not set it (like restore.sh and upgrade.sh).
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
dc() { docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" "$@"; }

TLS_CT="$(dc ps -q tls-proxy 2>/dev/null || true)"
DB_CT="$(dc ps -q db 2>/dev/null || true)"
[[ -n "$TLS_CT" ]] || { t restore_ca.proxy_laeuft_nicht; exit 1; }
[[ -n "$DB_CT" ]] || { t restore_ca.db_laeuft_nicht; exit 1; }
TOOL_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$DB_CT")"

if [[ "$ASSUME_YES" != "--yes" ]]; then
  t restore_ca.warnung "$SRC"
  read -r -p "$(t restore_ca.frage) " ans
  [[ "$ans" == "ca" ]] || { t restore_ca.abgebrochen; exit 1; }
fi

KLAR="$(mktemp)"
trap 'shred -u "$KLAR" 2>/dev/null || rm -f "$KLAR"' EXIT
t restore_ca.entschluesseln
gpg --quiet --decrypt "$SRC/tls_ca.tgz.gpg" > "$KLAR"
tar tzf - < "$KLAR" | grep -q '^authorities/local/root.crt$' \
  || { t restore_ca.keine_wurzel; exit 1; }

t restore_ca.zurueckspielen
dc stop tls-proxy >/dev/null
docker run --rm --volumes-from "$TLS_CT" "$TOOL_IMAGE" rm -rf /data/caddy/certificates/local
docker run --rm -i --volumes-from "$TLS_CT" "$TOOL_IMAGE" tar xzf - -C /data/caddy/pki < "$KLAR"
dc start tls-proxy >/dev/null

t restore_ca.fertig
if command -v openssl >/dev/null; then
  FP="$(tar xzf - -O authorities/local/root.crt < "$KLAR" | openssl x509 -noout -fingerprint -sha256 | cut -d= -f2)"
  t restore_ca.wurzel "$FP"
fi
t restore_ca.betriebs_check
