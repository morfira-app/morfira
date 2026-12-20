[English](README.md) · **Deutsch**

# Morfira — Validierungs-Harness

Eval-getriebene Validierung der Plattform an echten Use-Cases. Jeder Lauf erzeugt einen
transparenten MD-Report; bestandene Fälle werden zu Regressionstests.

## Struktur

```
validation/
├── usecases/            # Golden-Cases T1–T11: Spezifikation + maschinell prüfbare Akzeptanzkriterien (YAML)
├── t<N>/build-via-api.mjs  # je Use-Case: baut die App über Plattform-Primitive (K1-Basis)
├── playwright/specs/    # K1-Kanal (Browser): t<N>-k1-use.spec.ts nutzt die App + prüft die AC
├── k2/build-via-agent.mjs  # K2-Kanal: NL→App-Builder-Agent baut die App
├── k3/t<N>-end-to-end-ki.mjs  # K3-Kanal: KI baut UND bedient (end-to-end agentisch)
├── diagnose/            # Diagnose-Kanal: absichtlich defekte Apps — findet der Assistent Ursache+Fundstelle, ohne zu mutieren? (Spike V1)
├── sprach-rundgang/     # Sprach-Abnahme: Browser in einer Sprache besucht die Hauptbereiche und zählt Zeilen der anderen Sprache (`--lang en|de`)
├── lib/collection-table.mjs  # Tabelle einer Collection für Prüfabfragen (dasselbe in playwright/helpers.ts)
├── lib/collection-schema.mjs # Collection samt Feldern anlegen, bevor ein Bau-Skript hineinschreibt
├── lib/webhook-token.mjs   # frischen Webhook-Token einer KI-gebauten Aktion holen (nur der Hash liegt in der DB)
├── artifacts/           # Lauf-Evidenz (Screenshots/Video/Trace) — gitignored, regenerierbar
└── reports/             # MD-Report je Lauf + rollendes DASHBOARD.md + ZWISCHENFAZIT.md
```

Die Builder-Agent-Tools (`add_element`/`create_action`/`create_workflow`), die diese Validierung in
Morfira erzeugt hat, sind in ADR 0016 dokumentiert.

## Daten prüfen: Collections sind Tabellen

Seit App-Schemata Phase 3 (Apps ADR 0211) ist jede Collection eine eigene Tabelle
`<db_schema>.<collection>` — `app.application_record` gibt es nicht mehr (eine Version lang als
`application_record_alt`). Prüfabfragen nehmen deshalb `collectionTable(db, appId, 'collection')`
(`lib/collection-table.mjs`, in den Specs aus `playwright/helpers.ts`) statt einen Schema-Namen fest zu
schreiben: Der Name hängt am Kürzel und weicht bei einer Kollision auf `_2` aus. Felder sind Spalten
(`status::text` statt `data->>'status'`), „neuester Datensatz" heißt `ORDER BY _erstellt DESC,
record_key DESC` (eine Spalte `id` gibt es nicht).

**Eine Collection entsteht nur ausdrücklich** (O1): Jedes Bau-Skript (`t2`–`t11`, `k2`) legt seine
Collections direkt nach der App an — `defineCollection(APPS, auth, appId, name, fields)` aus
`lib/collection-schema.mjs` — und zwar mit **allen** Feldern, die später irgendwer schreibt (Formular,
`upsert_record`, Webhook): Ein Feld, das das Schema nicht kennt, scheitert mit `unknown field`. Bei
`k2` steht die Collection bereit, bevor der Agent die Seiten baut — gemessen wird sein Seitenbau.

**Webhook-Tokens liegen nur als Hash vor** (Apps ADR 0179): Prüfungen, die eine KI-gebaute
Webhook-Aktion aufrufen (`golden-set/run.mjs`, `k3/t5-end-to-end-ki.mjs`), holen sich mit
`webhookTokenOf(APPS, auth, db, appId)` einen frisch erzeugten Token, statt ihn aus der Tabelle zu
lesen.

## Voraussetzung

Die Suite läuft: `docker compose -f ../docker-compose.morfira.yml --env-file ../.env up -d`
(Morfira :8081, Morfira Core :8091, DB-Container `morfira-db`).
Gegen eine andere Instanz (z. B. eine Wegwerf-Kopie aus der Sicherung) zeigen `APPS_URL` und
`DB_CONTAINER` (Vorgabe `morfira-db`) — die Bau-Skripte und `golden-set/run.mjs` lesen beide.

Die Skripte melden sich über den Dev-Login an. Der hat kein festes Passwort mehr
(ADR 0163): vor dem Lauf
`export DEV_LOGIN_PASSWORD=…` setzen, den Wert aus `APPS_DEV_LOGIN_PASSWORD` der `.env`. Die
Playwright-Specs nehmen alternativ `E2E_PASS`.

## Einen Lauf ausführen (K1)

```bash
cd playwright
npm ci && npx playwright install chromium        # einmalig (npm ci nutzt die getrackte Lockfile)
npx playwright test                              # nur die voraussetzungsfreien Specs (CI-Umfang)
PW_ALL=1 npx playwright test                     # ALLE Specs — braucht die vorgebauten T-Apps
```

DB-Akzeptanzchecks laufen gegen den DB-Container, z. B.:
`docker exec morfira-db psql -U morfira -d morfira -tAc "SELECT slug FROM app.application;"`

### Welche Specs laufen wo (Stand 2026-08-03)

Der CI-Lauf (`validation.yml`) fährt **nur das Bündel** hoch — er baut **keine** T-Apps. Specs mit
festem App-Slug in Route oder DB-Assertion können dort also nicht grün werden und sind in
`playwright.config.ts` als `NEEDS_PREBUILT_APP` ausgeklammert (dort steht die Begründung je Spec).
Lokal holt `PW_ALL=1` sie zurück, nachdem die Apps über `t<N>/build-via-api.mjs` gebaut wurden.

Das ist eine **Abbau-Liste**: Sobald die Build-Vorstufe im Workflow verdrahtet ist, entfällt sie.

> **Warnung aus der Historie:** Die Harness lief von ihrer Entstehung (2026-06-21) bis 2026-08-03
> **überhaupt nicht** in der CI — `playwright/package-lock.json` war ignoriert, `npm ci` brach ab,
> und `continue-on-error` verschluckte es. Drei Wochenläufe standen grün, ohne dass eine Spec lief.
> Deshalb blockt der Schritt jetzt. Wer `continue-on-error` wieder einführt, nimmt genau das zurück.

## Kanäle (Stand 2026-06-21: T1–T11 alle grün)

- **K1** Browser-Bau + Browser-Nutzung — `t<N>/build-via-api.mjs` (Bau) + `playwright/specs/t<N>-k1-use.spec.ts` (Nutzung).
- **K2** KI-Bau (NL→App-Agent) + Browser-Nutzung.
- **K3** KI-Bau + KI-Nutzung (End-to-End agentisch) — `k3/t<N>-end-to-end-ki.mjs`.

K2/K3 brauchen eine LLM-Anbindung am `apps-backend` (`APPS_AI_BASE_URL`/`APPS_AI_API_KEY`/`AI_MODEL` in `../.env`).
