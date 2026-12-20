# Texts of scripts/bootstrap.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text bootstrap.sprache_ungueltig \
  "✗ MORFIRA_LANG='%s' wird nicht unterstützt — de oder en." \
  "✗ MORFIRA_LANG='%s' is not supported — use de or en."
suite_text bootstrap.env_existiert \
  "✗ %s existiert bereits — Abbruch (löschen, falls neue Secrets gewollt sind)." \
  "✗ %s already exists — aborting (delete it if you want new secrets)."
suite_text bootstrap.fertig \
  "✓ %s erzeugt (Secrets generiert). Start:\n    docker compose -f docker-compose.morfira.yml up -d --build\n  Aufruf im Browser dieses Rechners, Port 8081 — nur von hier aus erreichbar.\n  Anmeldung: Benutzer admin, Passwort steht in %s unter APPS_DEV_LOGIN_PASSWORD.\n  Fürs Netz: scripts/enable-tls.sh (HTTPS) — der Dev-Login gehört nicht unverschlüsselt ins LAN." \
  "✓ %s created (secrets generated). Start:\n    docker compose -f docker-compose.morfira.yml up -d --build\n  Open it in the browser of this machine, port 8081 — reachable only from here.\n  Sign-in: user admin, the password is in %s under APPS_DEV_LOGIN_PASSWORD.\n  For the network: scripts/enable-tls.sh (HTTPS) — the dev login does not belong unencrypted on the LAN."
suite_text bootstrap.sprache \
  "  Sprache: Deutsch, Region: %s (MORFIRA_DEFAULT_LOCALE / MORFIRA_REGION in %s; vorab wählbar mit MORFIRA_LANG=en)." \
  "  Language: English, region: %s (MORFIRA_DEFAULT_LOCALE / MORFIRA_REGION in %s; choose beforehand with MORFIRA_LANG=de)."
suite_text bootstrap.region_vorgabe \
  "DE (Vorgabe)" \
  "DE (default)"
