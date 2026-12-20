<!-- translated from README.de.md, sha256:72a77f7a7ca5 -->
**English** · [Deutsch](README.de.md)

# Morfira Core

Modular AI platform: a configurable AI API (LLMs + tools + skills + MCPs + your own context as composable **setups** with their own endpoints) and a **multi-level agent system** with heartbeats, tasks and an approval workflow, configured and monitored through a React frontend.

## Status

✅ **v1 implemented** (phases 0–11): OpenAI-compatible gateway, setups (rag/passthrough/tool_calling/agent), knowledge base with collections, tool catalog + MCP, multi-level agents with heartbeats and approval workflow, React admin frontend, hardening and deployment stack. Operations: [`docs/BETRIEBSHANDBUCH.md`](docs/BETRIEBSHANDBUCH.md).

**Quick start (dev):** `docker compose up -d postgres` → `cd backend && uv sync && uv run uvicorn app.main:app --reload` → `cd frontend && npm install && npm run dev` → `http://localhost:5173` (log in with `ADMIN_API_KEY`). **Production:** `.env.production.example` → `.env`, then `docker compose -f docker-compose.prod.yml up -d --build`.

## Structure

| Path | Contents |
|---|---|
| `backend/` | FastAPI backend (Python 3.12, async, PostgreSQL + pgvector) |
| `frontend/` | React + TypeScript (configuration and monitoring) |
| `plugins/` | First-party and custom plugins (tools, parsers, data sources, MCP, …) |
| `docs/` | Operations manual, text recognition, performance |

## Guiding principles

1. **Everything is a plugin**: the built-ins also run through the plugin kernel.
2. **Configuration instead of deployment**: runtime parameters live in the database and are maintained in the frontend.
3. **Composition through setups**: one setup = mode + model + prompts + tools + skills + MCPs + knowledge + an optional agent tree.
4. **Secure by default**: actions that write to the outside only with human approval or an approval rule that a human set up in advance (limits: [`SECURITY.md`](../SECURITY.md)).

Architecture: [`docs/ARCHITEKTUR.md`](../docs/ARCHITEKTUR.md) · Contributing: [`CONTRIBUTING.md`](../CONTRIBUTING.md).
