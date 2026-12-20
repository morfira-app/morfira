# Texts of scripts/enable-tls.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_tls.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text enable_tls.argument_unbekannt \
  "✗ Unbekanntes Argument: %s" \
  "✗ Unknown argument: %s"
suite_text enable_tls.frage_name_hilfe \
  "Unter welchem Namen soll die Instanz erreichbar sein?\n  • Ein Domainname (morfira.example.com) ⇒ Zertifikat von Let's Encrypt.\n    Setzt voraus, dass Port 80 und 443 von außen erreichbar sind.\n  • Eine IP oder ein interner Name (192.168.0.10) ⇒ Caddys eigene CA.\n    Der Browser warnt, bis das CA-Zertifikat importiert ist — Anleitung: docs/HTTPS.de.md" \
  "Under which name should the instance be reachable?\n  • A domain name (morfira.example.com) ⇒ certificate from Let's Encrypt.\n    Requires ports 80 and 443 to be reachable from outside.\n  • An IP or an internal name (192.168.0.10) ⇒ Caddy's own CA.\n    The browser warns until the CA certificate is imported — instructions: docs/HTTPS.md"
suite_text enable_tls.frage_name \
  "Name:" \
  "Name:"
suite_text enable_tls.kein_name \
  "✗ Kein Name angegeben." \
  "✗ No name given."
suite_text enable_tls.frage_email \
  "E-Mail für Let's Encrypt (leer = ohne Konto):" \
  "Email for Let's Encrypt (empty = no account):"
suite_text enable_tls.titel_env \
  "== .env anpassen ==" \
  "== Update the .env =="
suite_text enable_tls.oidc_rueckweg \
  "   ⚠ OIDC: Den neuen Rückweg %s beim Identitätsanbieter hinterlegen." \
  "   ⚠ OIDC: register the new redirect URI %s with the identity provider."
suite_text enable_tls.env_gesetzt \
  "   ✓ MORFIRA_SITE=%s · APPS_CORS_ORIGIN=%s" \
  "   ✓ MORFIRA_SITE=%s · APPS_CORS_ORIGIN=%s"
suite_text enable_tls.zusammensetzung \
  "   ✓ Zusammensetzung: %s + %s" \
  "   ✓ Composition: %s + %s"
suite_text enable_tls.start_uebersprungen \
  "→ Start übersprungen (--no-up). Manuell:\n   %s" \
  "→ Start skipped (--no-up). By hand:\n   %s"
suite_text enable_tls.titel_hochfahren \
  "== Stack mit TLS hochfahren ==" \
  "== Start the stack with TLS =="
suite_text enable_tls.titel_gesundheit \
  "== Auf Gesundheit warten ==" \
  "== Waiting for the bundle to become healthy =="
suite_text enable_tls.proxy_neustartschleife \
  "✗ Der Proxy startet immer wieder neu — die Konfiguration wird nicht angenommen:" \
  "✗ The proxy keeps restarting — its configuration is not accepted:"
suite_text enable_tls.zurueck_http \
  "   Zurück auf HTTP: %s" \
  "   Back to HTTP: %s"
suite_text enable_tls.warte \
  "warte… (%s/%s)" \
  "waiting… (%s/%s)"
suite_text enable_tls.https_aktiv \
  "✅ HTTPS aktiv: %s" \
  "✅ HTTPS active: %s"
suite_text enable_tls.eigene_ca \
  "\n   Diese Instanz nutzt Caddys eigene CA. Damit Browser ihr vertrauen (und der Secure Context\n   greift), einmalig das Wurzelzertifikat exportieren und auf den Arbeitsplätzen importieren:\n\n     %s\n\n   Schritt-für-Schritt je Betriebssystem: docs/HTTPS.de.md" \
  "\n   This instance uses Caddy's own CA. For browsers to trust it (and for the secure context\n   to apply), export the root certificate once and import it on the workstations:\n\n     %s\n\n   Step by step for each operating system: docs/HTTPS.md"
suite_text enable_tls.keine_antwort \
  "⚠  Der Proxy antwortet nicht über HTTPS." \
  "⚠  The proxy does not answer over HTTPS."
suite_text enable_tls.logs \
  "   Logs: %s" \
  "   Logs: %s"
