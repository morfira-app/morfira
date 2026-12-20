[English](README.md) · **Deutsch**

# Bundle: `core-console`

Reproduzierbare Definition der **Core-Verwaltung** (Bestandteil `core-verwaltung`, früher „Core
Console“) — die Neuimplementierung der Core-Verwaltung als Apps-App.
Seit ADR 0452 wohnt sie nicht mehr in der App-Leiste,
sondern in der Verwaltung, Ebene Instanz, Abschnitt „KI & Wissen“: Jede Seite ist ein Reiter eines
von sieben Einträgen (`BESTANDTEIL_EINTRAEGE` in `@morfira/zod-schemas`), nur für Instanz-Admins.
**Zeilen-Aktionen auf die eigene Seite sind reine Parameter-Adressen** (`?edit_id=…`, ADR 0132) — eine
feste Adresse `/core-console/<seite>` sprang über die Weiterleitung und verlor den Reiter; Wächter
`core-console-bundle.test.ts`.
Dieses Verzeichnis ist die **Quelle der Wahrheit** für die App; die DB-Instanz entsteht
daraus beim Start des Backends (ADR 0451), nicht umgekehrt.

## Dateien

- `core-console.json` — kanonisches `appBundleSchema`-Bündel (sortierte Schlüssel,
  2-Space, erzeugt über `exportApp` / `GET /api/admin/apps/:id/export`). Wächst pro Phase.
- `SPIKES.md` — Ergebnisse der Phase-0-Verifikationen (V1–V4).
- `FRICTION-LOG.md` — Dogfooding-Protokoll: jede manuelle Nacharbeit als klassifiziertes
  Item (element-/hilfe-/tool-/prompt-luecke) → speist Plattform-Verbesserungen.
- `menue-struktur.mjs` — Titel (Namen nach E6) und Reihenfolge aller 32 Seiten, Reihenfolge aus
  `BESTANDTEIL_EINTRAEGE` (vorher `pnpm build`); Gruppen und Klappmodus entfernt es, seit es kein
  App-Menü der Console mehr gibt (ADR 0452). Die Prüfsumme des Abgleichs ist kanonisch, also von der
  Schlüssel-Reihenfolge unberührt.

## Auslieferung: mit der Version (ADR 0451)

Es gibt keinen Import von Hand mehr. Die Datei reist im Abbild des Apps-Backends
(`/app/bundles/core-console/core-console.json`), und das Backend gleicht sie bei jedem Start ab
(`services/werk-abgleich.ts`): fehlt die App, legt es sie an; weicht die Datei vom zuletzt
angewandten Stand ab (Prüfsumme), hebt es sie — mit Sicherungs-Fassung davor, und ohne Rollen,
Rechte, Variablenwerte, Geheimnisse oder persönliche Layouts zu nehmen. Dabei schreibt es den
Core-Host auf `CORE_INTERNAL_URL` um und setzt `CORE_ADMIN_KEY`/`CORE_API_KEY` aus der Umgebung als
App-Geheimnisse. Ob es gelang, sagt der Betriebs-Check.

**Eine Änderung an dieser Datei erreicht jede Instanz mit dem nächsten Upgrade.** Was hier steht,
ist also eine Auslieferung — eine inhaltliche Änderung braucht dieselbe Sorgfalt wie Code.
Ein roher `curl`-Import auf `/api/admin/apps/import` legt nur eine Kopie als App des Kunden an,
nie den Bestandteil.

## Betriebs-Voraussetzungen

- **Core-Backend erreichbar** unter der Basis-URL der HTTP-Connectoren `core-admin` und
  `core-gateway` (Dev: `http://localhost:8000`, Bundle: `http://core-backend:8000`).
- **SSRF-Freigabe je Connector, nicht global:** Core liegt im privaten Netz, das der
  `assertPublicHttpUrl`-Guard per Default sperrt. Freigegeben wird der Host über
  `config.allowPrivateHosts` **am Connector** (F2/ADR 0039) — das Bündel bringt es mit. Der globale
  `HTTP_STEP_ALLOW_PRIVATE` wird **nicht** gebraucht: Seit PR #288 läuft jeder der 90
  Schreib-Schritte über einen Connector, keiner trägt mehr eine feste Adresse (Wächter:
  `core-console-bundle.test.ts`).
- **Secrets `CORE_ADMIN_KEY` und `CORE_API_KEY`** (db-Provider, vom Abgleich gesetzt); die Connectoren
  referenzieren sie als `${secret:db:…}` im `X-Admin-Key`- bzw. `Authorization`-Header. Zwei
  Connectoren, weil Cores `_bootstrap_provider` den Admin-Schlüssel zuerst prüft — die Seite
  „Anbindung" fragt aber nach den Rechten des API-Schlüssels.

## Regenerieren nach Änderungen in der DB-Instanz

Der Ist-Stand der laufenden App zurück ins Repo — der **Formwechsel** Instanz → Bündel:

```bash
node build-konsolidiert.mjs <export.json> <ziel.json>
```

Er schreibt den internen Host wieder auf `http://localhost:8000` und die Connector-Kennungen auf
Namen zurück; roh exportiert trüge das Bündel die Kennungen **dieser** Instanz. Ein Rundlauf ist
textgleich, solange die Schlüssel nicht neu sortiert werden.
