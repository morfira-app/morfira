#!/usr/bin/env bash
# Morfira — lift the lock (Festschreiben) and retention duty of an app (Apps ADR 0320).
#
# An app with locked or retention-bound records (or retained files)
# cannot be deleted — with invoices that is the point. For a demo or test app that you want
# to get rid of, it is an obstacle. That is why lifting exists, but **only here**: on the server,
# by the operator, with a reason, in the audit log. In the interface there is no button for it.
#   Usage: scripts/aufbewahrung-aufheben.sh <app-kürzel> --grund "<warum>" [--tabelle <name>] [--ja]
#
# Without --tabelle it applies to all tables and files of the app. After that the app (or the
# table) can be deleted in the administration. Whoever lifts real vouchers this way violates their retention duty —
# the script therefore asks before it changes anything (except with --ja).
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=".env"
# shellcheck source=lib/texte.sh
. scripts/lib/texte.sh
usage() {
  t aufbewahrung_aufheben.aufruf >&2
  exit 1
}
[[ $# -ge 1 && "$1" != --* ]] || usage
slug="$1"
shift
grund=""
tabelle=""
ja=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --grund) grund="${2:-}"; shift 2 ;;
    --tabelle) tabelle="${2:-}"; shift 2 ;;
    --ja) ja=1; shift ;;
    *) usage ;;
  esac
done
[[ "$slug" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { t aufbewahrung_aufheben.kuerzel_ungueltig "$slug" >&2; exit 1; }
[[ -z "$tabelle" || "$tabelle" =~ ^[a-z][a-z0-9_]*$ ]] || { t aufbewahrung_aufheben.tabelle_ungueltig "$tabelle" >&2; exit 1; }
[[ ${#grund} -ge 10 ]] || { t aufbewahrung_aufheben.grund_zu_kurz >&2; exit 1; }

[[ -f "$ENV_FILE" ]] || { t aufbewahrung_aufheben.env_fehlt "$ENV_FILE" >&2; exit 1; }
# shellcheck disable=SC1091
. scripts/lib/env-file.sh
suite_load_env "./$ENV_FILE"
DB_USER="${DB_USER:-morfira}"
DB_NAME="${DB_NAME:-morfira}"
# shellcheck disable=SC1091
. scripts/lib/compose-runtime.sh
suite_detect_runtime
DB_CT="$(docker compose "${SUITE_COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" ps -q db)"
[[ -n "$DB_CT" ]] || { t aufbewahrung_aufheben.db_laeuft_nicht >&2; exit 1; }

# Values travel as psql variables (:'name' quotes them), never inserted into the SQL text.
psql_q() {
  docker exec -i "$DB_CT" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -qtA \
    -v slug="$slug" -v grund="$grund" -v tabelle="$tabelle" -v wer="betreiber:${USER:-unbekannt}" -v dateien="$(t aufbewahrung_aufheben.dateien)" -f -
}

app_id="$(echo "SELECT id FROM app.application WHERE slug = :'slug';" | psql_q)"
[[ -n "$app_id" ]] || { t aufbewahrung_aufheben.keine_app "$slug" >&2; exit 1; }

if [[ -n "$tabelle" ]]; then t aufbewahrung_aufheben.geschuetzt_tabelle "$slug" "$tabelle"; else t aufbewahrung_aufheben.geschuetzt "$slug"; fi
liste="$(echo "SELECT coalesce(collection, :'dateien') || ': ' || records
                 FROM app.app_aufbewahrung($app_id)
                WHERE nullif(:'tabelle', '') IS NULL OR collection = :'tabelle';" | psql_q)"
if [[ -z "$liste" ]]; then
  t aufbewahrung_aufheben.nichts
else
  while IFS= read -r zeile; do echo "  $zeile"; done <<<"$liste"
fi

if [[ "$ja" -ne 1 ]]; then
  read -r -p "$(t aufbewahrung_aufheben.rueckfrage "$slug")" antwort
  [[ "$antwort" == "$slug" ]] || { t aufbewahrung_aufheben.abgebrochen; exit 1; }
fi

echo "BEGIN;
SELECT count(*) FROM app.aufbewahrung_aufheben($app_id, :'grund', :'wer', nullif(:'tabelle', ''));
COMMIT;" | psql_q >/dev/null
t aufbewahrung_aufheben.aufgehoben
