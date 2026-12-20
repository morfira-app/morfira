[English](README.md) · **Deutsch**

# Morfira Core

Modulare KI-Plattform: konfigurierbare KI-API (LLMs + Tools + Skills + MCPs + eigener Kontext als komponierbare **Setups** mit eigenen Endpunkten) und ein **Multi-Level-Agenten-System** mit Heartbeats, Aufgaben und Genehmigungs-Workflow — parametriert und überwacht über ein React-Frontend.

## Status

✅ **v1 umgesetzt** (Phasen 0–11): OpenAI-kompatibles Gateway, Setups (rag/passthrough/tool_calling/agent), Wissensbasis mit Collections, Tool-Katalog + MCP, Multi-Level-Agenten mit Heartbeats und Genehmigungs-Workflow, React-Admin-Frontend, Härtung und Deployment-Stack. Betrieb: [`docs/BETRIEBSHANDBUCH.de.md`](docs/BETRIEBSHANDBUCH.de.md).

**Schnellstart (Dev):** `docker compose up -d postgres` → `cd backend && uv sync && uv run uvicorn app.main:app --reload` → `cd frontend && npm install && npm run dev` → `http://localhost:5173` (Anmeldung mit `ADMIN_API_KEY`). **Produktion:** `.env.production.example` → `.env`, dann `docker compose -f docker-compose.prod.yml up -d --build`.

## Struktur

| Pfad | Inhalt |
|---|---|
| `backend/` | FastAPI-Backend (Python 3.12, async, PostgreSQL + pgvector) |
| `frontend/` | React + TypeScript (Parametrierung & Monitoring) |
| `plugins/` | First-Party- und Custom-Plugins (Tools, Parser, Datenquellen, MCP, …) |
| `docs/` | Betriebshandbuch, Texterkennung, Performance |

## Leitprinzipien

1. **Alles ist ein Plugin** — auch die Built-ins laufen über den Plugin-Kernel.
2. **Konfiguration statt Deployment** — Laufzeitparameter in der DB, pflegbar im Frontend.
3. **Komposition über Setups** — ein Setup = Modus + Modell + Prompts + Tools + Skills + MCPs + Wissen + optionaler Agenten-Baum.
4. **Sicherheit by Default** — extern schreibende Aktionen nur mit menschlicher Genehmigung oder einer Freigabe-Regel, die ein Mensch vorab angelegt hat (Grenzen: [`SECURITY.de.md`](../SECURITY.de.md)).

Aufbau: [`docs/ARCHITEKTUR.de.md`](../docs/ARCHITEKTUR.de.md) · Beitragen: [`CONTRIBUTING.de.md`](../CONTRIBUTING.de.md).
