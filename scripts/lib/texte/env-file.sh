# Texts of scripts/lib/env-file.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text env_file.fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text env_file.keine_zuweisung \
  "✗ %s:%s: keine Zuweisung der Form NAME=Wert." \
  "✗ %s:%s: not an assignment of the form NAME=value."
suite_text env_file.einfach_offen \
  "✗ %s:%s (%s): einfache Anführungszeichen nicht geschlossen." \
  "✗ %s:%s (%s): single quote not closed."
suite_text env_file.doppelt_offen \
  "✗ %s:%s (%s): doppelte Anführungszeichen nicht geschlossen." \
  "✗ %s:%s (%s): double quote not closed."
suite_text env_file.verweis \
  "✗ %s:%s (%s): Verweise (\$NAME) werden nicht aufgelöst — Wert ausschreiben oder in einfache Anführungszeichen setzen." \
  "✗ %s:%s (%s): references (\$NAME) are not resolved — write the value out or put it in single quotes."
suite_text env_file.wert_unsicher \
  "✗ Wert enthält ' oder einen Zeilenumbruch — so nicht sicher in der .env ablegbar." \
  "✗ The value contains ' or a line break — it cannot be stored safely in the .env."
