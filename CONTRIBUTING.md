<!-- translated from CONTRIBUTING.de.md, sha256:819de2b1c365 -->
**English** · [Deutsch](CONTRIBUTING.de.md)

# Contributing to Morfira

Thanks for your interest! Morfira is a monorepo with these subprojects:

- `morfira-apps/` — no-code app platform (TypeScript: React 19 + Express, pnpm/Turborepo)
- `morfira-core/` — AI platform (Python 3.12: FastAPI + SQLAlchemy async, uv; React frontend)
- `morfira-solver/` — optimization service (Python 3.12, uv)
- `morfira-einvoice-validator/` — validation service for e-invoices (image wrapping the KoSIT validator)

How the parts work together and where to extend something is described in
[`docs/ARCHITEKTUR.md`](./docs/ARCHITEKTUR.md).

## How contributions are accepted

Morfira is developed in a separate working repository; this public repository receives a new snapshot from time
to time. A pull request is therefore **not merged directly**: it is reviewed, taken over into the working
repository, and appears with the next snapshot. The PR is then closed with a note; your authorship is preserved
as `Co-authored-by` in the commit. Issues and discussions work normally here.

## Development environment

Prerequisites: Linux (or WSL2) with Bash ≥ 4, Git, Docker with Compose ≥ 2.24, Node.js 22 with pnpm ≥ 11
(`corepack enable`), Python 3.12 with [uv](https://docs.astral.sh/uv/). `.nvmrc` and `.python-version` in the
root name the versions.

**Apps** (from `morfira-apps/`):

```bash
pnpm install
docker compose up -d          # PostgreSQL 16 for development (port 5432)
pnpm db:migrate
pnpm dev                      # Frontend :5173, Backend :3001
```

The backend reads its configuration from `morfira-apps/.env`; all variables with their defaults are in
`apps/backend/src/config.ts`. To sign in during development, set `ALLOW_DEV_LOGIN=1` and your own
`DEV_LOGIN_PASSWORD` (at least 12 characters) — never in production.

**Core** (from `morfira-core/backend/`; that is where `pyproject.toml` lives):

```bash
uv sync
uv run python -m uvicorn app.main:app --reload   # :8000
```

Core needs a PostgreSQL with pgvector; the address is set in `DATABASE_URL` (default and all other variables in
`app/core/config.py`, also readable from `morfira-core/backend/.env`). The tests run without a database on
SQLite; only the PostgreSQL-bound ones read `TEST_POSTGRES_URL`.

**The whole bundle** as in production: see the README, “Try it in 15 minutes”.

## Quality gates (required before every PR)

CI (`.github/workflows/ci.yml`) runs the same commands as a blocking gate:

```bash
# Apps (from morfira-apps/)
pnpm check:imports && pnpm build && pnpm typecheck && pnpm lint && pnpm test
pnpm test:pg          # Postgres tests; needs TEST_PG_URL pointing to a throwaway database

# Core backend (from morfira-core/backend/)
uv run ruff check . ../plugins && uv run ruff format --check . ../plugins && uv run mypy app && uv run pytest -q

# Core frontend (from morfira-core/frontend/)
npm ci && npm run lint && npm run test && npm run build

# Solver (from morfira-solver/)
uv run ruff check app tests && uv run ruff format --check app tests && uv run mypy app && uv run pytest -q

# Bundle (from the root): the script guards
for t in scripts/__tests__/*.test.sh; do "$t" || echo "ROT: $t"; done
```

A green run shows a lot of output on stderr (deliberately provoked failure cases) — what matters is the exit
code. All gates together take around 45 minutes on a typical machine. In addition, every PR runs a secret scan
(gitleaks) over the tree; known dummies in tests are listed in `scripts/audit/gitleaks-bekannt.txt`. **Do not
create a `.github/` in subprojects** (GitHub only reads the root one).

## Ground rules

1. **Extend instead of special-casing.** New capabilities arrive as a registry entry or plugin at an existing
   extension point (list in `docs/ARCHITEKTUR.md`) — never as a special case in the core. When in doubt, open an
   issue first.
2. **Tests belong to the change**, next to the code. Security-relevant paths have mandatory tests. A new rule
   gets a test that checks it — a rule that exists only in text silently goes stale.
3. **UI texts** live in the language files (`morfira-apps/apps/frontend/src/locales/de.json` and `en.json`),
   never hard-coded in the code.
4. **Schema changes only through a new migration** with the next number. Do not change the content of a migration
   that has already shipped: the runner only remembers the file name, so instances that already ran it would
   never see the change.
5. **Languages:** Morfira is available in German and English.
   - **Code comments, test names and log messages in English.** The guard
     `scripts/audit/comment-language.py` does not allow any new German comment line; the older German
     comments are being translated. If you translated German comments, update the baseline:
     `python3 scripts/audit/comment-language.py --update`.
   - **New identifiers in English.** Existing German identifiers, file names and folder names stay; what they
     mean is explained in the glossary.
   - **UI texts always in both languages** (rule 3), technical terms according to the glossary
     [`docs/GLOSSARY.md`](./docs/GLOSSARY.md), American spelling.
   - **Commit messages** in German or English. A descriptive subject line: what and why.
6. **License:** The whole repository is under Apache-2.0 (`LICENSE`, `NOTICE`). What you submit is also under
   Apache-2.0 according to section 5 of the license. There is no separate agreement (CLA, DCO).
7. **Dependencies — the license rule** (it applies to all subprojects and is stated only here): what is allowed
   is whatever can be used commercially for free, that is, permissive licenses (MIT, ISC, BSD, Apache-2.0 and
   comparable) and weak file-level copyleft (MPL-2.0), as long as the library stays unmodified. Not allowed are
   strong copyleft (GPL, AGPL) and “source-available” licenses (BSL, SSPL, Commons Clause). A third-party image
   with GPL components only unmodified, in its own container and addressed only over the network. Check the
   license before every new dependency; checks and exceptions are recorded in the license log
   [`morfira-apps/docs/LICENSES.md`](./morfira-apps/docs/LICENSES.md).

## Workflow

1. Open an issue (bug or request) — for larger changes, please do so before implementing.
2. Branch from `master`, small, coherent commits.
3. Update the docs in the same PR (README, `docs/`, help files under `morfira-apps/docs/help/`).
4. PR against `master`; CI must be green.

## Security

Please **do not** report security vulnerabilities as a public issue — see [`SECURITY.md`](./SECURITY.md).
