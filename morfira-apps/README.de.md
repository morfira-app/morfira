[English](README.md) · **Deutsch**

# Morfira

![CI](https://github.com/morfira-app/morfira/actions/workflows/ci.yml/badge.svg)

**Morfira** ist eine generische Multi-App-Plattform: Seiten, Layouts und UI-Elemente jeder App werden vollständig in JSON (PostgreSQL JSONB) konfiguriert. Nutzer bauen beliebige Apps über einen visuellen Page-Editor – ganz ohne Code.

Kernprinzip: **JSON-First + Schema-Driven**. Element-Konfigurationen liegen in der Datenbank, der Editor generiert seine Formulare aus `config_schema`-Einträgen, und ein neuer Element-Typ braucht nur Schema-Zeilen statt Editor-Code.

> Aufbau und Erweiterungspunkte: [`docs/ARCHITEKTUR.de.md`](../docs/ARCHITEKTUR.de.md) · Beitragen und Regeln: [`CONTRIBUTING.de.md`](../CONTRIBUTING.de.md)

---

## Tech Stack

| Layer | Technologie |
|-------|-------------|
| Frontend | React 19 + TypeScript 5, Vite 6 |
| Routing / Data | TanStack Router + TanStack Query |
| State (Editor) | Zustand + zundo (Undo/Redo) |
| UI | Tailwind CSS, @dnd-kit, TanStack Table, Recharts, CodeMirror 6, Lucide |
| Forms / Validierung | React Hook Form + Zod |
| Backend | Node.js + Express + TypeScript |
| Datenbank | PostgreSQL 16 (node-postgres `pg`) |
| Monorepo | Turborepo + pnpm Workspaces |
| Tests | Vitest + Testing Library + Playwright |

---

## Monorepo-Struktur

```
morfira-apps/
├── apps/
│   ├── frontend/          # Vite + React 19 SPA
│   └── backend/           # Express API
├── packages/
│   ├── types/             # Geteilte TypeScript-Interfaces
│   ├── token-resolver/    # Token-Resolver (Server + Client)
│   └── zod-schemas/       # Zod-Schemas; Typen werden inferiert
├── db/migrations/         # Sequenzielle SQL-Migrationen
├── docker-compose.yml     # PostgreSQL 16
└── turbo.json             # Turborepo-Pipeline
```

---

## Voraussetzungen

- **Node 22** (empfohlen via [nvm](https://github.com/nvm-sh/nvm))
- **pnpm 11** (`corepack enable` nutzt die in `package.json` gepinnte Version `pnpm@11.5.1`)
- **Docker** (für PostgreSQL 16)

```bash
# Node via nvm
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 22

# pnpm via corepack
corepack enable
```

---

## Setup

```bash
# 1. Abhängigkeiten installieren
pnpm install

# 2. Environment vorbereiten
cp .env.example .env
# In .env mindestens JWT_SECRET und COOKIE_SECRET setzen (Defaults sind unsicher)

# 3. Datenbank starten und Migrationen anwenden
docker compose up -d
pnpm db:migrate

# 4. Entwicklung starten (Frontend :5173, Backend :3001)
pnpm dev
```

**Dev-Login:** nur mit `ALLOW_DEV_LOGIN=1` und einem eigenen `DEV_LOGIN_PASSWORD` (mindestens 12 Zeichen), nie in Produktion (ADR 0163). Ein Passwort gilt für jeden Benutzernamen; `admin` erhält Admin- und Superadmin-Rechte, jeder andere Benutzername nicht. Für die lokale Entwicklung beide Werte in `morfira-apps/.env` eintragen.

---

## Befehle

```bash
pnpm dev          # Frontend (:5173) + Backend (:3001) parallel
pnpm build        # Turborepo-Build (packages → apps)
pnpm typecheck    # Typprüfung über alle Pakete
pnpm lint         # ESLint (flat config; kein any, kein console.log)
pnpm test         # Vitest
pnpm test:e2e     # Playwright E2E

pnpm db:migrate   # Ausstehende Migrationen anwenden
pnpm db:status    # Angewandte Migrationen anzeigen

# Einzelnes Paket:
pnpm --filter @morfira/token-resolver test
```

---

## Architektur-Highlights

- **Token-System** – Jedes Textfeld kann `${scope.KEY}`-Tokens enthalten, die zur Laufzeit aufgelöst werden (Priorität: `params > page > user > app > sys`). Geteilt über `packages/token-resolver` (Server + Client).
- **Element-Registry (Plugin-Architektur)** – Element-Typen werden in `features/elements/registry.ts` registriert, nie im Renderer hartkodiert. Neuer Typ = Komponente + Registry-Eintrag + `config_schema`-Zeilen.
- **Dependency-Graph** – Bei Wertänderung eines Input-Elements werden nur abhängige Elemente neu geladen, nicht die ganze Seite.
- **Editor/Viewer-Isolation** – `features/page-viewer` enthält keinen Editor-Code; der Editor importiert Viewer-Komponenten für die Live-Vorschau.
- **i18n auf zwei Ebenen** – Plattform-UI via react-i18next (Deutsch und Englisch, Vorgabe je Instanz); nutzererstellte Inhalte via `$i18n`-Locale-Objekte in JSONB.

Details: [`docs/ARCHITEKTUR.de.md`](../docs/ARCHITEKTUR.de.md).

---

## Mitwirken (Branch-Workflow)

`main` ist die geschützte, jederzeit lauffähige Branch. Es wird **nicht direkt auf `main`** committet:

```bash
# 1. Feature-Branch von aktuellem main
git switch main && git pull
git switch -c feat/kurzbeschreibung      # bzw. fix/… , chore/… , docs/…

# 2. Arbeiten, committen
git add -A && git commit -m "Beschreibung"

# 3. Pushen und Pull Request öffnen
git push -u origin feat/kurzbeschreibung
```

**Quality-Gate (verbindlich):** Vor „fertig" müssen `pnpm typecheck`, `pnpm lint` und `pnpm test` grün sein – dieselben Checks laufen automatisch in der CI für jeden Push und PR.

Die vollständigen Coding-Regeln (ESM-Imports mit `.js`, kein `any`, Feature-first-Struktur, Migrations-Disziplin u. v. m.) stehen in [`CONTRIBUTING.de.md`](../CONTRIBUTING.de.md) und [`docs/ARCHITEKTUR.de.md`](../docs/ARCHITEKTUR.de.md) (Konventionen).
