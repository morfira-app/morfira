"""German descriptions, units and category names of the settings, for German readers (AP12).

The settings themselves (`seed_data.SETTINGS_SEED`) carry English descriptions: the stable text
for logs, exports and agents. A German reader gets these instead (`SettingsService`, by the
request's language, Core ADR-112). German is the purpose of this file, so the German-literal
ratchet (`tests/test_modelltexte_englisch.py`) leaves it out; `tests/test_settings_bilingual.py`
checks that every setting has both languages and that nothing here is orphaned.
"""

#: German description per setting key.
DESCRIPTIONS_DE: dict[str, str] = {
    "rate_limit_default_per_minute": (
        "Rate-Limit für API-Endpunkte (Requests pro Minute je Key/IP, 0 = aus)"
    ),
    "rate_limit_admin_per_minute": (
        "Rate-Limit für Admin-Endpunkte (Requests pro Minute je Key/IP, 0 = aus)"
    ),
    "request_log_enabled": "HTTP-Requests in api_log protokollieren",
    "request_log_exclude_paths": "Pfade, die nicht in api_log protokolliert werden",
    "log_retention_days": "Aufbewahrung von api_log-Einträgen in Tagen (Cleanup-Job, Phase 10)",
    "http_request_url_allowlist": (
        "URL-Präfix-Whitelist für das http_request-Tool (SSRF-Schutz; leer = alles blockiert)"
    ),
    "http_request_timeout_s": "Timeout für das http_request-Tool in Sekunden",
    "http_request_max_response_chars": (
        "Maximale Antwortlänge des http_request-Tools (Zeichen, wird abgeschnitten)"
    ),
    "rate_limit_gateway_per_minute": (
        "Rate-Limit für Gateway-Endpunkte /v1 (Requests pro Minute je Key/IP, 0 = aus)"
    ),
    "llm_timeout_s": "Timeout für LLM-Aufrufe in Sekunden",
    "llm_max_retries": "Anzahl Wiederholungen bei transienten LLM-Fehlern",
    "model_registry_cache_ttl_s": "TTL des Modell-Registry-Caches in Sekunden",
    "rate_limit_ingestion_per_minute": (
        "Rate-Limit für Ingestion-Endpunkte (Requests pro Minute je Key/IP, 0 = aus)"
    ),
    "request_body_max_mb": (
        "Obergrenze für Anfragekörper (Uploads, JSON) — wie nginx vor der Oberfläche, gilt aber "
        "auch für direkte Aufrufe (0 = aus)"
    ),
    "rate_limit_notes_per_minute": (
        "Rate-Limit für die Notiz-Endpunkte (Requests pro Minute je Key/IP, 0 = aus)"
    ),
    "retriever_top_k": "Anzahl Treffer der Vektorsuche (Standard, pro Request übersteuerbar)",
    "retriever_max_distance": "Maximale Cosine-Distanz für Treffer (0–2; größer = toleranter)",
    "attachment_store": "Ablageziel für Notiz-Anhänge (registrierte Namen; ausgeliefert: local)",
    "attachment_dir": (
        "Wurzelverzeichnis der Anhang-Ablage beim Ziel 'local'. Gehört in die Sicherung — die "
        "Datenbank enthält nur die Metadaten, nicht die Dateien"
    ),
    "notes_import_dir": (
        "Arbeitsverzeichnis für Importe von Anwendern (ZIP und entpacktes Vault). Wird nach "
        "jedem Lauf geleert und gehört nicht in die Sicherung"
    ),
    "notes_import_max_mb": (
        "Obergrenze für ein hochgeladenes Vault (ZIP) in MB; entpackt darf es höchstens das "
        "Vierfache sein"
    ),
    "retriever_unconfirmed_weight": (
        "Wie stark ein nicht (mehr) bestätigtes Dokument im Ranking zählt (0–1). Bestätigtes "
        "Wissen sticht damit veraltetes, ohne dass unbestätigtes verschwindet. 1.0 schaltet die "
        "Gewichtung ab"
    ),
    "retriever_confirmation_stale_days": (
        "Ab wie vielen Tagen ohne Bestätigung ein Dokument im Ranking als veraltet gilt "
        "(dieselbe Schwelle wie im Pflegebericht des Gärtners)"
    ),
    "knowledge_gap_score": (
        "Unter diesem Übereinstimmungswert des besten Abschnitts gilt eine Frage als „ohne "
        "brauchbaren Treffer“ und kommt auf die Lückenliste (0–1; Wort- und Bedeutungs-Signal "
        "wie im Reranking). Gemessen mit multilingual-e5-small (Spike V3): 0.75 erkannte 24 von "
        "25 Lücken bei 3 von 30 beantwortbaren Fragen — mit einem anderen Embedder neu "
        "einstellen. 0 schaltet die Lückenliste ab"
    ),
    "knowledge_gap_min_count": (
        "Ab wie vielen gleichen Fragen eine Lücke im Pflegebericht erscheint — eine einmalige "
        "Frage ist selten ein Pflegeauftrag und eher einem Menschen zuzuordnen"
    ),
    "knowledge_signal_days": (
        "Zeitraum in Tagen, über den der Pflegebericht Belege und Lücken zählt"
    ),
    "gardener_hot_citations": (
        "Ab wie vielen Belegen im Zeitraum eine nicht bestätigte Notiz als „oft genutzt, nicht "
        "bestätigt“ gemeldet wird"
    ),
    "gardener_contradiction_similarity": (
        "Inhaltlicher Gärtner: ab welcher Ähnlichkeit (0–1) zwei Abschnitte mit verschiedenen "
        "Werten als Widerspruchs-Kandidat gelten. Hängt am Embedder — 0,90 gemessen mit "
        "multilingual-e5-small (Spike V2, ADR-062)"
    ),
    "gardener_contradiction_scan_limit": (
        "Inhaltlicher Gärtner: wie viele Abschnitte mit Werten ein Lauf höchstens paarweise "
        "vergleicht; darüber weist der Bericht die Prüfung als gekappt aus"
    ),
    "note_search_vector_floor": (
        "Notiz-Suche: ab welcher Vektor-Ähnlichkeit (0–1) ein Treffer allein durch das "
        "Vektorsignal in die Liste kommt. Schwächere Werte zählen weiter für die Rangfolge. "
        "Hängt vom Embedder ab: schwache Embedder halten beliebige Texte für ähnlich — dann "
        "höher setzen, sonst erscheint bei jeder Suche der halbe Bestand"
    ),
    "notes_mirror_enabled": (
        "Spiegelt jede Notiz-Änderung als .md-Datei in ein Verzeichnis (K12). Die Datenbank "
        "bleibt führend — der Spiegel ist die lesbare Fassung (git-versionierbar, mit Obsidian "
        "zu öffnen). Der Weg zurück ist der ausdrückliche Rück-Import, keine Automatik"
    ),
    "notes_mirror_dir": (
        "Verzeichnis der Spiegelung. Genau ein Schreiber (dieser Prozess) — Änderungen von außen "
        "werden nicht bemerkt und beim nächsten Speichern überschrieben"
    ),
    "notes_template_folder": (
        "Notiz-Ordner, dessen Inhalt als Vorlage gilt (K10). Eine Vorlage ist eine normale Notiz "
        "— so wird sie mit demselben Editor gepflegt und reist mit dem Export"
    ),
    "notes_daily_folder": "Ordner, in dem die Notiz des Tages angelegt wird (K10)",
    "notes_daily_title_format": (
        "strftime-Muster für den Titel der Tagesnotiz. Der Titel ist zugleich ihr Schlüssel — "
        "ein Muster ohne Tagesanteil ließe alle Tage in einer Notiz zusammenfallen"
    ),
    "notes_approve_group": (
        "Gruppe, die einen Entwurf freigeben darf (aus X-End-User-Groups; ADR-025). Leer = "
        "jeder, der die Notiz ändern darf — der Ausstieg für ein Wiki ohne Torwart"
    ),
    "notes_daily_template": (
        "Titel der Vorlage, aus der eine neue Tagesnotiz entsteht (leer = nur die Überschrift). "
        "Sie wirkt ausschließlich beim Anlegen, nie beim erneuten Öffnen"
    ),
    "notes_daily_timezone": (
        'Zeitzone, in der „heute" für die Tagesnotiz bestimmt wird (IANA-Name, z. B. '
        "Europe/Berlin). Bewusst getrennt von den UTC-Tagesfenstern der Budgets und Heartbeats: "
        "Wer um 00:30 etwas notiert, meint heute"
    ),
    "retriever_rerank": "Treffer nach Vektor- + lexikalischem Rang neu ordnen (Hybrid-Reranking)",
    "retriever_hybrid": (
        "Zusätzlich Abschnitte mit den Wörtern der Frage als Kandidaten holen (Volltext), nicht "
        "nur die nächsten Vektoren — trägt, wenn der Embedder schwach trennt (ADR-043)"
    ),
    "retriever_rerank_multiplier": (
        "Kandidaten-Überabruf vor dem Reranking (top_k × Faktor; 1 = aus)"
    ),
    "retriever_graph_expand": (
        "Kuratiertes GraphRAG: verlinkte Nachbar-Notizen der Treffer mit einbeziehen"
    ),
    "retriever_graph_max_neighbors": (
        "Max. verlinkte Nachbar-Notizen, die das Retrieval zusätzlich einzieht"
    ),
    "mcp_server_enabled": "Setups als MCP-Tools über POST /mcp exponieren (opt-in, API-Key-Auth)",
    "eval_judge_model": (
        "Modell für den LLM-as-a-Judge-Evaluator (leer = Modell des bewerteten Setups)"
    ),
    "eval_judge_threshold": "Mindest-Score (0–1), ab dem ein LLM-Judge-Fall als bestanden gilt",
    "tracing_enabled": (
        "Span-Tracing: interne Schritte je Request als Trace-Baum in der DB erfassen"
    ),
    "tracing_otlp_endpoint": (
        "Optionaler OTLP/HTTP-Collector für zusätzlichen Trace-Export (leer = aus)"
    ),
    "code_interpreter_enabled": "Code-Interpreter-Tool aktivieren (sandboxed Subprozess; opt-in)",
    "code_interpreter_timeout_s": "Wall-Clock-Timeout (s) für eine Code-Interpreter-Ausführung",
    "code_interpreter_memory_mb": "Speicherlimit (MB, RLIMIT_AS) je Code-Interpreter-Subprozess",
    "code_interpreter_max_processes": "Max. Prozesse (RLIMIT_NPROC) je Code-Interpreter-Subprozess",
    "code_interpreter_max_open_files": (
        "Max. offene Dateideskriptoren (RLIMIT_NOFILE) je Code-Interpreter-Subprozess"
    ),
    "agent_skill_authoring": (
        "Agenten dürfen Skill-Entwürfe festhalten (inaktiv bis Admin-Freigabe)"
    ),
    "agent_note_authoring": (
        "Agenten dürfen Wissens-Notizen als Entwurf vorschlagen (inaktiv bis Freigabe)"
    ),
    "agent_tool_rag": (
        "Tool-RAG: nur die aufgaben-relevantesten Tools binden statt aller (skaliert)"
    ),
    "agent_tool_rag_top_k": "Anzahl der per Tool-RAG gebundenen Katalog-/Skill-/MCP-Tools",
    "agent_tool_arg_validation": (
        "Tool-Guardrail: Tool-Argumente vor Ausführung gegen das Schema prüfen"
    ),
    "agent_max_handoffs": (
        "Max. Sub-Agent-Delegationen je Anfrage (Reliability-Guard gegen Fan-out)"
    ),
    "agent_retrieval_tool": (
        "Agentisches RAG: iteratives search_knowledge-Tool für Collection-Agenten"
    ),
    "embedding_cache_size": "Kapazität des Embedding-LRU-Caches (Einträge)",
    "rag_system_prompt": "System-Prompt für den RAG-Modus ({{context}} wird ersetzt)",
    "sync_scheduler_interval_s": "Prüf-Intervall des Quellen-Sync-Schedulers in Sekunden (0 = aus)",
    "setup_cache_ttl_s": "TTL des Setup-Resolver-Caches in Sekunden",
    "tool_loop_max_iterations": (
        "Maximale Tool-Loop-Iterationen (tool_calling; pro Setup übersteuerbar)"
    ),
    "agent_global_prompt": "Globale Direktive für alle Agenten (Prompt-Schicht 1)",
    "default_language": (
        "Sprache, in der Modelle für Menschen schreiben, wenn die Anfrage keine nennt (ISO "
        "639-1, z. B. de, en). Leer = Instanzsprache aus MORFIRA_DEFAULT_LOCALE, ohne sie de. "
        "Morfira nennt sie je Person mit X-End-User-Language; Prompts an das Modell sind immer "
        "englisch"
    ),
    "agent_cache_ttl_s": "TTL des Agent-Registry-Caches in Sekunden",
    "agent_max_depth": "Maximale Delegationstiefe in der Agenten-Hierarchie",
    "agent_prompt_max_chars": "Zeichen-Budget für den Agenten-System-Prompt (Heuristik)",
    "agent_memory_max_chars": "Maximale Länge eines Gedächtnis-Eintrags (Zeichen)",
    "agent_memory_max_entries": "Maximale Anzahl Gedächtnis-Einträge pro Agent",
    "agent_memory_snapshot_chars": "Zeichen-Budget des Gedächtnis-Snapshots im System-Prompt",
    "agent_token_streaming": (
        "Agenten streamen ihre Antwort Wort für Wort, wenn jemand zuschaut (ADR-087)"
    ),
    "agent_iteration_extension": (
        "So viele Schritte darf ein Agent über seine Höchstzahl hinaus, solange jeder Schritt "
        "Neues tut; wiederholt er dieselben Aufrufe, endet der Lauf früher (ADR-087)"
    ),
    "agent_context_max_chars": (
        "Ab dieser Länge des Verlaufs kürzt der Agent ältere Werkzeug-Ergebnisse (0 = nie, ADR-087)"
    ),
    "agents_enabled": (
        "Not-Aus für alle Agenten: aus = kein neuer Agentenlauf, kein Heartbeat (wirkt sofort, "
        "ADR-084)"
    ),
    "heartbeat_tick_s": (
        "Prüf-Intervall des Heartbeat-Schedulers in Sekunden (0 = aus, wirkt ab der nächsten Runde)"
    ),
    "heartbeat_timezone": (
        "Zeitzone, in der die Zeitpläne der Agenten gelesen werden (IANA-Name, z. B. "
        "Europe/Berlin): „0 7 * * 1-5“ meint dann werktags 7 Uhr Ortszeit, im Sommer wie im "
        "Winter. Vorgabe UTC, damit sich ohne Zutun kein bestehender Zeitplan verschiebt"
    ),
    "heartbeat_max_parallel": "Maximal parallele Heartbeat-Zyklen (Semaphore)",
    "approval_ttl_hours": "Ablaufzeit ausstehender Genehmigungen in Stunden",
    "email_domain_whitelist": "Erlaubte Empfänger-Domains für email_send (leer = alles blockiert)",
    "email_max_per_hour": "Maximale E-Mails pro Stunde (email_send)",
    "smtp_host": "SMTP-Server für E-Mail-Versand (leer = deaktiviert)",
    "smtp_port": "SMTP-Port",
    "smtp_from": "Absender-Adresse für E-Mails",
    "cleanup_interval_hours": "Intervall der Cleanup-Jobs in Stunden (0 = aus)",
    "knowledge_signal_retention_days": "Aufbewahrung von Belegzählern und Lückenliste in Tagen",
    "chat_history_retention_days": "Aufbewahrung der Chat-Historie in Tagen",
    "agent_run_retention_days": "Aufbewahrung von agent_runs in Tagen",
    "event_log_retention_days": (
        "Aufbewahrung des Ereignisprotokolls in Tagen (Morfira holt es im Minutentakt ab, ADR-073)"
    ),
    "approval_retention_days": (
        "Aufbewahrung entschiedener Genehmigungen in Tagen (Audit bleibt im Log)"
    ),
    "hnsw_m": "pgvector-HNSW-Parameter m (gilt für neu angelegte Partitionen)",
    "hnsw_ef_construction": "pgvector-HNSW-Parameter ef_construction (neue Partitionen)",
}

#: German display name per settings category (`seed_data.CATEGORY_NAMES` holds the English one).
CATEGORIES_DE: dict[str, str] = {
    "agents": "Agenten",
    "autonomy": "Autonomie",
    "eval": "Evaluation",
    "gateway": "Gateway",
    "general": "Allgemein",
    "knowledge": "Wissen",
    "llm": "Sprachmodelle",
    "logging": "Protokollierung",
    "maintenance": "Wartung",
    "observability": "Beobachtbarkeit",
    "security": "Sicherheit",
    "tools": "Werkzeuge",
}

#: German unit per English unit (`SettingSeed.unit`).
UNITS_DE: dict[str, str] = {
    "per minute": "je Minute",
    "per hour": "je Stunde",
    "per day": "je Tag",
    "days": "Tage",
    "hours": "Stunden",
    "minutes": "Minuten",
    "milliseconds": "Millisekunden",
    "seconds": "Sekunden",
    "characters": "Zeichen",
    "MB": "MB",
    "percent": "Prozent",
    "hits": "Treffer",
}
