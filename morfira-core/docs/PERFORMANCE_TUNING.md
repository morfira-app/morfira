<!-- translated from PERFORMANCE_TUNING.de.md, sha256:0e46298ec0ba -->
**English** · [Deutsch](PERFORMANCE_TUNING.de.md)

# Morfira Core — performance tuning

> As of 2026-06-11 (phase 10). All parameters mentioned are runtime settings (effective immediately) unless noted otherwise.

## 1. Vector search (pgvector / HNSW)

Vectors live per embedding dimension in partition tables `chunk_vectors_<dim>` with an HNSW index (cosine). The index parameters apply **when a new partition is created**:

| Setting | Default | Effect |
|---|---|---|
| `hnsw_m` | 16 | Edges per node — higher = better recall, more memory/build time |
| `hnsw_ef_construction` | 64 | Build quality — higher = better index, slower build |

Re-tune an existing partition (search downtime on that dimension):

```sql
DROP INDEX core.ix_chunk_vectors_<dim>_hnsw;
CREATE INDEX ix_chunk_vectors_<dim>_hnsw ON core.chunk_vectors_<dim>
  USING hnsw (embedding vector_cosine_ops) WITH (m = 24, ef_construction = 128);
```

On the query side, `SET hnsw.ef_search = 100;` (session parameter) can raise recall. Note: the SQLite test path searches by brute force and is no benchmark.

## 2. Retriever & RAG

- `retriever_top_k` (5) and `retriever_max_distance` (0.8): smaller values = fewer context tokens, faster LLM calls; can be overridden per setup collection (`top_k`, `max_distance`).
- Chunking per collection: `chunk_size`/`chunk_overlap` — large chunks lower the chunk count but enlarge the prompt per hit.
- Rule engine: `weight` rules act as a score multiplier (oversampling ×3); many regex rules slow down ingestion, not search.
- `embedding_cache_size` (5000): LRU for embeddings — raise it if the same queries/chunks are embedded often.

## 3. Caches & TTLs

| Cache | Setting | Note |
|---|---|---|
| Settings | — (invalidated on PUT) | no tuning needed |
| Model registry | `model_registry_cache_ttl_s` (60) | higher = fewer DB reads, slower key/model updates |
| Setup resolver | `setup_cache_ttl_s` (30) | admin saves invalidate immediately; the TTL applies only to direct DB changes |
| Agent registry | `agent_cache_ttl_s` (30) | ditto; graceful degradation on DB errors |

## 4. LLM calls

- `llm_timeout_s` (120) / `llm_max_retries` (2): retries multiply the worst-case latency.
- `tool_loop_max_iterations` (5) or `max_iterations` per agent: hard upper limit for LLM rounds per request.
- Token budgets (`max_tokens_per_day` per agent) limit costs, not latency.
- Prompt size: `agent_prompt_max_chars` (12000) and `agent_memory_snapshot_chars` (2000) cap the system prompt (heuristic ~4 characters/token).
- Streaming: in rag/passthrough modes, true token streaming; tool_calling/agent deliver events live, the answer as one block (seam, see CLAUDE.md).

## 5. Database & app

- Bootstrap (`.env`, restart): `DB_POOL_SIZE` (10) / `DB_MAX_OVERFLOW` (20) — raise with many parallel heartbeats/requests; `pool_pre_ping` and `pool_recycle=1800` are set.
- Growth is limited by the cleanup jobs (see [operations manual](BETRIEBSHANDBUCH.md) §4); `api_log`, `agent_runs`, `tool_executions`, `chat_history` are indexed on `created_at`.
- `request_log_enabled=false` turns off request logging (one DB write per request); alternatively exclude paths via `request_log_exclude_paths`.
- Heartbeat load: `heartbeat_max_parallel` (3) limits concurrent cycles; `heartbeat_tick_s` determines the check frequency.

## 6. Open / not yet measured

*As of 2026-06-12:* SSE plumbing verified with 15 parallel streams against real PostgreSQL (<1 s, fake provider); HNSW index creation with settings parameters confirmed in the DB. A real load test with a real LLM (latency/throughput under load) and HNSW benchmarks with large corpora remain open, driven by need.
