# Texts of scripts/enable-proxy.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_proxy.argument_unbekannt \
  "✗ Unbekanntes Argument: %s (bekannt: --proxy, --no-proxy, --ca, --aus, --no-up)" \
  "✗ Unknown argument: %s (known: --proxy, --no-proxy, --ca, --aus, --no-up)"
suite_text enable_proxy.proxy_fehlt \
  "✗ --proxy fehlt (z. B. http://proxy.kunde.local:3128) — oder --aus." \
  "✗ --proxy is missing (e.g. http://proxy.example.local:3128) — or --aus."
suite_text enable_proxy.adresse_unbekannt \
  "✗ Proxy-Adresse nicht erkannt: %s (erwartet http://host[:port], ohne Benutzer und Passwort)" \
  "✗ Proxy address not recognized: %s (expected http://host[:port], without user and password)"
suite_text enable_proxy.no_proxy_ungueltig \
  "✗ --no-proxy: nur Namen, Adressen und Kommas (z. B. intranet.local,10.0.0.0/8 geht nicht — Namen)" \
  "✗ --no-proxy: only names, addresses and commas (e.g. intranet.local; 10.0.0.0/8 does not work — use names)"
suite_text enable_proxy.ca_fehlt \
  "✗ CA-Datei fehlt: %s" \
  "✗ CA file missing: %s"
suite_text enable_proxy.ca_kein_pem \
  "✗ %s ist keine PEM-Zertifikatsdatei." \
  "✗ %s is not a PEM certificate file."
suite_text enable_proxy.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text enable_proxy.einstellungen \
  "→ Einstellungen in %s…" \
  "→ Settings in %s…"
suite_text enable_proxy.aus \
  "  ✓ Proxy aus" \
  "  ✓ Proxy off"
suite_text enable_proxy.gesetzt \
  "  ✓ MORFIRA_HTTPS_PROXY=%s%s%s" \
  "  ✓ MORFIRA_HTTPS_PROXY=%s%s%s"
suite_text enable_proxy.zusatz_direkt \
  " · zusätzlich direkt: %s" \
  " · also direct: %s"
suite_text enable_proxy.zusatz_ca \
  " · CA: %s" \
  " · CA: %s"
suite_text enable_proxy.neustart_uebersprungen \
  "→ Neustart übersprungen (--no-up). Wirksam beim nächsten upgrade.sh oder von Hand mit up -d." \
  "→ Restart skipped (--no-up). Takes effect with the next upgrade.sh or by hand with up -d."
suite_text enable_proxy.titel_backends \
  "== Backends mit der neuen Umgebung neu erstellen ==" \
  "== Recreate the backends with the new environment =="
suite_text enable_proxy.fertig \
  "✅ Fertig. Der Betriebs-Check zeigt unter „Software-Version“, ob der Update-Feed erreichbar ist." \
  "✅ Done. The operations check shows under “Software version” whether the update feed is reachable."
