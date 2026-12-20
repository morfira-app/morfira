<!-- translated from LOKALES-MODELL.de.md, sha256:05b4f5339c74 -->
**English** · [Deutsch](LOKALES-MODELL.de.md)

# Connecting a local model (sovereign operation)

> As of 2026-06-24. ROADMAP block 1, sovereignty. **Verified live end to end** against Ollama
> (`llama3`): `Apps → Core → local model` works, no cloud call — see step 3
> ([`validation/verify-local-model.mjs`](../validation/verify-local-model.mjs)). The connection is
> pure configuration — **no code**.

## Why

Today Morfira Core still calls **OpenAI** via litellm (`CORE_OPENAI_API_KEY`) — which means data and AI
calls leave the customer environment. Real sovereignty (= the sovereignty promise) arises as soon as a
**local model** runs behind Core: `Apps → Core → local model`, **not a single byte leaves the house**.
litellm speaks to any OpenAI-compatible local backend — Ollama, vLLM, llama.cpp, LM Studio.

## Prerequisite (once, when you get started)

A local model server, reachable in an OpenAI-compatible way. We recommend **Ollama** (simplest):

```bash
# 1) Install Ollama (https://ollama.com) and pull a model
ollama pull qwen2.5:7b-instruct        # or llama3.1:8b, mistral-nemo, …
# 2) By default, Ollama listens on http://localhost:11434 (OpenAI-compatible: /v1)
```

> **Network reachability from the Compose stack:** Core runs in a container and reaches the host via
> `http://host.docker.internal:11434/v1` — the bundle sets up that name for Core and Apps, on Linux too.
> Ollama must listen on all interfaces: `OLLAMA_HOST=0.0.0.0 ollama serve`.

## At installation

`scripts/install.sh` does steps 1 and 2 itself if you choose `local` when asked for the language
model: it asks for the address of the model server and the name of the model (for Ollama as in
`ollama list`). At the end, `scripts/core-einrichten.sh` registers the model in Core under the name
**`local`**, explicitly classifies it as “in the house” and asks it once whether it answers. The output
says whether it answers — and if not, what to check. The apps use `local` as the default model as long
as no other is chosen in the administration.

The settings are in the `.env` (`CORE_LLM`, `CORE_LLM_BASE`, `CORE_LLM_MODEL`,
`APPS_AI_BACKEND_MODEL`). The script never changes an existing entry: to change the address or the
model later, do so in the administration under **AI & Knowledge › AI models › Models in Core** — or
delete the entry there and run `scripts/core-einrichten.sh` again.

You need the following steps if you chose `later` at installation or want to register another model.

## Step 1 — Register the model in Morfira Core

**In the UI** (recommended): `http://localhost:8091/core/` → **Models** → *New*:

| Field | Value (Ollama example) |
|---|---|
| **Name** | `qwen-local` (freely selectable — this name appears later in the Apps dropdowns) |
| **litellm_model** | `openai/qwen2.5:7b-instruct` (prefix `openai/` = OpenAI-compatible backend) |
| **api_base** | `http://host.docker.internal:11434/v1` |
| **api_key** | leave empty (Ollama needs none) |
| **Data location** | `Local` — otherwise `host.docker.internal` counts as external because of the dots in the name, and personal values would reach the model only as placeholders |

**Or via API** (against Core's admin endpoint, key `CORE_ADMIN_KEY` from the `.env`):

```bash
curl -sS -X POST http://localhost:8091/api/v1/admin/models \
  -H "Authorization: Bearer $CORE_ADMIN_KEY" -H 'Content-Type: application/json' \
  -d '{"name":"qwen-local","litellm_model":"openai/qwen2.5:7b-instruct","api_base":"http://host.docker.internal:11434/v1"}'
```

Check that Apps sees the model (it reads Core's `/v1/models`):

```bash
# in the repository directory — get an admin token, then:
curl -sS http://localhost:8081/api/admin/ai/models -H "Authorization: Bearer <APPS_ADMIN_TOKEN>"
# → now contains {"id":"qwen-local"}
```

## Step 2 — Set it as the default model (no code)

In Morfira: **Admin – App → Connections → AI assistant**:

- **Default model (global):** choose `qwen-local` → all AI functions without their own model use it.
- **Optionally per function:** under *Default model per function*, for example, put vision on a
  multimodal local model and classification on a small/fast one (see [`ROADMAP.md`](../ROADMAP.md) block 1).

With that, every AI call runs through the local model. **OpenAI remains opt-in only** (its own
registry entry) but is no longer a default.

The default models set this way are the **default AI** — every app uses them without approval. Every
**further** model of a global connection (another model, a Core setup) is chosen by an app only after
approval in its administration under **Data access** → *Global AI connections* (Apps ADR 0223).

## Step 3 — Cross-check (one-shot harness)

The harness registers the model idempotently, checks that Core **and** Apps list it, and sends a real
completion over **exactly the path Apps uses** (`POST /v1/chat/completions`):

```bash
# in the repository directory — keys from the Core .env (API_KEY/ADMIN_API_KEY):
CORE_URL=http://localhost:8000 \
CORE_API_KEY=<CORE_API_KEY> CORE_ADMIN_KEY=<CORE_ADMIN_KEY> \
LOCAL_MODEL_BASE=http://localhost:11434/v1 LOCAL_MODEL=llama3:latest MODEL_NAME=local-ollama \
APPS_URL=http://localhost:8081 \
node validation/verify-local-model.mjs
# → ✅ Sovereign: Apps → Core → local model works — no cloud call needed.
```

> Verified (2026-06-24) against a running Ollama (`llama3:latest`): registration, `/v1/models`
> and a real answer from the local model over the Apps path — all green.

Alternatively, the existing harness `node validation/config/model-selection.mjs` (builds a mini app
via the default model) or a real build via the AI assistant panel (`:8081`).

## The knowledge base's embedding model

The language model words the answers; the **embedding model** decides which sections of the knowledge
base are found at all. Out of the box, the `hash_embedder` is active — it needs neither a model nor a
key, but only counts letters; the setup status warns about every knowledge base that uses it.

- **The bundle brings the service along.** `docker-compose.morfira.embedder.yml` starts
  `text-embeddings-inference` as the `embedder` service; Core reaches it as `http://embedder:80/v1`.
  On a running instance, `scripts/enable-embedder.sh` adds it (writes model and address to the `.env`,
  waits for its health, registers the knowledge base with Core).
- **Installer:** `scripts/install.sh` asks for `CORE_EMBEDDER` (`local` | `openai` | `test` | `later`).
  For `local`, the base URL (`CORE_EMBED_BASE`) and model (`CORE_EMBED_MODEL`) are prefilled with the
  bundled service and `intfloat/multilingual-e5-small`, and the overlay comes along.
- **Which model:** spike V3 measured on our own data (2,623 sections, 12 questions):

  | Model | MRR | s/100 sections | RAM in the service |
  |---|---|---|---|
  | `intfloat/multilingual-e5-small` *(default)* | 0.604 | **9.7** | 1,659 MB |
  | `BAAI/bge-m3` *(quality option)* | **0.715** | 128.2 | 2,758 MB |

  The gap in hit rate stays invisible at Recall@5 (both 12/12), while the compute time differs by a
  factor of thirteen. `bge-m3` via `scripts/enable-embedder.sh --model BAAI/bge-m3`.
  **Not Ollama as an embedding service:** it processes batches sequentially — the same `bge-m3`
  needs 894.9 s per 100 sections there instead of 128.2, and its image weighs 9.18 GB instead of 938 MB.
- **E5 needs its prefixes.** `multilingual-e5-*` is trained with `query: …`/`passage: …`; without
  them almost every text lies close to every other (measured on the instance on 2026-10-02:
  0.92–0.95 between unrelated notes). For an E5 model, provisioning therefore sets
  `query_prefix`/`document_prefix` in the knowledge base's options (Core ADR-043). An **existing,
  populated** knowledge base gets them only through the migration — the stored vectors were created
  without a prefix; `core-einrichten.sh` reports this. Independently of that, retrieval fetches
  sections by the question's **words** as a second candidate channel (`retriever_hybrid`, on by
  default).
- **Setup:** `scripts/core-einrichten.sh` (at the end of `install.sh`, after `upgrade.sh`) then creates the knowledge base `wissen`. Core asks the
  embedder itself for the dimension (`POST /api/v1/admin/collections/embedder-probe`).
- **Switching later:** A **populated** knowledge base changes its embedder only through the migration
  (Administration → AI & knowledge → Knowledge base → Collections → “Migration”, Core ADR-022). It
  re-embeds everything and switches only then; until then, search keeps running on the old embedder.
  Measured: 2,555 sections in 7.5 minutes with a small multilingual model on four CPU cores.

## Notes

- **Vision/multimodal:** for `ai_vision_extract`, register a multimodal local model (e.g.
  `openai/llama3.2-vision`/`minicpm-v` via Ollama) and choose it as the vision default per function.
- **Not a byte outward:** as soon as no registry entry points to OpenAI/cloud any more **and** no
  default refers to one, nothing leaves the customer environment. `CORE_OPENAI_API_KEY` can then be dropped.
- **Performance:** local 7–8B models suffice for classification/extraction/summarization; for complex
  builds/agents, register a larger local model (vLLM on GPU) if needed and assign it per function.
