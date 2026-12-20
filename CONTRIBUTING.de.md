[English](CONTRIBUTING.md) · **Deutsch**

# Beitragen zu Morfira

Danke für dein Interesse! Morfira ist ein Monorepo mit diesen Teilprojekten:

- `morfira-apps/` — No-Code-App-Plattform (TypeScript: React 19 + Express, pnpm/Turborepo)
- `morfira-core/` — KI-Plattform (Python 3.12: FastAPI + SQLAlchemy async, uv; React-Frontend)
- `morfira-solver/` — Optimierungsdienst (Python 3.12, uv)
- `morfira-einvoice-validator/` — Prüfdienst für E-Rechnungen (Abbild um den KoSIT-Validator)

Wie die Teile zusammenspielen und wo man etwas erweitert, steht in
[`docs/ARCHITEKTUR.de.md`](./docs/ARCHITEKTUR.de.md).

## Wie Beiträge übernommen werden

Morfira wird in einem eigenen Arbeits-Repo entwickelt; dieses öffentliche Repo bekommt in Abständen einen neuen
Stand. Ein Pull Request wird deshalb **nicht direkt gemergt**: Er wird geprüft, ins Arbeits-Repo übernommen und
erscheint mit dem nächsten Stand. Der PR wird dann mit einem Hinweis geschlossen; deine Urheberschaft bleibt als
`Co-authored-by` im Commit erhalten. Issues und Diskussionen laufen ganz normal hier.

## Entwicklungsumgebung

Voraussetzungen: Linux (oder WSL2) mit Bash ≥ 4, Git, Docker mit Compose ≥ 2.24, Node.js 22 mit pnpm ≥ 11
(`corepack enable`), Python 3.12 mit [uv](https://docs.astral.sh/uv/). `.nvmrc` und `.python-version` im Root
nennen die Versionen.

**Apps** (aus `morfira-apps/`):

```bash
pnpm install
docker compose up -d          # PostgreSQL 16 für die Entwicklung (Port 5432)
pnpm db:migrate
pnpm dev                      # Frontend :5173, Backend :3001
```

Konfiguration liest das Backend aus `morfira-apps/.env`; alle Variablen mit ihren Vorgaben stehen in
`apps/backend/src/config.ts`. Für die Anmeldung in der Entwicklung `ALLOW_DEV_LOGIN=1` und ein eigenes
`DEV_LOGIN_PASSWORD` (mindestens 12 Zeichen) setzen — nie in Produktion.

**Core** (aus `morfira-core/backend/`; dort liegt `pyproject.toml`):

```bash
uv sync
uv run python -m uvicorn app.main:app --reload   # :8000
```

Der Core braucht eine PostgreSQL mit pgvector; die Adresse steht in `DATABASE_URL` (Vorgabe und alle weiteren
Variablen in `app/core/config.py`, lesbar auch aus `morfira-core/backend/.env`). Die Tests laufen ohne Datenbank
auf SQLite; nur die PostgreSQL-gebundenen lesen `TEST_POSTGRES_URL`.

**Das ganze Bündel** wie im Betrieb: siehe README, „In 15 Minuten ausprobieren“.

## Quality-Gates (Pflicht vor jedem PR)

Dieselben Befehle fährt die CI (`.github/workflows/ci.yml`) als blockierendes Gate:

```bash
# Apps (aus morfira-apps/)
pnpm check:imports && pnpm build && pnpm typecheck && pnpm lint && pnpm test
pnpm test:pg          # Postgres-Tests; braucht TEST_PG_URL auf eine Wegwerf-Datenbank

# Core-Backend (aus morfira-core/backend/)
uv run ruff check . ../plugins && uv run ruff format --check . ../plugins && uv run mypy app && uv run pytest -q

# Core-Frontend (aus morfira-core/frontend/)
npm ci && npm run lint && npm run test && npm run build

# Solver (aus morfira-solver/)
uv run ruff check app tests && uv run ruff format --check app tests && uv run mypy app && uv run pytest -q

# Bündel (aus dem Root): die Skript-Wächter
for t in scripts/__tests__/*.test.sh; do "$t" || echo "ROT: $t"; done
```

Ein grüner Lauf zeigt viel Ausgabe auf stderr (absichtlich provozierte Fehlerfälle) — entscheidend ist der
Exit-Code. Alle Gates zusammen dauern auf einem üblichen Rechner rund 45 Minuten. Zusätzlich läuft bei jedem PR
ein Secret-Scan (gitleaks) über den Baum; bekannte Attrappen in Tests stehen in
`scripts/audit/gitleaks-bekannt.txt`. **Kein `.github/` in
Teilprojekten anlegen** (GitHub liest nur das Root).

## Grundregeln

1. **Erweitern statt Sonderfall.** Neue Fähigkeiten entstehen als Registry-Eintrag oder Plugin an einem
   bestehenden Erweiterungspunkt (Liste in `docs/ARCHITEKTUR.de.md`) — nie als Sonderfall im Kern. Im Zweifel erst ein
   Issue.
2. **Tests gehören zur Änderung**, neben dem Code. Sicherheitsrelevante Pfade haben Pflicht-Tests. Eine neue Regel
   bekommt einen Test, der sie prüft — eine Regel, die nur im Text steht, veraltet still.
3. **Texte der Oberfläche** stehen in den Sprachdateien (`morfira-apps/apps/frontend/src/locales/de.json` und
   `en.json`), nie fest im Code.
4. **Schemaänderungen nur über eine neue Migration** mit der nächsten Nummer. Eine schon ausgelieferte Migration
   nicht inhaltlich ändern: Der Läufer merkt sich nur den Dateinamen, Instanzen, die sie gelaufen sind, sähen die
   Änderung nie.
5. **Sprachen:** Morfira gibt es auf Deutsch und Englisch.
   - **Kommentare im Code, Testnamen und Log-Meldungen englisch.** Der Wächter
     `scripts/audit/comment-language.py` lässt keine neue deutsche Kommentarzeile zu; der ältere deutsche Bestand
     wird übersetzt. Hast du deutsche Kommentare übersetzt, zieh die Basis nach:
     `python3 scripts/audit/comment-language.py --update`.
   - **Neue Bezeichner englisch.** Vorhandene deutsche Bezeichner, Datei- und Ordnernamen bleiben; was sie
     bedeuten, steht im Glossar.
   - **Texte der Oberfläche immer in beiden Sprachen** (Regel 3), Fachbegriffe nach dem Glossar
     [`docs/GLOSSARY.md`](./docs/GLOSSARY.md), amerikanische Schreibweise.
   - **Commit-Texte** deutsch oder englisch. Sprechende Betreffzeile: was und warum.
6. **Lizenz:** Das ganze Repository steht unter Apache-2.0 (`LICENSE`, `NOTICE`). Was du einreichst, steht
   nach Abschnitt 5 der Lizenz ebenfalls unter Apache-2.0. Eine gesonderte Zustimmung (CLA, DCO) gibt es nicht.
7. **Abhängigkeiten — die Lizenzregel** (sie gilt für alle Teilprojekte und steht nur hier): Erlaubt ist, was
   kommerziell frei nutzbar ist, also permissive Lizenzen (MIT, ISC, BSD, Apache-2.0 und vergleichbare) und
   schwaches Copyleft auf Dateiebene (MPL-2.0), solange die Bibliothek unverändert bleibt. Nicht erlaubt sind
   starkes Copyleft (GPL, AGPL) und „source-available“-Lizenzen (BSL, SSPL, Commons Clause). Ein fremdes Abbild
   mit GPL-Bestandteilen nur unverändert, im eigenen Container und nur über das Netz angesprochen. Vor jeder
   neuen Abhängigkeit die Lizenz prüfen; Prüfungen und Ausnahmen stehen im Lizenz-Log
   [`morfira-apps/docs/LICENSES.de.md`](./morfira-apps/docs/LICENSES.de.md).

## Ablauf

1. Issue eröffnen (Fehler oder Wunsch) — bei größeren Änderungen bitte vor der Umsetzung.
2. Branch von `master`, kleine, zusammenhängende Commits.
3. Doku im selben PR nachziehen (README, `docs/`, Hilfe-Dateien unter `morfira-apps/docs/help/`).
4. PR gegen `master`; die CI muss grün sein.

## Sicherheit

Sicherheitslücken bitte **nicht** als öffentliches Issue melden — siehe [`SECURITY.de.md`](./SECURITY.de.md).
