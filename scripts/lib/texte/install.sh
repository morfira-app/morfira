# Texts of scripts/install.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text install.sprache \
  "Sprache: Deutsch · Region: %s — ändern mit --lang de|en und --region XX (oder MORFIRA_LANG / MORFIRA_REGION)." \
  "Language: English · region: %s — change with --lang de|en and --region XX (or MORFIRA_LANG / MORFIRA_REGION)."
suite_text install.waehrung \
  "Währung: EUR — von Hand einstellbar (MORFIRA_CURRENCY in der .env); sie folgt nicht der Region." \
  "Currency: EUR — a manual setting (MORFIRA_CURRENCY in the .env); it does not follow the region."
suite_text install.region_vorgabe \
  "DE (Vorgabe)" \
  "DE (default)"
suite_text install.lang_ungueltig \
  "✗ Sprache '%s' wird nicht unterstützt — de oder en." \
  "✗ Language '%s' is not supported — use de or en."
suite_text install.region_ungueltig \
  "✗ Region '%s' ist kein Ländercode aus zwei Buchstaben (ISO 3166-1, z. B. DE, AT, US)." \
  "✗ Region '%s' is not a two-letter country code (ISO 3166-1, e.g. DE, AT, US)."
suite_text install.option_wert_fehlt \
  "✗ %s braucht einen Wert." \
  "✗ %s needs a value."
suite_text install.option_unbekannt \
  "✗ Unbekannte Option: %s (Aufruf: scripts/install.sh [--lang de|en] [--region XX])" \
  "✗ Unknown option: %s (usage: scripts/install.sh [--lang de|en] [--region XX])"
suite_text install.env_existiert \
  "✗ %s existiert bereits — Abbruch (Schutz vor Secret-Verlust)." \
  "✗ %s already exists — aborting (protects the existing secrets)."
suite_text install.reste_titel \
  "✗ Auf diesem Rechner liegen schon Daten einer Morfira-Installation (Docker-Projekt „%s“) — Abbruch, nichts geändert." \
  "✗ This machine already holds data of a Morfira installation (Docker project “%s”) — aborting, nothing changed."
suite_text install.reste_volumes \
  "  Datenbereiche (Volumes): %s" \
  "  Data volumes: %s"
suite_text install.reste_container \
  "  Datenbank-Container: %s" \
  "  Database container: %s"
suite_text install.reste_warum \
  "  Eine neue Installation erzeugt neue Passwörter. Die vorhandene Datenbank kennt sie nicht — der Start würde scheitern." \
  "  A new installation creates new passwords. The existing database does not know them — the start would fail."
suite_text install.reste_weiterarbeiten \
  "  • Ist es eine Installation, die Sie weiter nutzen: in ihrem Ordner weiterarbeiten, aktualisieren mit scripts/upgrade.sh." \
  "  • If it is an installation you keep using: carry on in its folder and update with scripts/upgrade.sh."
suite_text install.reste_loeschen \
  "  • Ist es ein Überbleibsel, das weg darf: erst sichern (scripts/backup.sh in ihrem Ordner), dann\n      docker compose -p %s down -v; docker rm -f %s; docker volume rm %s\n    Das löscht ALLE Daten darin. Danach scripts/install.sh erneut aufrufen." \
  "  • If it is a leftover that may go: back it up first (scripts/backup.sh in its folder), then\n      docker compose -p %s down -v; docker rm -f %s; docker volume rm %s\n    This deletes ALL data in them. Then run scripts/install.sh again."
suite_text install.titel \
  "== Morfira — Produktions-Installation ==" \
  "== Morfira — production installation =="
suite_text install.frage_cors \
  "Öffentliche Frontend-URL (CORS-Origin, z. B. https://morfira.example.com)" \
  "Public frontend URL (CORS origin, e.g. https://morfira.example.com)"
suite_text install.cors_pflicht \
  "✗ Eine öffentliche Frontend-URL ist in Produktion Pflicht." \
  "✗ A public frontend URL is required in production."
suite_text install.frage_anmeldung \
  "Anmeldung: konten (Benutzerkonten in Morfira) | oidc (eigener Identitätsanbieter)" \
  "Sign-in: konten (user accounts in Morfira) | oidc (your own identity provider)"
suite_text install.anmeldung_ungueltig \
  "✗ APPS_AUTH_PROVIDER muss konten, oidc oder ldap sein (auch kombiniert, z. B. oidc,konten)." \
  "✗ APPS_AUTH_PROVIDER must be konten, oidc or ldap (also combined, e.g. oidc,konten)."
suite_text install.frage_oidc_issuer \
  "OIDC-Issuer-URL" \
  "OIDC issuer URL"
suite_text install.frage_oidc_client_id \
  "OIDC-Client-ID" \
  "OIDC client ID"
suite_text install.frage_oidc_secret \
  "OIDC-Client-Secret (Eingabe unsichtbar)" \
  "OIDC client secret (input hidden)"
suite_text install.frage_oidc_redirect \
  "OIDC-Redirect-URI" \
  "OIDC redirect URI"
suite_text install.oidc_unvollstaendig \
  "⚠ OIDC unvollständig — der Apps-Startup-Guard verweigert den Start, bis OIDC_ISSUER/OIDC_CLIENT_ID gesetzt sind." \
  "⚠ OIDC incomplete — Apps refuses to start until OIDC_ISSUER/OIDC_CLIENT_ID are set."
suite_text install.frage_llm \
  "LLM-Wahl: local (souverän) | openai | later" \
  "Language model: local (sovereign) | openai | later"
suite_text install.frage_openai_key \
  "OpenAI-API-Key (Core via litellm, Eingabe unsichtbar)" \
  "OpenAI API key (Core via litellm, input hidden)"
suite_text install.frage_lokales_modell \
  "Lokales Modell — OpenAI-kompatible Base-URL" \
  "Local model — OpenAI-compatible base URL"
suite_text install.frage_lokales_modell_name \
  "Lokales Modell — Name beim Modell-Server (bei Ollama wie in „ollama list“)" \
  "Local model — name at the model server (for Ollama as in “ollama list”)"
suite_text install.frage_openai_modell \
  "OpenAI-Modell" \
  "OpenAI model"
suite_text install.frage_tagesgrenze \
  "Tagesgrenze für KI-Tokens der ganzen Instanz — sperrt bei Erreichen (0 = nur messen und warnen)" \
  "Daily limit of AI tokens for the whole instance — blocks when reached (0 = measure and warn only)"
suite_text install.tagesgrenze_ungueltig \
  "✗ APPS_AI_DAILY_TOKEN_LIMIT muss eine ganze Zahl sein (0 = nur messen und warnen)." \
  "✗ APPS_AI_DAILY_TOKEN_LIMIT must be a whole number (0 = measure and warn only)."
suite_text install.llm_ungueltig \
  "✗ LLM_CHOICE muss local|openai|later sein." \
  "✗ LLM_CHOICE must be local|openai|later."
suite_text install.frage_embedder \
  "Embedder der Wissensbasis: local (souverän) | openai | test (nur Vorführung) | later" \
  "Embedder of the knowledge base: local (sovereign) | openai | test (demonstration only) | later"
suite_text install.frage_embed_base \
  "Embedding-Dienst — OpenAI-kompatible Base-URL" \
  "Embedding service — OpenAI-compatible base URL"
suite_text install.frage_embed_modell \
  "Embedding-Modell" \
  "Embedding model"
suite_text install.frage_openai_embed_modell \
  "OpenAI-Embedding-Modell" \
  "OpenAI embedding model"
suite_text install.openai_key_fehlt \
  "⚠ Für openai braucht Core einen OpenAI-Schlüssel (CORE_OPENAI_API_KEY)." \
  "⚠ For openai, Core needs an OpenAI key (CORE_OPENAI_API_KEY)."
suite_text install.embedder_ungueltig \
  "✗ CORE_EMBEDDER muss local|openai|test|later sein." \
  "✗ CORE_EMBEDDER must be local|openai|test|later."
suite_text install.env_erzeugt \
  "✓ %s erzeugt (Secrets generiert)." \
  "✓ %s created (secrets generated)."
suite_text install.start_uebersprungen \
  "→ Stack-Start übersprungen (INSTALL_SKIP_UP=1)." \
  "→ Stack start skipped (INSTALL_SKIP_UP=1)."
suite_text install.embedder_mit \
  "→ Embedder-Dienst wird mitgestartet (Modell: %s)." \
  "→ The embedding service starts as well (model: %s)."
suite_text install.titel_start \
  "== Abbilder holen oder bauen, dann starten ==" \
  "== Fetch or build the images, then start =="
suite_text install.abbilder_modus_ungueltig \
  "✗ MORFIRA_IMAGES muss auto, pull oder build sein." \
  "✗ MORFIRA_IMAGES must be auto, pull or build."
suite_text install.abbilder_fehlen \
  "✗ Die Abbilder stehen nicht bereit — das Bündel wurde nicht gestartet. Nach der Korrektur:\n      %s" \
  "✗ The images are not ready — the bundle was not started. After the correction:\n      %s"
suite_text install.titel_gesundheit \
  "== Auf Gesundheit warten ==" \
  "== Waiting for the bundle to become healthy =="
suite_text install.gesund \
  "✓ Bündel gesund." \
  "✓ Bundle healthy."
suite_text install.warte \
  "warte… (%s/%s)" \
  "waiting… (%s/%s)"
suite_text install.nicht_gesund \
  "✗ Das Bündel ist nach %s Versuchen nicht gesund — Installation NICHT abgeschlossen." \
  "✗ The bundle is not healthy after %s attempts — installation NOT complete."
suite_text install.ursache \
  "  Ursache ansehen:  %s" \
  "  See the cause:  %s"
suite_text install.weiter_nach_korrektur \
  "  Die .env bleibt; nach der Korrektur weiter mit:  %s" \
  "  The .env stays; after the fix, continue with:  %s"
suite_text install.danach_core \
  "  und danach:  scripts/core-einrichten.sh" \
  "  and then:  scripts/core-einrichten.sh"
suite_text install.titel_core \
  "== Core einrichten, Bestandteile abwarten ==" \
  "== Set up Core, wait for the built-in parts =="
suite_text install.core_unvollstaendig \
  "⚠ Core-Einrichtung unvollständig — später erneut: scripts/core-einrichten.sh" \
  "⚠ Core setup incomplete — run again later: scripts/core-einrichten.sh"
suite_text install.titel_naechste \
  "== Nächste Schritte ==" \
  "== Next steps =="
suite_text install.erstes_konto \
  "  • Das erste Konto anlegen (Verwalter), dann im Browser anmelden:" \
  "  • Create the first account (administrator), then sign in in the browser:"
suite_text install.bestandteile_dabei \
  "  • Core-Verwaltung und Wissen sind dabei — sie kommen mit jeder Version." \
  "  • Core administration and Knowledge are included — they come with every version."
suite_text install.embedder_laedt \
  "  • Der Embedder-Dienst lädt beim ersten Start seine Gewichte (Voreinstellung 471 MB);\n    bis dahin meldet er sich als nicht gesund. Fehlt danach die Wissensbasis:" \
  "  • The embedding service downloads its weights on first start (default 471 MB);\n    until then it reports as unhealthy. If the knowledge base is missing afterwards:"
suite_text install.lokales_modell \
  "  • Lokales Modell „%s“ unter %s ist als „local“ eingetragen — ob es antwortet, steht oben.\n    Ändern oder weitere Modelle: Verwaltung › KI & Wissen › KI-Modelle › Modelle im Core (docs/LOKALES-MODELL.de.md)." \
  "  • Local model “%s” at %s is registered as “local” — whether it answers is stated above.\n    To change it or add models: Administration › AI & Knowledge › AI models › Models in Core (docs/LOKALES-MODELL.md)."
suite_text install.openai_gesetzt \
  "  • OpenAI-Modell „%s“ ist eingetragen (Opt-in) — ob es antwortet, steht oben. Für Souveränität später\n    ein lokales Modell eintragen (docs/LOKALES-MODELL.de.md)." \
  "  • OpenAI model “%s” is registered (opt-in) — whether it answers is stated above. For sovereignty,\n    register a local model later (docs/LOKALES-MODELL.md)."
suite_text install.tagesgrenze_gesetzt \
  "  • KI-Kontingent: %s Tokens je Tag für die ganze Instanz, sperrt bei Erreichen.\n    Ändern: Verwaltung › Betrieb › KI-Verbrauch." \
  "  • AI quota: %s tokens per day for the whole instance, blocks when reached.\n    To change it: Administration › Operations › AI usage."
suite_text install.tagesgrenze_aus \
  "  • KI-Kontingent: misst und warnt, sperrt aber nicht (Tagesgrenze 0).\n    Grenze setzen: Verwaltung › Betrieb › KI-Verbrauch." \
  "  • AI quota: measures and warns, but does not block (daily limit 0).\n    To set a limit: Administration › Operations › AI usage."
suite_text install.llm_offen \
  "  • LLM noch nicht gewählt — ein Modell in Cores Registry eintragen (docs/LOKALES-MODELL.de.md)." \
  "  • No language model chosen yet — add a model to Core's registry (docs/LOKALES-MODELL.md)."
suite_text install.sprache_aendern \
  "  • Sprache und Region ändern: MORFIRA_DEFAULT_LOCALE / MORFIRA_REGION in %s, dann neu starten:\n      %s" \
  "  • Change language and region: MORFIRA_DEFAULT_LOCALE / MORFIRA_REGION in %s, then restart:\n      %s"
suite_text install.fertig \
  "✅ Installation abgeschlossen — Frontend: %s" \
  "✅ Installation complete — frontend: %s"
