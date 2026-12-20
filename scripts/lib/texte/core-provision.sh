# Texts of scripts/lib/core-provision.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text core_provision.ki_fremd \
  "  • KI läuft nicht über Morfira Core (APPS_AI_BACKEND_BASE_URL gesetzt) — Schlüssel unberührt." \
  "  • AI does not run through Morfira Core (APPS_AI_BACKEND_BASE_URL is set) — key left untouched."
suite_text core_provision.schluessel_ok \
  "  ✓ Apps→Core-Schlüssel trägt act_as — Core sieht, wer fragt." \
  "  ✓ The Apps→Core key carries act_as — Core sees who is asking."
suite_text core_provision.core_antwortet_nicht \
  "  ⚠ Morfira Core antwortet nicht (%s) — Schlüssel ungeprüft, nichts geändert." \
  "  ⚠ Morfira Core does not answer (%s) — key not checked, nothing changed."
suite_text core_provision.schluessel_abgelehnt \
  "  • APPS_AI_BACKEND_KEY wird von Core abgelehnt (widerrufen oder falsch) — ein neuer wird angelegt." \
  "  • Core rejects APPS_AI_BACKEND_KEY (revoked or wrong) — creating a new one."
suite_text core_provision.ohne_act_as \
  "  • APPS_AI_BACKEND_KEY trägt kein act_as — ein neuer Schlüssel wird angelegt." \
  "  • APPS_AI_BACKEND_KEY does not carry act_as — creating a new key."
suite_text core_provision.anlegen_fehlgeschlagen \
  "  ✗ Apps→Core-Schlüssel konnte nicht angelegt werden (Core-Admin-API: HTTP %s).\n    Apps spricht Core weiter ohne act_as an — jeder Nutzer bleibt anonym." \
  "  ✗ The Apps→Core key could not be created (Core admin API: HTTP %s).\n    Apps keeps calling Core without act_as — every user stays anonymous."
suite_text core_provision.angelegt \
  "  ✓ Apps→Core-Schlüssel mit act_as angelegt (APPS_AI_BACKEND_KEY in %s)." \
  "  ✓ Apps→Core key with act_as created (APPS_AI_BACKEND_KEY in %s)."
suite_text core_provision.widerrufen \
  "  ✓ alter Apps→Core-Schlüssel widerrufen (%s)." \
  "  ✓ old Apps→Core key revoked (%s)."
suite_text core_provision.kein_embedder \
  "  • Wissensbasis: kein Embedder gewählt (CORE_EMBEDDER=later) — übersprungen." \
  "  • Knowledge base: no embedder chosen (CORE_EMBEDDER=later) — skipped."
suite_text core_provision.embedder_unbekannt \
  "  ✗ CORE_EMBEDDER=%s ist unbekannt (local | openai | test | later)." \
  "  ✗ CORE_EMBEDDER=%s is unknown (local | openai | test | later)."
suite_text core_provision.local_unvollstaendig \
  "  ✗ CORE_EMBEDDER=local braucht CORE_EMBED_BASE und CORE_EMBED_MODEL." \
  "  ✗ CORE_EMBEDDER=local needs CORE_EMBED_BASE and CORE_EMBED_MODEL."
suite_text core_provision.embedder_antwortet_nicht \
  "  ✗ Embedder '%s' antwortet nicht (HTTP %s): %s" \
  "  ✗ Embedder '%s' does not answer (HTTP %s): %s"
suite_text core_provision.wissensbasis_angelegt \
  "  ✓ Wissensbasis '%s' angelegt (%s, %s Dimensionen)." \
  "  ✓ Knowledge base '%s' created (%s, %s dimensions)."
suite_text core_provision.wissensbasis_fehlgeschlagen \
  "  ✗ Wissensbasis konnte nicht angelegt werden (HTTP %s): %s" \
  "  ✗ The knowledge base could not be created (HTTP %s): %s"
suite_text core_provision.wissensbasis_nutzt \
  "  ✓ Wissensbasis '%s' nutzt %s (%s Dimensionen)." \
  "  ✓ Knowledge base '%s' uses %s (%s dimensions)."
suite_text core_provision.wissensbasis_gefuellt \
  "  ⚠ Wissensbasis '%s' ist gefüllt und nutzt einen anderen Embedder.\n    Ein Wechsel geht nur über den Umzug — er bettet alles neu ein (Core Console → Collections)." \
  "  ⚠ Knowledge base '%s' is filled and uses a different embedder.\n    A switch works only through the migration — it re-embeds everything (Core console → Collections)."
suite_text core_provision.wissensbasis_nicht_angepasst \
  "  ✗ Wissensbasis nicht angepasst (HTTP %s): %s" \
  "  ✗ Knowledge base not adjusted (HTTP %s): %s"
suite_text core_provision.zeitzone_core_antwortet_nicht \
  "  ✗ Zeitzone der Tagesnotiz: Core antwortet nicht (HTTP %s) — übersprungen." \
  "  ✗ Time zone of the daily note: Core does not answer (HTTP %s) — skipped."
suite_text core_provision.zeitzone_fehlt \
  "  • Zeitzone der Tagesnotiz: Einstellung fehlt in Core — übersprungen." \
  "  • Time zone of the daily note: the setting is missing in Core — skipped."
suite_text core_provision.zeitzone_bleibt \
  "  • Zeitzone der Tagesnotiz: %s (bleibt)." \
  "  • Time zone of the daily note: %s (unchanged)."
suite_text core_provision.zeitzone_gesetzt \
  "  ✓ Zeitzone der Tagesnotiz: %s (war UTC)." \
  "  ✓ Time zone of the daily note: %s (was UTC)."
suite_text core_provision.zeitzone_fehlgeschlagen \
  "  ✗ Zeitzone '%s' nicht übernommen (HTTP %s): %s" \
  "  ✗ Time zone '%s' not applied (HTTP %s): %s"
suite_text core_provision.modell_unvollstaendig \
  "  ⚠ CORE_LLM=local, aber CORE_LLM_BASE oder CORE_LLM_MODEL fehlt in der .env — kein Sprachmodell eingetragen." \
  "  ⚠ CORE_LLM=local, but CORE_LLM_BASE or CORE_LLM_MODEL is missing in the .env — no language model registered."
suite_text core_provision.modell_wahl_unbekannt \
  "  ⚠ CORE_LLM=%s ist unbekannt (local | openai | later) — kein Sprachmodell eingetragen." \
  "  ⚠ CORE_LLM=%s is unknown (local | openai | later) — no language model registered."
suite_text core_provision.modell_core_antwortet_nicht \
  "  ⚠ Core nennt seine Modelle nicht (HTTP %s) — Sprachmodell nicht eingetragen. Später: scripts/core-einrichten.sh" \
  "  ⚠ Core does not list its models (HTTP %s) — language model not registered. Later: scripts/core-einrichten.sh"
suite_text core_provision.modell_bleibt \
  "  ✓ Sprachmodell „%s“ ist eingetragen." \
  "  ✓ Language model “%s” is registered."
suite_text core_provision.modell_weicht_ab \
  "  • Sprachmodell „%s“ ist eingetragen, aber anders als in der .env (CORE_LLM_BASE/CORE_LLM_MODEL) — es bleibt,\n    wie es ist. Ändern: Verwaltung › KI & Wissen › KI-Modelle › Modelle im Core." \
  "  • Language model “%s” is registered, but differs from the .env (CORE_LLM_BASE/CORE_LLM_MODEL) — it stays\n    as it is. To change it: Administration › AI & Knowledge › AI models › Models in Core."
suite_text core_provision.modell_fehlgeschlagen \
  "  ⚠ Sprachmodell „%s“ nicht eingetragen (HTTP %s): %s" \
  "  ⚠ Language model “%s” not registered (HTTP %s): %s"
suite_text core_provision.modell_eingetragen \
  "  ✓ Sprachmodell „%s“ eingetragen — ich frage es einmal, ob es antwortet (ein lokales Modell lädt dabei) …" \
  "  ✓ Language model “%s” registered — asking it once whether it answers (a local model loads while doing so) …"
suite_text core_provision.modell_antwortet \
  "  ✓ „%s“ antwortet." \
  "  ✓ “%s” answers."
suite_text core_provision.modell_antwortet_nicht \
  "  ⚠ „%s“ ist eingetragen, antwortet aber nicht: %s\n    Prüfen: CORE_OPENAI_API_KEY in der .env und den Modellnamen (Verwaltung › KI & Wissen › KI-Modelle › Modelle im Core › Testen)." \
  "  ⚠ “%s” is registered but does not answer: %s\n    Check: CORE_OPENAI_API_KEY in the .env and the model name (Administration › AI & Knowledge › AI models › Models in Core › Test)."
suite_text core_provision.modell_lokal_antwortet_nicht \
  "  ⚠ „%s“ ist eingetragen, antwortet aber nicht: %s\n    Prüfen: Läuft der Modell-Server unter %s, lauscht er auf allen Schnittstellen\n    (Ollama: OLLAMA_HOST=0.0.0.0), und ist das Modell geladen (ollama pull …)? Danach in der\n    Verwaltung › KI & Wissen › KI-Modelle › Modelle im Core auf „Testen“ — siehe docs/LOKALES-MODELL.de.md." \
  "  ⚠ “%s” is registered but does not answer: %s\n    Check: is the model server running at %s, does it listen on all interfaces\n    (Ollama: OLLAMA_HOST=0.0.0.0), and has the model been pulled (ollama pull …)? Then press “Test” in\n    Administration › AI & Knowledge › AI models › Models in Core — see docs/LOKALES-MODELL.md."
suite_text core_provision.budget_core_antwortet_nicht \
  "  ⚠ Core nennt seine Budgets nicht (HTTP %s) — Tagesgrenze in Core nicht gesetzt. Später: scripts/core-einrichten.sh" \
  "  ⚠ Core does not list its budgets (HTTP %s) — daily limit not set in Core. Later: scripts/core-einrichten.sh"
suite_text core_provision.budget_bleibt \
  "  ✓ Core hat ein Budget für alle Aufrufe — es bleibt, wie es ist." \
  "  ✓ Core has a budget for all calls — it stays as it is."
suite_text core_provision.budget_angelegt \
  "  ✓ Budget in Core angelegt: %s Tokens je Tag für alle Aufrufe, sperrt bei Erreichen." \
  "  ✓ Budget created in Core: %s tokens per day for all calls, blocks when reached."
suite_text core_provision.budget_fehlgeschlagen \
  "  ⚠ Budget in Core nicht angelegt (HTTP %s): %s" \
  "  ⚠ Budget not created in Core (HTTP %s): %s"
