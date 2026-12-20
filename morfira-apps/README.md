<!-- translated from README.de.md, sha256:d8c2af754116 -->
**English** · [Deutsch](README.de.md)

# Morfira

![CI](https://github.com/morfira-app/morfira/actions/workflows/ci.yml/badge.svg)

**Morfira** is a generic multi-app platform: the pages, layouts, and UI elements of every app are configured entirely in JSON (PostgreSQL JSONB). Users build arbitrary apps with a visual page editor, with no code at all.

Core principle: **JSON-first + schema-driven**. Element configurations live in the database, the editor generates its forms from `config_schema` entries, and a new element type needs only schema rows instead of editor code.

> Structure and extension points: [`docs/ARCHITEKTUR.md`](../docs/ARCHITEKTUR.md) · Contributing and rules: [`CONTRIBUTING.md`](../CONTRIBUTING.md)

---

## Tech stack

| Layer | Technology |
|-------|-------------|
| Frontend | React 19 + TypeScript 5, Vite 6 |
| Routing / Data | TanStack Router + TanStack Query |
| State (Editor) | Zustand + zundo (Undo/Redo) |
| UI | Tailwind CSS, @dnd-kit, TanStack Table, Recharts, CodeMirror 6, Lucide |
| Forms / Validation | React Hook Form + Zod |
| Backend | Node.js + Express + TypeScript |
| Database | PostgreSQL 16 (node-postgres `pg`) |
| Monorepo | Turborepo + pnpm Workspaces |
| Tests | Vitest + Testing Library + Playwright |

---

## Monorepo structure

```
morfira-apps/
├── apps/
│   ├── frontend/          # Vite + React 19 SPA
│   └── backend/           # Express API
├── packages/
│   ├── types/             # Shared TypeScript interfaces
│   ├── token-resolver/    # Token resolver (server + client)
│   └── zod-schemas/       # Zod schemas; types are inferred
├── db/migrations/         # Sequential SQL migrations
├── docker-compose.yml     # PostgreSQL 16
└── turbo.json             # Turborepo pipeline
```

---

## Prerequisites

- **Node 22** (recommended via [nvm](https://github.com/nvm-sh/nvm))
- **pnpm 11** (`corepack enable` uses the version pinned in `package.json`, `pnpm@11.5.1`)
- **Docker** (for PostgreSQL 16)

```bash
# Node via nvm
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 22

# pnpm via corepack
corepack enable
```

---

## Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Prepare the environment
cp .env.example .env
# Set at least JWT_SECRET and COOKIE_SECRET in .env (the defaults are insecure)

# 3. Start the database and apply migrations
docker compose up -d
pnpm db:migrate

# 4. Start development (frontend :5173, backend :3001)
pnpm dev
```

**Dev login:** only with `ALLOW_DEV_LOGIN=1` and your own `DEV_LOGIN_PASSWORD` (at least 12 characters), never in production (ADR 0163). One password applies to every username; `admin` gets admin and superadmin permissions, any other username does not. For local development, enter both values in `morfira-apps/.env`.

---

## Commands

```bash
pnpm dev          # Frontend (:5173) + backend (:3001) in parallel
pnpm build        # Turborepo build (packages → apps)
pnpm typecheck    # Type check across all packages
pnpm lint         # ESLint (flat config; no any, no console.log)
pnpm test         # Vitest
pnpm test:e2e     # Playwright E2E

pnpm db:migrate   # Apply pending migrations
pnpm db:status    # Show applied migrations

# Single package:
pnpm --filter @morfira/token-resolver test
```

---

## Architecture highlights

- **Token system** – Every text field can contain `${scope.KEY}` tokens that are resolved at runtime (priority: `params > page > user > app > sys`). Shared via `packages/token-resolver` (server + client).
- **Element registry (plugin architecture)** – Element types are registered in `features/elements/registry.ts`, never hard-coded in the renderer. New type = component + registry entry + `config_schema` rows.
- **Dependency graph** – When the value of an input element changes, only dependent elements are reloaded, not the whole page.
- **Editor/viewer isolation** – `features/page-viewer` contains no editor code; the editor imports viewer components for the live preview.
- **i18n on two levels** – Platform UI via react-i18next (German and English, default per instance); user-created content via `$i18n` locale objects in JSONB.

Details: [`docs/ARCHITEKTUR.md`](../docs/ARCHITEKTUR.md).

---

## Contributing (branch workflow)

`main` is the protected branch that is always runnable. You do **not commit directly to `main`**:

```bash
# 1. Feature branch from the current main
git switch main && git pull
git switch -c feat/short-description      # or fix/… , chore/… , docs/…

# 2. Work, commit
git add -A && git commit -m "Description"

# 3. Push and open a pull request
git push -u origin feat/short-description
```

**Quality gate (mandatory):** Before calling something “done”, `pnpm typecheck`, `pnpm lint`, and `pnpm test` must be green. The same checks run automatically in CI for every push and PR.

The full coding rules (ESM imports with `.js`, no `any`, feature-first structure, migration discipline, and more) are in [`CONTRIBUTING.md`](../CONTRIBUTING.md) and [`docs/ARCHITEKTUR.md`](../docs/ARCHITEKTUR.md) (conventions).
