<!-- translated from README.de.md, sha256:b86a0520343d -->
**English** · [Deutsch](README.de.md)

# Morfira

**Morfira is a platform on which a business builds its own software (apps, workflows, reports and AI assistants)
without programming and on its own hardware.** Intended for small and medium-sized businesses and for the people who
look after them.

> **Preview.** This state is meant for trying out and further development, not for unattended operation. There is
> no update guarantee, and some features are unfinished; see [Known limitations](#known-limitations-of-this-preview).
> Please do not put in any data that has no second copy. Morfira is provided free of charge and without
> warranty; see [License](#license). Morfira is the free project of a private individual: nothing is sold, no
> software, no service, no support.

Morfira consists of two parts that run as one bundle:

- **Morfira (Apps)**: the no-code builder: pages, tables, forms, workflows, reports, roles and permissions.
- **Morfira Core**: the AI platform behind it: models (local or from the cloud), knowledge base, agents,
  approvals. Apps talks to Core through an OpenAI-compatible interface.

How the parts work together: [`docs/ARCHITEKTUR.md`](./docs/ARCHITEKTUR.md).

![Start page of the “Architecture firm” template: KPIs for defects, invoices, deadlines and budgets, with the project list below](./docs/bilder/app-wochenstart.png)

<p align="center"><em>An app from the “Architecture firm” template, as it looks right after creation with sample data.</em></p>

| Templates as a starting point | Building pages without code |
|---|---|
| ![Template gallery with a sketch, building blocks, tables and sample data on each card](./docs/bilder/vorlagen-galerie.png) | ![Page editor with page list, grid and building block picker](./docs/bilder/seiten-editor.png) |

## Try it in 15 minutes

**Prerequisites**

- Linux with Bash ≥ 4 and the usual GNU tools (the scripts do not run on macOS; on Windows use WSL2)
- Docker with Compose ≥ 2.24
- `git`, `openssl`, `curl`, `python3`
- At least 4 processor cores and 8 GB of RAM; with that, the first build takes about 6 minutes
- Internet access during the build and about 20 GB of free space for images and intermediate states, specifically
  where Docker keeps its data (usually `/`, check with `df -h /`). The Ubuntu Server installer often sets up `/` on
  only half of the disk; `sudo lvextend -r -l +100%FREE /dev/ubuntu-vg/ubuntu-lv` adds the rest
- The repository as a **clone**, not as a ZIP; otherwise it cannot be updated later

**Start**

```bash
git clone https://github.com/morfira-app/morfira.git
cd morfira
./scripts/bootstrap.sh                                    # creates the .env with random keys
docker compose -f docker-compose.morfira.yml up -d --build
./scripts/core-einrichten.sh                              # connects Apps to Core
```

`bootstrap.sh` takes the language of the instance from the locale of your shell (`de_…` → German, otherwise
English); to choose it, run `MORFIRA_LANG=en ./scripts/bootstrap.sh` or `MORFIRA_LANG=de …`.

The first build takes a few minutes. After that:

| What | Address | Login |
|---|---|---|
| **Morfira** | http://localhost:8081 | User `admin`, password from the `.env` (`APPS_DEV_LOGIN_PASSWORD`) |
| **Morfira Core** | http://localhost:8091/core/ | with `CORE_ADMIN_KEY` from the `.env` |

This quick start runs in **development mode**: one shared login, reachable only from this machine
(127.0.0.1). For more than one machine, see [Operations](#operations).

**First steps**

- Take over an app from a **template**, or create a new app and build its pages in the editor.
- **Without an AI model** the whole builder works: pages, tables, forms, workflows, reports, permissions.
- **With an AI model**, the assistant, Knowledge, agents and AI steps in workflows are added. You enter a model in
  Administration (instance level, section **AI & knowledge**). To connect a local model (Ollama, vLLM …):
  [`docs/LOKALES-MODELL.md`](./docs/LOKALES-MODELL.md).

Stop: `docker compose -f docker-compose.morfira.yml down` (with all data: `… down -v`).

## Known limitations of this preview

The following points are known and deliberately still open.

**Building (editor and elements)**

- **Some settings are still technical text fields (JSON)** instead of forms: in the page editor four nested or
  free fields (metrics of a tile group, predefined sheets of the spreadsheet, default value of the JSON field,
  query model), in the screens for actions, workflows and connectors around 25 fields (for example the headers of
  an HTTP request or the cases of a branch). The other fields of the page editor have a form with the way out
  “Edit as JSON”; invalid JSON is reported at the field there.

**Operations**

- **Ready-made, signed images exist only for released versions and only for x86-64.** A development state and
  other processors (e.g. ARM) keep building the software on your own machine; that takes time, internet and space.
  Besides Morfira, the images contain unchanged packages of their Linux distribution (sources and licenses:
  [`THIRD-PARTY-SOURCES.md`](./THIRD-PARTY-SOURCES.md)). They are built once for the release and not rebuilt
  afterwards: security fixes of the distribution arrive only with the next version. Only the latest is supported.
- **A workflow that was running at restart is aborted** and not repeated on its own; steps before the abort may have
  taken effect. It is listed with the reason in the run overview.

**Users, permissions and session**

- Permissions exist **per app, page and element** and **per row** through a rule on the data model (each person
  sees only their rows; the database enforces it). **Not per field.** Visitors of a public app see a table with a
  row rule empty.
- The **disclosure about a person** (Administration › Settings) names places across all apps, not contents, and
  rests on a text search: other spellings, references to a person record and earlier values in history, recycle bin
  and archive are not found; notes and agents in the Core are not included.
- The login is stored **in the browser's memory** (not in a cookie) and is valid for at most 24 hours. After
  60 minutes of inactivity you are signed out (adjustable); the inactivity is measured by the browser, not the server.
- A **second factor** (code from an authenticator app) can be set up for local accounts, but it is voluntary: it
  cannot be enforced, and there are no recovery codes — an administrator resets a lost phone. With OIDC and LDAP the
  second factor lies with the sign-in service.
- More security limits: [`SECURITY.md`](./SECURITY.md#known-limits-of-this-preview).

**AI and agents**

- **AI answers can be wrong.** The chat interfaces say so in a fixed notice. What an assistant or an external agent
  writes into a record carries the label “AI” in table and history until a human edits the record; emails an AI had
  a hand in get a note (can be switched off). A note into which text from the writing aid or from an AI proposal
  was taken over permanently carries “with AI help”. **Not marked** are: values an AI step writes inside an action
  or workflow (they count as written by whoever triggered it), individual field values, and text someone pastes in
  from another program.
- **Out of the box, the assistant of a new app asks before every action.** You can switch this off in the settings
  of the app; it then carries out simple actions immediately, and only deleting and actions with an external effect
  require a confirmation. Apps created before this default keep their setting. It is
  available to everyone with an editor role as soon as a page of the app offers actions. Its data changes can be
  rolled back per run. The same applies to the admins' build assistant and to external agents with the right to
  trigger actions.
- **Workflows write without approval** unless their author puts an approval step in front; the editor points this
  out only before steps with an external effect. The data changes of a run can be rolled back in the Administration
  (Operations › Runs) — but not what the run did externally (email, call to an interface).
- **Evidence in Core is time-limited:** agent runs, tool calls and decided approvals are deleted after 90 days.
  Who decided an approval is kept permanently in Morfira's audit log — without the content of the action, and not
  for approvals that expired. The periods can be changed in the Core settings (`approval_retention_days`,
  `agent_run_retention_days`, `log_retention_days`).
- **Costs:** the instance's daily limit (10 million tokens out of the box, blocks when reached) counts tokens, not
  amounts. You set a limit in money in the Administration under Operations › AI usage.
- Approvals and their limits: [`SECURITY.md`](./SECURITY.md#what-morfira-secures-and-how-far).

**Language and accessibility**

- **German and English.** The interface, messages, element settings, help, templates, this documentation, the
  installer and the operating scripts are available in both languages; each person chooses their language, the
  instance sets the default (`install.sh --lang de|en`). Dictation and reading aloud follow the person's language
  (one voice each for German and English).
- **Accessibility has only been tested automatically.** A rule set in the source code ensures that no new
  findings are added (171 existing ones are recorded and still open), and an automatic check covers sign-in,
  confirmation dialog, form, table and the navigation entry. **Not tested** are: use with a screen reader, full
  keyboard operation, the contrast of the finished interface, zoom, and apps you build yourself.

## What goes out

Complete for the bundle as shipped. Two guards cover the addresses hard-coded in the source
(`morfira-apps/apps/backend/src/__tests__/aussenaufrufe-ab-werk.test.ts`,
`morfira-core/backend/tests/test_aussenaufrufe_ab_werk.py`); if one is added, it belongs here.

**In normal operation, without anyone setting anything up:**

- **Update check**: Apps and Core query `UPDATE_FEED_URL` (default: the GitHub releases of this repository)
  for the operations overview and the operations check, at most every five minutes while Administration is open.
  Only the request itself is transmitted, no data from the instance. **To turn it off:** `UPDATE_FEED_URL=off` in
  the `.env`; then nobody is queried, and the overview says “turned off”.

**Only when set up or used:**

- **Cloud language models**: only through an AI connection that an admin creates (OpenAI, Anthropic,
  OpenRouter …). Connections are classified as local or external.
- **Text recognition in languages other than German and English**: tesseract.js loads their language data from the
  CDN (jsdelivr) on first use. German and English are included; use `TESSERACT_LANG_PATH` for your own location.
- **Add-on services load their model from Hugging Face on first start:** the embedding service
  (`docker-compose.morfira.embedder.yml`, default `intfloat/multilingual-e5-small`, 471 MB) and transcription
  (`docker-compose.morfira.diktat.yml`, default `Systran/faster-whisper-small`, 464 MB, plus the two read-aloud
  voices, German and English, 127 MB together; afterwards offline via `HF_HUB_OFFLINE`).
- **What an app contacts itself**: HTTP connectors, data sources, email mailboxes, web push, webhooks: only the
  addresses an admin enters.

**When building from source** (`docker compose … up --build`, `scripts/install.sh`, `scripts/upgrade.sh`):
base images (Docker Hub, ghcr.io), packages (npm, PyPI) and, for the e-invoice validation service, the KoSIT files
from GitHub.

With a local model, the **payload data** does not leave the house. Cloud models can be chosen per use case:
[`docs/ABGESTUFTE-SOUVERAENITAET.md`](./docs/ABGESTUFTE-SOUVERAENITAET.md).

## Operations

> The production path works, but is **not yet meant for businesses without support** (see
> Limitations).

**Installation for operation** with local accounts (without an external login service):

```bash
./scripts/install.sh --lang en                         # asks for address, login method (default: konten), model,
                                                       # daily limit and embedding; builds and starts
./scripts/konto-anlegen.sh <login> --admin --superadmin  # the first account, password is asked for with hidden input
```

The whole way in one go — installing, the first day, backing up, updating, faults — is in the
[**operations manual**](./docs/BETRIEBSHANDBUCH.md).

`install.sh` uses the production overlay (`docker-compose.morfira.prod.yml`): real login, hard
startup guards, dev login blocked. It reports “completed” only when all services are healthy. OIDC and LDAP also
work as login methods (`APPS_AUTH_PROVIDER`).

**Language and region:** `--lang de|en` sets the language of the instance: the default for everyone who has not
chosen their own, and the language of the operations scripts. Without it, the locale of your shell decides
(`de_…` → German, otherwise English). `--region XX` sets the country for dates, numbers and amounts (e.g. `AT`,
`US`); without it, `install.sh` takes the country from the locale. Both end up in the `.env`
(`MORFIRA_DEFAULT_LOCALE`, `MORFIRA_REGION`) and can be changed there later:
[`docs/BACKUP-UPGRADE.md`](./docs/BACKUP-UPGRADE.md#language-and-region-of-the-instance).

- **HTTPS:** `./scripts/enable-tls.sh` switches a running instance to TLS (Caddy in front; domain ⇒ Let's
  Encrypt, IP or internal name ⇒ own CA): [`docs/HTTPS.md`](./docs/HTTPS.md).
- **Backup, restore, update:** `scripts/backup.sh`, `scripts/restore.sh`, `scripts/upgrade.sh`
  (with automatic rollback if the new services do not become healthy):
  [`docs/BACKUP-UPGRADE.md`](./docs/BACKUP-UPGRADE.md). Key rotation:
  [`docs/SECRETS-ROTATION.md`](./docs/SECRETS-ROTATION.md).
- **Own embedding for the knowledge base:** `./scripts/enable-embedder.sh`; without it, the test embedder only
  counts letters. Model choice: [`docs/LOKALES-MODELL.md`](./docs/LOKALES-MODELL.md).
- **Email with Microsoft 365** (OAuth2 for IMAP and SMTP): [`docs/MAIL-OAUTH2-M365.md`](./docs/MAIL-OAUTH2-M365.md).
- **REST APIs with a connected account and from templates** (Jira Cloud, Microsoft Graph; untested against the
  services): [`docs/CONNECTOR-OAUTH2-KONTO.md`](./docs/CONNECTOR-OAUTH2-KONTO.md),
  [`docs/CONNECTOR-VORLAGEN.md`](./docs/CONNECTOR-VORLAGEN.md).

**Configuration:** All values are in the `.env` (template: [`.env.morfira.example`](./.env.morfira.example)).
Important: `APPS_HTTP_PORT`/`CORE_HTTP_PORT` (default 8081/8091), `APPS_HTTP_BIND`/`CORE_HTTP_BIND` (without the
production overlay `127.0.0.1`), `APPS_AI_BACKEND_MODEL` (fallback model as long as no default model is set),
`UPDATE_FEED_URL`. The database is reachable only in the bundle's internal network.

## Getting involved

- **Contributing:** [`CONTRIBUTING.md`](./CONTRIBUTING.md): development environment, gates, rules and how
  contributions are accepted.
- **Security vulnerabilities:** please report them confidentially: [`SECURITY.md`](./SECURITY.md).
- **Code of conduct:** [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
- Some technical identifiers (export format, database functions, variables) carry an older name for compatibility
  reasons.
- **“ADR 0311”, “Core ADR-018” and similar references** in comments and documents are identifiers of internal
  decision notes. These notes are not published; the identifier only helps to find related places in the source
  code. What a rule requires is stated at the place itself or in
  [`docs/ARCHITEKTUR.md`](./docs/ARCHITEKTUR.md).
- **“Spike V3”, “E8”, “B6”, “F2” and similar labels** come from the same internal planning: spikes are
  measurements or trials before a decision, the letter labels number decisions, findings and gaps. Like the ADR
  numbers they are only identifiers; what was measured or decided is stated at the place itself.

## License

Apache License 2.0: [`LICENSE`](./LICENSE), [`NOTICE`](./NOTICE). Licenses of the dependencies:
[`morfira-apps/docs/LICENSES.md`](./morfira-apps/docs/LICENSES.md).

**Warranty and liability.** Morfira is provided free of charge, as is. The Apache License excludes warranty
(section 7) and liability (section 8) to the extent permitted by law; liability that the law makes mandatory, for
example for intent and gross negligence, remains unaffected. The English license text in [`LICENSE`](./LICENSE)
governs; this paragraph only summarizes it. What is known to be unfinished in this preview is listed under
[Known limitations](#known-limitations-of-this-preview) and in
[`SECURITY.md`](./SECURITY.md#known-limits-of-this-preview).

### Name and trademark

“Morfira” is a trademark application filed with the German Patent and Trade Mark Office. The Apache License allows
you to use, modify and distribute the code. It does not grant rights to the name “Morfira” (section 6 of the License).
The logo is not under the Apache License at all; its terms are in [`NOTICE`](./NOTICE). Modified versions must not
be distributed under the name “Morfira” or a name that can be confused with it; unmodified versions may carry it.
Mentioning the name descriptively, for example “based on Morfira” or “for Morfira”, is expressly fine.

### Support the project

If you would like to support the project, you can give something via [Ko-fi](https://ko-fi.com/morfira). It is
voluntary and without anything in return: software, updates and security fixes are the same for everyone and
arrive at the same time, and support brings no priority for questions or requests. It is not a tax-deductible
donation; no donation receipt is issued.

### Legal notice

Legal notice / Impressum: <https://morfira.de/impressum.html>
