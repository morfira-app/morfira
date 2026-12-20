# Texts of scripts/post-upgrade-smoke.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text post_upgrade_smoke.titel \
  "== Post-Upgrade-Smoke (Apps %s · Core %s) ==" \
  "== Post-upgrade smoke (Apps %s · Core %s) =="
suite_text post_upgrade_smoke.apps_frontend \
  "Apps-Frontend erreichbar" \
  "Apps frontend reachable"
suite_text post_upgrade_smoke.apps_backend \
  "Apps-Backend gesund (/api/health)" \
  "Apps backend healthy (/api/health)"
suite_text post_upgrade_smoke.apps_auth \
  "Apps-Auth-Kette antwortet (/api/auth/providers)" \
  "Apps auth chain answers (/api/auth/providers)"
suite_text post_upgrade_smoke.core_frontend \
  "Core-Frontend erreichbar" \
  "Core frontend reachable"
suite_text post_upgrade_smoke.core_backend \
  "Core-Backend gesund (/health)" \
  "Core backend healthy (/health)"
suite_text post_upgrade_smoke.kein_skript \
  "  ✗ Core-Frontend lädt sein Skript (kein <script src> im HTML)" \
  "  ✗ Core frontend loads its script (no <script src> in the HTML)"
suite_text post_upgrade_smoke.nicht_abrufbar \
  "nicht abrufbar (%s)" \
  "not retrievable (%s)"
suite_text post_upgrade_smoke.kein_typ \
  "kein Typ" \
  "no type"
suite_text post_upgrade_smoke.skript_ok \
  "  ✓ Core-Frontend lädt sein Skript (%s)" \
  "  ✓ Core frontend loads its script (%s)"
suite_text post_upgrade_smoke.skript_falsch \
  "  ✗ Core-Frontend lädt sein Skript — %s liefert '%s' statt JavaScript" \
  "  ✗ Core frontend loads its script — %s returns '%s' instead of JavaScript"
suite_text post_upgrade_smoke.admin_ok \
  "  ✓ Admin-API verweigert unauthentifiziert (%s)" \
  "  ✓ Admin API refuses unauthenticated access (%s)"
suite_text post_upgrade_smoke.admin_falsch \
  "  ✗ Admin-API verweigert unauthentifiziert (bekam %s)" \
  "  ✗ Admin API refuses unauthenticated access (got %s)"
suite_text post_upgrade_smoke.ergebnis \
  "== %s/%s Prüfungen bestanden ==" \
  "== %s/%s checks passed =="
