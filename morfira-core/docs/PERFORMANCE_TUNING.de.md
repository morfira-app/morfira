[English](PERFORMANCE_TUNING.md) · **Deutsch**

# Morfira Core — Performance-Tuning

> Stand: 2026-06-11 (Phase 10). Alle genannten Parameter sind Runtime-Settings (sofort wirksam), sofern nicht anders vermerkt.

## 1. Vektorsuche (pgvector / HNSW)

Vektoren liegen je Embedding-Dimension in Partitionstabellen `chunk_vectors_<dim>` mit HNSW-Index (cosine). Die Index-Parameter gelten **bei Anlage einer neuen Partition**:

| Setting | Default | Wirkung |
|---|---|---|
| `hnsw_m` | 16 | Kanten pro Knoten — höher = besserer Recall, mehr Speicher/Build-Zeit |
| `hnsw_ef_construction` | 64 | Build-Qualität — höher = besserer Index, langsamerer Aufbau |

Bestehende Partition neu tunen (Downtime der Suche auf dieser Dimension):

```sql
DROP INDEX core.ix_chunk_vectors_<dim>_hnsw;
CREATE INDEX ix_chunk_vectors_<dim>_hnsw ON core.chunk_vectors_<dim>
  USING hnsw (embedding vector_cosine_ops) WITH (m = 24, ef_construction = 128);
```

Query-seitig kann `SET hnsw.ef_search = 100;` (Session-Parameter) den Recall erhöhen. Hinweis: Der SQLite-Testpfad sucht brute-force und ist kein Maßstab.

## 2. Retriever & RAG

- `retriever_top_k` (5) und `retriever_max_distance` (0.8): kleinere Werte = weniger Kontext-Tokens, schnellere LLM-Aufrufe; pro Setup-Collection übersteuerbar (`top_k`, `max_distance`).
- Chunking pro Collection: `chunk_size`/`chunk_overlap` — große Chunks senken die Chunk-Zahl, vergrößern aber den Prompt je Treffer.
- Regel-Engine: `weight`-Regeln wirken als Score-Multiplikator (Oversampling ×3); viele Regex-Regeln verlangsamen die Ingestion, nicht die Suche.
- `embedding_cache_size` (5000): LRU für Embeddings — erhöhen, wenn dieselben Queries/Chunks häufig embeddet werden.

## 3. Caches & TTLs

| Cache | Setting | Hinweis |
|---|---|---|
| Settings | — (invalidiert bei PUT) | kein Tuning nötig |
| Modell-Registry | `model_registry_cache_ttl_s` (60) | höher = weniger DB-Reads, langsamere Key-/Modell-Updates |
| Setup-Resolver | `setup_cache_ttl_s` (30) | Admin-Saves invalidieren sofort; TTL greift nur bei direkten DB-Änderungen |
| Agent-Registry | `agent_cache_ttl_s` (30) | dito; Graceful Degradation bei DB-Fehlern |

## 4. LLM-Aufrufe

- `llm_timeout_s` (120) / `llm_max_retries` (2): Retries multiplizieren die Worst-Case-Latenz.
- `tool_loop_max_iterations` (5) bzw. `max_iterations` je Agent: harte Obergrenze für LLM-Runden pro Anfrage.
- Token-Budgets (`max_tokens_per_day` je Agent) begrenzen Kosten, nicht Latenz.
- Prompt-Größe: `agent_prompt_max_chars` (12000) und `agent_memory_snapshot_chars` (2000) kappen den System-Prompt (Heuristik ~4 Zeichen/Token).
- Streaming: In den Modi rag/passthrough echtes Token-Streaming; tool_calling/agent liefern Events live, die Antwort als ein Block (Seam, siehe CLAUDE.md).

## 5. Datenbank & App

- Bootstrap (`.env`, Neustart): `DB_POOL_SIZE` (10) / `DB_MAX_OVERFLOW` (20) — bei vielen parallelen Heartbeats/Requests erhöhen; `pool_pre_ping` und `pool_recycle=1800` sind gesetzt.
- Wachstum begrenzen die Cleanup-Jobs (siehe Betriebshandbuch §4); `api_log`, `agent_runs`, `tool_executions`, `chat_history` sind auf `created_at` indiziert.
- `request_log_enabled=false` schaltet das Request-Logging ab (ein DB-Write pro Request); alternativ Pfade über `request_log_exclude_paths` ausnehmen.
- Heartbeat-Last: `heartbeat_max_parallel` (3) begrenzt gleichzeitige Zyklen; `heartbeat_tick_s` bestimmt die Prüffrequenz.

## 6. Offen / noch nicht vermessen

*Stand 2026-06-12:* SSE-Plumbing mit 15 parallelen Streams gegen echtes PostgreSQL verifiziert (<1 s, Fake-Provider); HNSW-Index-Erzeugung mit Settings-Parametern in der DB bestätigt. Ein realer Lasttest mit echtem LLM (Latenz/Durchsatz unter Last) und HNSW-Benchmarks mit großen Korpora bleiben bedarfsgetrieben offen.
