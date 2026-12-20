# Texts of scripts/restore-ca.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text restore_ca.aufruf \
  "Aufruf: scripts/restore-ca.sh <backup-verzeichnis> [--yes]" \
  "Usage: scripts/restore-ca.sh <backup-directory> [--yes]"
suite_text restore_ca.archiv_fehlt \
  "✗ %s/tls_ca.tgz.gpg fehlt — diese Sicherung enthält keine Zertifizierungsstelle.\n  (Sie wird nur mit BACKUP_GPG_RECIPIENT gesichert, siehe docs/BACKUP-UPGRADE.de.md.)" \
  "✗ %s/tls_ca.tgz.gpg is missing — this backup contains no certificate authority.\n  (It is backed up only with BACKUP_GPG_RECIPIENT, see docs/BACKUP-UPGRADE.md.)"
suite_text restore_ca.env_fehlt \
  "✗ %s fehlt — kein Bündel, in das zurückgespielt werden könnte." \
  "✗ %s is missing — no bundle to restore into."
suite_text restore_ca.gpg_fehlt \
  "✗ gpg fehlt." \
  "✗ gpg is missing."
suite_text restore_ca.proxy_laeuft_nicht \
  "✗ Der HTTPS-Proxy läuft nicht (Dienst tls-proxy) — erst das Bündel mit TLS starten." \
  "✗ The HTTPS proxy is not running (service tls-proxy) — start the bundle with TLS first."
suite_text restore_ca.db_laeuft_nicht \
  "✗ DB-Container läuft nicht — sein Abbild dient als Werkzeug." \
  "✗ The database container is not running — its image serves as the tool."
suite_text restore_ca.warnung \
  "⚠  Das ersetzt die Zertifizierungsstelle des HTTPS-Proxys durch die aus %s.\n   Geräte, die seit dem Verlust die NEUE Wurzel installiert haben, müssen dann wieder die alte haben." \
  "⚠  This replaces the certificate authority of the HTTPS proxy with the one from %s.\n   Devices that installed the NEW root since the loss then need the old one again."
suite_text restore_ca.frage \
  "   Fortfahren? Tippe 'ca':" \
  "   Continue? Type 'ca':"
suite_text restore_ca.abgebrochen \
  "Abgebrochen." \
  "Canceled."
suite_text restore_ca.entschluesseln \
  "== Entschlüsseln ==" \
  "== Decrypting =="
suite_text restore_ca.keine_wurzel \
  "✗ Das Archiv enthält keine Wurzel (authorities/local/root.crt)." \
  "✗ The archive contains no root (authorities/local/root.crt)."
suite_text restore_ca.zurueckspielen \
  "== Proxy anhalten, CA zurückspielen, ausgestellte Zertifikate verwerfen ==" \
  "== Stop the proxy, restore the CA, discard the issued certificates =="
suite_text restore_ca.fertig \
  "== Fertig ==" \
  "== Done =="
suite_text restore_ca.wurzel \
  "   Wurzel jetzt: SHA-256 %s" \
  "   Root now: SHA-256 %s"
suite_text restore_ca.betriebs_check \
  "   Im Betriebs-Check verschwindet „Wurzelzertifikat gewechselt“ beim nächsten Prüfen von selbst,\n   wenn dies die zuletzt bestätigte Wurzel ist." \
  "   In the operations check, “root certificate changed” disappears by itself at the next check\n   if this is the root confirmed last."
