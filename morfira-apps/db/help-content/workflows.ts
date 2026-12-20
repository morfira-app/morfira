import { connectorCallSpec } from './connector-call.js';
import type { HelpSpec } from './render.js';
import { STEP_COMMON_NOTE } from './render.js';
import {
  E_INVOICE_CONSTRAINTS,
  E_INVOICE_READ_CONSTRAINTS,
  E_INVOICE_READ_DETAILS,
  E_INVOICE_READ_OVERVIEW,
  E_INVOICE_READ_RELATED,
  E_INVOICE_READ_SUMMARY,
  eInvoiceReadExamples,
  eInvoiceReadParams,
  E_INVOICE_DETAILS,
  E_INVOICE_OVERVIEW,
  E_INVOICE_RELATED,
  E_INVOICE_SUMMARY,
  eInvoiceExamples,
  eInvoiceParams,
} from './e-invoice.js';

/**
 * Help content for the workflow steps (workflow engine, phase 11). Parameters from the Zod schemas
 * in packages/zod-schemas/src/workflow.ts. Unlike action steps, workflow steps do NOT run in
 * a shared transaction — every cross-app step brings its own and addresses the
 * target app via `targetAppId`. Results land under `${vars.resultKey}`.
 */
const note =
  STEP_COMMON_NOTE +
  ' Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie.';

export const WORKFLOW_STEP_SPECS: Record<string, HelpSpec> = {
  invoke_action: {
    label: 'Aktion ausführen',
    summary:
      'Führt eine Aktion einer (Ziel-)App aus; deren Ergebnis-Vars optional unter `${vars.resultKey}`.',
    overview:
      'Die Brücke vom Workflow zur Action-Engine. `targetAppId` + `actionId` benennen die auszuführende Aktion (cross-app möglich). Die Aktion läuft in ihrer eigenen Transaktion.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App, deren Aktion ausgeführt wird.',
      },
      { key: 'actionId', type: 'number', required: true, default: '', desc: 'ID der Aktion.' },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Ergebnis-Vars der Aktion hier ablegen.',
      },
    ],
    examples: [
      {
        title: 'Rechnung erstellen',
        body: '```json\n{ "type": "invoke_action", "targetAppId": 3, "actionId": 12, "resultKey": "rechnung" }\n```',
      },
    ],
    related: [
      'invoke_workflow – anderen Workflow starten',
      'for_each – pro Zeile',
      'parallel – mehrere parallel',
    ],
  },

  invoke_workflow: {
    label: 'Workflow ausführen',
    summary: 'Startet einen anderen Workflow und wartet auf dessen Abschluss.',
    overview:
      'Komposition über Workflows hinweg. Dessen Ergebnis-Vars landen optional unter `resultKey`. Ein Zyklus-Schutz bricht Selbst-/Ring-Aufrufe ab.',
    paramsNote: note,
    params: [
      {
        key: 'workflowId',
        type: 'number',
        required: true,
        default: '',
        desc: 'ID des zu startenden Workflows.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Ergebnis-Vars hier ablegen.',
      },
    ],
    examples: [
      {
        title: 'Teil-Workflow',
        body: '```json\n{ "type": "invoke_workflow", "workflowId": 5, "resultKey": "teil" }\n```',
      },
    ],
    related: ['invoke_action – einzelne Aktion'],
  },

  condition: {
    label: 'Bedingung',
    summary: 'Vergleicht zwei token-aufgelöste Werte und verzweigt über true/false.',
    overview:
      'Wie die Action-`condition`: `left`/`right` werden mit `operator` verglichen; ohne true/false-Kante bestimmt `onFalse` (`stop`/`continue`) das Verhalten.',
    paramsNote: note,
    params: [
      {
        key: 'left',
        type: 'string',
        required: true,
        default: '',
        desc: 'Linker Wert (token-aufgelöst).',
      },
      {
        key: 'operator',
        type: 'Auswahl',
        required: true,
        default: '',
        desc: '`==` `!=` `>` `<` `>=` `<=` `empty` `not_empty`.',
      },
      { key: 'right', type: 'string', required: false, default: '', desc: 'Rechter Wert.' },
      {
        key: 'onFalse',
        type: 'Auswahl',
        required: false,
        default: 'stop',
        desc: '`stop` · `continue`.',
      },
    ],
    examples: [
      {
        title: 'Schwelle prüfen',
        body: '```json\n{ "type": "condition", "left": "${vars.summe}", "operator": ">=", "right": "1000" }\n```',
      },
    ],
    related: ['switch – mehrfach', 'ai_condition – KI entscheidet'],
  },

  switch: {
    label: 'Verzweigung (switch)',
    summary: 'Mehrfache Verzweigung anhand eines token-aufgelösten Werts (N benannte Ausgänge).',
    overview:
      'Verzweigt anhand `field`; jeder `case` (`{ value, handle }`) ist eine Ausgangskante, sonst `defaultHandle`.',
    paramsNote: note,
    params: [
      {
        key: 'field',
        type: 'string',
        required: true,
        default: '',
        desc: 'Zu prüfender Wert (token-aufgelöst).',
      },
      {
        key: 'cases',
        type: 'Liste',
        required: true,
        default: '',
        desc: 'Fälle `{ value, handle }` (mind. 1).',
      },
      {
        key: 'defaultHandle',
        type: 'string',
        required: false,
        default: 'default',
        desc: 'Ausgang ohne Treffer.',
      },
    ],
    examples: [
      {
        title: 'Nach Priorität',
        body: '```json\n{ "type": "switch", "field": "${vars.prio}", "cases": [ { "value": "hoch", "handle": "a" } ] }\n```',
      },
    ],
    related: ['condition – Ja/Nein'],
  },

  set_variable: {
    label: 'Variable setzen',
    summary:
      'Setzt eine Lauf-Variable `${vars.key}` — aus einem token-aufgelösten Text oder, mit einem einzelnen Platzhalter, aus einem ganzen Datensatz oder einer Liste.',
    overview: 'Legt Zwischenwerte ab, die folgende Schritte über `${vars.key}` nutzen.',
    paramsNote: note,
    params: [
      { key: 'key', type: 'string', required: true, default: '', desc: 'Variablenname.' },
      {
        key: 'value',
        type: 'string',
        required: true,
        default: '',
        desc: 'Wert (token-aufgelöst). Steht hier nur ein Platzhalter für einen Datensatz oder eine Liste, wird er als Ganzes übernommen — nicht als Text.',
      },
    ],
    examples: [
      {
        title: 'Marker setzen',
        body: '```json\n{ "type": "set_variable", "key": "stufe", "value": "geprüft" }\n```',
      },
      {
        title: 'Liste weiterreichen',
        body: '```json\n{ "type": "set_variable", "key": "zeilen", "value": "${vars.antwort.body.items}" }\n```\n\nDie Liste liegt danach unter `${vars.zeilen}` — zum Beispiel als Quelle einer Schleife. Zusammen mit anderem Text (`"Treffer: ${vars.antwort.body.items}"`) bleibt der Wert Text.',
      },
    ],
    related: ['transform – Zeilen umformen'],
  },

  delay: {
    label: 'Warten',
    summary: 'Pausiert den Lauf für eine Anzahl Millisekunden (bis 300 s).',
    overview: 'Wartet abbrechbar. Maximal 300.000 ms (5 Minuten) — länger als der Action-`delay`.',
    paramsNote: note,
    params: [
      {
        key: 'ms',
        type: 'number',
        required: true,
        default: '',
        desc: 'Wartezeit in ms (0–300000).',
      },
    ],
    examples: [{ title: '30 s warten', body: '```json\n{ "type": "delay", "ms": 30000 }\n```' }],
    related: ['approval – auf Menschen warten'],
  },

  approval: {
    label: 'Genehmigung',
    summary: 'Pausiert den Lauf für eine menschliche Entscheidung; verzweigt approved/rejected.',
    overview:
      'Hält den Workflow an, bis ein Berechtigter zustimmt oder ablehnt (Freigabe-Inbox-Element). Mit `assignTo` wird die Zuständigkeit (User/Gruppe) eingeschränkt. Der Resume folgt der Kante approved bzw. rejected.',
    paramsNote: note,
    params: [
      {
        key: 'message',
        type: 'string',
        required: false,
        default: '',
        desc: 'Hinweistext für den Entscheider.',
      },
      {
        key: 'assignTo',
        type: 'Objekt',
        required: false,
        default: '',
        desc: '`{ kind: "user"|"group", value }` — Zuständigkeit. Eine Gruppe trifft auch die gleichnamige Fachrolle der App; die Zugewiesenen bekommen eine Benachrichtigung.',
      },
      {
        key: 'pageSlug',
        type: 'string',
        required: false,
        default: '',
        desc: 'Seite der App, auf der die Aufgabe bearbeitet wird — „Meine Aufgaben“, Benachrichtigung und Status-Matrix springen mit `?runId=` dorthin.',
      },
      {
        key: 'requireComment',
        type: 'string',
        required: false,
        default: 'never',
        desc: '`never` · `reject` (Pflicht beim Ablehnen/Zurückgeben) · `always` — vom Server erzwungen.',
      },
      {
        key: 'commentKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable, in die die Begründung geschrieben wird (sonst steht sie nur im Protokoll).',
      },
      {
        key: 'dueHours',
        type: 'Zahl',
        required: false,
        default: '',
        desc: 'Frist in Stunden. Danach folgt der Lauf der Kante `overdue` (Eskalation); ohne sie werden die Zuständigen einmal erinnert.',
      },
      {
        key: 'notStarter',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Vier-Augen-Regel: Wer den Lauf gestartet hat, entscheidet hier nicht — auch kein Admin.',
      },
    ],
    examples: [
      {
        title: 'Freigabe ab 1000 €',
        body: '```json\n{ "type": "approval", "message": "Bitte Rechnung freigeben", "assignTo": { "kind": "group", "value": "buchhaltung" } }\n```',
      },
    ],
    tips: [
      'Im Frontend zeigt das `approval-inbox`-Element offene Genehmigungen an — mit `assignTo` nur den Zugewiesenen.',
      'Eine Freigabe trägt keine Daten: Wer beim Entscheiden etwas erfassen soll, bekommt einen `user_interaction`-Schritt.',
    ],
    related: ['user_interaction – Daten erfassen', 'condition – automatisch entscheiden'],
  },

  user_interaction: {
    label: 'User-Interaktion',
    summary:
      'Pausiert für eine echte Daten-Interaktion: editierbares Grid, dann freigeben/ablehnen.',
    overview:
      'Über `approval` hinaus: die Zeilen aus `${vars.inputKey}` werden auf einer Standard-Seite editierbar dargestellt. Der zugewiesene Nutzer ändert Zellen, fügt Zeilen hinzu/löscht sie, befüllt Zusatzspalten, speichert zwischen und gibt schließlich frei (released) oder lehnt ab (rejected). Das Ergebnis landet in `${vars.outputKey}`.',
    paramsNote: note,
    params: [
      { key: 'message', type: 'string', required: false, default: '', desc: 'Hinweistext.' },
      {
        key: 'assignTo',
        type: 'Objekt',
        required: false,
        default: '',
        desc: '`{ kind, value }` — Zuständigkeit.',
      },
      {
        key: 'inputKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable mit den editierbaren Zeilen.',
      },
      {
        key: 'outputKey',
        type: 'string',
        required: false,
        default: 'inputKey/interactionResult',
        desc: 'Variable für das Ergebnis.',
      },
      {
        key: 'columns',
        type: 'Liste',
        required: false,
        default: '',
        desc: 'Spalten `{ key, label?, editable?, additional?, inputType?, … }`.',
      },
      {
        key: 'allowAddRows',
        type: 'boolean',
        required: false,
        default: 'true',
        desc: 'Zeilen hinzufügen erlauben.',
      },
      {
        key: 'allowDeleteRows',
        type: 'boolean',
        required: false,
        default: 'true',
        desc: 'Zeilen löschen erlauben.',
      },
      {
        key: 'fields',
        type: 'Liste',
        required: false,
        default: '',
        desc: 'Aufgaben-Vertrag: Felder `{ key, mode: show|edit|fill, type?, from?, label?, required?, options?, min?, max?, pattern?, columns? }`. Gesetzt ⇒ `${vars.outputKey}` wird ein Objekt je Feld; `inputKey`/`columns` gelten nicht. `required` gilt für die Freigabe; Zurückgeben verlangt keine Pflichtfelder, nur die Begründung (`requireComment`).',
      },
      {
        key: 'pageSlug',
        type: 'string',
        required: false,
        default: '',
        desc: 'Seite der App, auf der die Aufgabe bearbeitet wird — „Meine Aufgaben“, Benachrichtigung und Status-Matrix springen mit `?runId=` dorthin.',
      },
      {
        key: 'requireComment',
        type: 'string',
        required: false,
        default: 'never',
        desc: '`never` · `reject` (Pflicht beim Ablehnen/Zurückgeben) · `always` — vom Server erzwungen.',
      },
      {
        key: 'commentKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable, in die die Begründung geschrieben wird (sonst steht sie nur im Protokoll).',
      },
      {
        key: 'dueHours',
        type: 'Zahl',
        required: false,
        default: '',
        desc: 'Frist in Stunden. Danach folgt der Lauf der Kante `overdue` (Eskalation); ohne sie werden die Zuständigen einmal erinnert.',
      },
      {
        key: 'notStarter',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Vier-Augen-Regel: Wer den Lauf gestartet hat, entscheidet hier nicht — auch kein Admin.',
      },
    ],
    examples: [
      {
        title: 'Angebot prüfen: sehen, ändern, ausfüllen, Datei anhängen',
        body: '```json\n{ "type": "user_interaction", "message": "Angebot ${vars.angebot.nr} prüfen", "assignTo": { "kind": "group", "value": "meister" }, "outputKey": "pruefung", "fields": [ { "key": "kunde", "mode": "show", "from": "angebot.kunde", "label": "Kunde" }, { "key": "summe", "mode": "edit", "type": "number", "from": "angebot.summe", "min": 0 }, { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 }, { "key": "aufmass", "mode": "fill", "type": "file", "label": "Aufmaß" } ] }\n```',
      },
      {
        title: 'Positionen prüfen lassen',
        body: '```json\n{ "type": "user_interaction", "inputKey": "positionen", "outputKey": "geprueft", "columns": [ { "key": "menge", "editable": true, "inputType": "number" } ] }\n```',
      },
    ],
    tips: [
      'Das `workflow-interaction`-Element rendert die Interaktionsseite.',
      'Mit `fields` legt der **Schritt** fest, was der Mensch sieht (`show`), ändert (`edit`) und ausfüllt (`fill`); die Seite stellt es nur dar. Der Server liefert nur diese Felder aus — nie die übrigen Variablen des Laufs — und prüft die Rückgabe dagegen. Andere Elemente der Aufgabenseite lesen die Felder über eine Datenquelle vom Typ `workflow-task` (`${page.elements.<ref>.value.<feld>}`).',
      'Dateien: `type: "file"` zeigt (`show`, etwa das PDF aus `render_report`) oder nimmt eine Datei an (`fill`). Hochgeladene Dateien liegen in der Lauf-Ablage und reisen danach wie jede Datei-Hülle — `send_email`-Anhang `source: var`, `save_resource`.',
      'Der Server prüft die Rückgabe gegen den Schritt: Nur-Lese-Spalten behalten die Werte aus `${vars.inputKey}`, `allowAddRows`/`allowDeleteRows` gelten auch für Direktaufrufe, und jede bearbeitbare Zelle wird gegen `required`, `min`/`max`, `options` und `pattern` geprüft. Was nicht passt, setzt den Lauf nicht fort.',
    ],
    related: ['approval – nur Ja/Nein', 'workflow-interaction (Element)'],
  },

  for_each: {
    label: 'Für jede Zeile',
    summary: 'Führt pro Zeile aus `${vars.sourceKey}` eine Ziel-Aktion aus (sequenziell).',
    overview:
      'Massen-Verarbeitung im Workflow: je Zeile steht der Datensatz unter `itemVar`. Anders als der Action-`for_each` bringt jede Iteration ihre eigene Transaktion mit.',
    paramsNote: note,
    params: [
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit dem Zeilen-Array.',
      },
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App der Ziel-Aktion.',
      },
      {
        key: 'actionId',
        type: 'number',
        required: true,
        default: '',
        desc: 'Pro Zeile auszuführende Aktion.',
      },
      {
        key: 'itemVar',
        type: 'string',
        required: false,
        default: 'item',
        desc: 'Variablenname der aktuellen Zeile.',
      },
      { key: 'resultKey', type: 'string', required: false, default: '', desc: 'Sammel-Ergebnis.' },
      {
        key: 'onItemError',
        type: 'string',
        required: false,
        default: 'abort',
        desc: '`abort` kippt den Lauf · `collect` sammelt die gescheiterten Zeilen.',
      },
      {
        key: 'errorKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Ziel der gescheiterten Zeilen (`[{ item, error }]`); nur bei `collect`.',
      },
    ],
    examples: [
      {
        title: 'Pro Kunde',
        body: '```json\n{ "type": "for_each", "sourceKey": "kunden", "targetAppId": 3, "actionId": 8, "itemVar": "kunde" }\n```',
      },
    ],
    tips: [
      "Mit `onItemError: 'collect'` kippt eine einzelne abgelehnte Zeile nicht mehr den ganzen Lauf — sie landet samt Meldung unter `errorKey`. Zum Aufbewahren ein `upsert_record` anhängen: die Fehler-Ablage, die man sonst von Hand baut.",
    ],
    related: ['parallel – nebenläufig', 'invoke_action – einmalig'],
  },

  parallel: {
    label: 'Parallel (Fan-out)',
    summary: 'Führt mehrere Aktions-Zweige nebenläufig aus und wartet auf alle (Join).',
    overview:
      'Fan-out: jeder Zweig (`{ targetAppId, actionId, resultKey? }`) bekommt eine eigene Kopie der Variablen; nach dem Join werden die Ergebnisse unter dem jeweiligen `resultKey` zusammengeführt. `maxConcurrency` begrenzt die gleichzeitigen Läufe.',
    paramsNote: note,
    params: [
      {
        key: 'branches',
        type: 'Liste',
        required: true,
        default: '',
        desc: 'Zweige `{ targetAppId, actionId, resultKey? }` (1–20).',
      },
      {
        key: 'maxConcurrency',
        type: 'number',
        required: false,
        default: '',
        desc: 'Max. gleichzeitige Zweige (bis 20).',
      },
    ],
    examples: [
      {
        title: 'Zwei Systeme gleichzeitig',
        body: '```json\n{ "type": "parallel", "branches": [ { "targetAppId": 3, "actionId": 8, "resultKey": "a" }, { "targetAppId": 4, "actionId": 2, "resultKey": "b" } ] }\n```',
      },
    ],
    tips: ['Ein scheiternder Zweig lässt den Step scheitern (je nach `onError`).'],
    related: ['for_each – sequenziell', 'invoke_action – einzeln'],
  },

  stop: {
    label: 'Stopp',
    summary: 'Beendet den Lauf an dieser Stelle (terminaler Marker).',
    overview: 'Terminiert den Workflow kontrolliert; optionaler `message`-Abschlusstext.',
    paramsNote: note,
    params: [
      {
        key: 'message',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionaler Abschlusstext.',
      },
    ],
    examples: [
      {
        title: 'Abbruch bei Fehler',
        body: '```json\n{ "type": "stop", "message": "Abgebrochen: keine Daten" }\n```',
      },
    ],
    related: ['condition – vor dem Stopp prüfen'],
  },

  emit_event: {
    label: 'Event senden',
    summary: 'Emittiert ein Domänen-Event auf den Workflow-Bus (explizite Verkettung).',
    overview:
      'Stößt andere Workflows an, die auf das Event-Muster hören. **Mit `broadcast`** erreicht das Event zusätzlich die offenen Seiten aller Nutzer mit Zugriff auf die Ziel-App (SSE, RBAC-gescoped) — dort konsumierbar über UI-Regeln mit Trigger „Event empfangen". Da Workflows app-übergreifend sind, ist die Ziel-App bei `broadcast` explizit anzugeben (`targetAppId`); ohne sie wird die Seiten-Zustellung übersprungen.',
    paramsNote: note,
    params: [
      { key: 'eventName', type: 'string', required: true, default: '', desc: 'Event-Name.' },
      { key: 'payload', type: 'Objekt', required: false, default: '', desc: 'Nutzdaten (JSON).' },
      {
        key: 'broadcast',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Zusätzlich per SSE an offene Seiten der Ziel-App senden.',
      },
      {
        key: 'targetAppId',
        type: 'number',
        required: false,
        default: '',
        desc: 'App, deren berechtigte Nutzer das Event erhalten — Pflicht bei `broadcast`.',
      },
    ],
    examples: [
      {
        title: 'Folge anstoßen',
        body: '```json\n{ "type": "emit_event", "eventName": "freigabe:erteilt", "payload": { "id": "${vars.id}" } }\n```',
      },
      {
        title: 'Offene Seiten einer App aktualisieren',
        body: '```json\n{ "type": "emit_event", "eventName": "freigabe:erteilt", "payload": { "id": "${vars.id}" }, "broadcast": true, "targetAppId": 3 }\n```',
      },
    ],
    related: ['invoke_workflow – direkter Aufruf'],
  },

  query: {
    label: 'Abfrage',
    summary: 'SELECT gegen eine (Ziel-)App; Zeilen → `${vars.resultKey}`.',
    overview:
      'Liest Daten in den Workflow. Ohne `connectorId` read-only auf dem lokalen Pool, sonst über den externen Connector der Ziel-App.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App-Kontext der Abfrage.',
      },
      {
        key: 'query',
        type: 'string',
        required: true,
        default: '',
        desc: 'SELECT-SQL (token-aufgelöst, parametrisiert).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Zeilen-Array.',
      },
      {
        key: 'connectorId',
        type: 'number',
        required: false,
        default: '',
        desc: 'Externe Quelle; leer ⇒ lokaler Pool.',
      },
    ],
    examples: [
      {
        title: 'Offene Vorgänge',
        body: '```json\n{ "type": "query", "targetAppId": 3, "query": "SELECT * FROM vorgaenge WHERE offen", "resultKey": "rows" }\n```',
      },
    ],
    related: ['transform – umformen', 'aggregate – verdichten'],
  },

  transform: {
    label: 'Transformieren',
    summary: 'Formt ein Zeilen-Array aus `${vars.sourceKey}` deklarativ um → `${vars.resultKey}`.',
    overview:
      'Identisch zur Action-`transform`: geordnete Operationen (rename/filter/select/drop/sort/limit/date/compute), rein, ohne Code-Eval. Felder dürfen **Pfade** sein (`volumeInfo.title`; eine gleichnamige Spalte hat Vorrang), `explode` auf einem Pfad setzt jedes Element an die Stelle des Arrays; der Vergleichswert von `filter` darf **Tokens** enthalten (`${params.isbn}`).',
    paramsNote: note,
    params: [
      { key: 'sourceKey', type: 'string', required: true, default: '', desc: 'Eingangs-Array.' },
      { key: 'resultKey', type: 'string', required: true, default: '', desc: 'Ergebnis-Array.' },
      {
        key: 'operations',
        type: 'Liste',
        required: false,
        default: '[]',
        desc: 'Geordnete Operationen.',
      },
    ],
    examples: [
      {
        title: 'Stammdaten nachschlagen',
        body: '```json\n{ "type": "transform", "sourceKey": "zeilen", "resultKey": "angereichert", "operations": [{ "op": "join", "withKey": "kunden", "leftField": "kundennr", "rightField": "id", "fields": ["name"], "prefix": "kunde_" }] }\n```',
      },
      {
        title: 'Monatsspalten zu Zeilen drehen',
        body: '```json\n{ "type": "transform", "sourceKey": "mappe", "resultKey": "lang", "operations": [{ "op": "unpivot", "keep": ["artikel"], "nameField": "monat", "valueField": "menge", "dropEmpty": true }] }\n```',
      },
      {
        title: 'Verschachtelte API-Antwort auf Spalten bringen',
        body: '```json\n{ "type": "transform", "sourceKey": "antwort.body", "resultKey": "posten", "operations": [{ "op": "explode", "field": "positionen" }, { "op": "flatten" }, { "op": "dedupe", "fields": ["artikelnr"] }] }\n```',
      },
      {
        title: 'Nur offene',
        body: '```json\n{ "type": "transform", "sourceKey": "rows", "resultKey": "offen", "operations": [ { "op": "filter", "field": "status", "operator": "==", "value": "offen" } ] }\n```',
      },
    ],
    tips: [
      'Nicht gedrehte Spalten bleiben beim `unpivot` als Kontext an jeder Zeile stehen — wer sie loswerden will, setzt ein `drop` davor.',
      '`join` schlägt **einmal** nach und nimmt bei mehreren Treffern den ersten. Eine Verknüpfung, die Zeilen vervielfacht, ist eine andere Operation.',
    ],
    related: ['aggregate – Kennzahlen', 'validate – Regeln'],
  },

  aggregate: {
    label: 'Aggregieren',
    summary:
      'Berechnet Kennzahlen über `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`.',
    overview:
      'Wie die Action-`aggregate`: Aggregate (count/sum/avg/min/max/…) je Gruppe oder gesamt.',
    paramsNote: note,
    params: [
      { key: 'sourceKey', type: 'string', required: true, default: '', desc: 'Eingangs-Array.' },
      { key: 'resultKey', type: 'string', required: true, default: '', desc: 'Ergebnis.' },
      { key: 'groupBy', type: 'string', required: false, default: '', desc: 'Gruppierungsfeld.' },
      {
        key: 'operations',
        type: 'Liste',
        required: true,
        default: '',
        desc: 'Aggregate (mind. 1).',
      },
    ],
    examples: [
      {
        title: 'Anzahl je Status',
        body: '```json\n{ "type": "aggregate", "sourceKey": "rows", "resultKey": "k", "groupBy": "status", "operations": [ { "op": "count" } ] }\n```',
      },
    ],
    related: ['transform – umformen'],
  },

  validate: {
    label: 'Validieren',
    summary: 'Prüft Zeilen aus `${vars.sourceKey}` gegen deklarative Regeln → `${vars.resultKey}`.',
    overview:
      'Wie die Action-`validate`: Regeln (required/min/max/regex/in_list/unique …) je Feld; das Ergebnis enthält die Verstöße.',
    paramsNote: note,
    params: [
      { key: 'sourceKey', type: 'string', required: true, default: '', desc: 'Zeilen-Array.' },
      { key: 'resultKey', type: 'string', required: true, default: '', desc: 'Prüf-Ergebnis.' },
      { key: 'rules', type: 'Liste', required: true, default: '', desc: 'Regeln (mind. 1).' },
    ],
    examples: [
      {
        title: 'Pflichtfeld',
        body: '```json\n{ "type": "validate", "sourceKey": "rows", "resultKey": "fehler", "rules": [ { "field": "kunde", "check": "required" } ] }\n```',
      },
    ],
    related: ['condition – auf Fehler reagieren'],
  },

  upsert_record: {
    label: 'Record schreiben',
    summary: 'Schreibt einen Record in den Record-Store einer (Ziel-)App (Patch-Merge).',
    overview:
      'Cross-app-Schreiben. Ohne `recordKey` neuer Datensatz, sonst Merge. `data` ist eine Feld→Wert-Map (string/number/boolean/null).',
    paramsNote: note,
    params: [
      { key: 'targetAppId', type: 'number', required: true, default: '', desc: 'Ziel-App.' },
      { key: 'collection', type: 'string', required: true, default: '', desc: 'Tabelle.' },
      {
        key: 'recordKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Schlüssel; leer ⇒ neu.',
      },
      {
        key: 'data',
        type: 'Objekt',
        required: true,
        default: '',
        desc: 'Feld→Wert (Strings token-aufgelöst).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Erzeugter Schlüssel.',
      },
    ],
    examples: [
      {
        title: 'Status fortschreiben',
        body: '```json\n{ "type": "upsert_record", "targetAppId": 3, "collection": "vorgaenge", "recordKey": "${vars.id}", "data": { "status": "freigegeben" } }\n```',
      },
    ],
    related: ['delete_record – löschen', 'query – lesen'],
  },

  delete_record: {
    label: 'Record löschen',
    summary: 'Entfernt einen Record aus dem Record-Store einer (Ziel-)App.',
    overview: 'Löscht den Record mit `recordKey` aus `collection` der `targetAppId`.',
    paramsNote: note,
    params: [
      { key: 'targetAppId', type: 'number', required: true, default: '', desc: 'Ziel-App.' },
      { key: 'collection', type: 'string', required: true, default: '', desc: 'Tabelle.' },
      {
        key: 'recordKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Zu löschender Schlüssel.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Anzahl gelöschter Zeilen.',
      },
    ],
    examples: [
      {
        title: 'Aufräumen',
        body: '```json\n{ "type": "delete_record", "targetAppId": 3, "collection": "temp", "recordKey": "${vars.id}" }\n```',
      },
    ],
    related: ['upsert_record – schreiben'],
  },

  db_transfer: {
    label: 'Übernahme aus Datenbank',
    summary:
      'Übernimmt eine Tabelle oder Abfrage einer externen Datenbank in eine Tabelle der (Ziel-)App — alle Zeilen in einem Schritt.',
    overview:
      'Derselbe Weg wie der Übernahme-Dialog im Arbeitsplatz „Datenbank": lesen über die externe Quelle (höchstens 100 000 Zeilen), Werte umformen, schreiben mit der Feldprüfung der Tabelle; was nicht passt, wird ausgelassen und gezählt. Mit einem Zeitplan ist das der **regelmäßige Abgleich** — am bequemsten eingerichtet über „Regelmäßig abgleichen" im Übernahme-Dialog. Ohne `keyColumn` ist nur `replace` erlaubt (sonst verdoppelte jeder Lauf den Bestand). Liefert die Quelle bei `replace` nichts, bleibt die Tabelle unverändert; vor jedem Ersetzen liegt der alte Bestand im Papierkorb.',
    paramsNote: note,
    params: [
      { key: 'targetAppId', type: 'number', required: true, default: '', desc: 'Ziel-App.' },
      {
        key: 'connectorId',
        type: 'number',
        required: true,
        default: '',
        desc: 'Externe Quelle (eigene oder für die App freigegebene globale).',
      },
      {
        key: 'source',
        type: 'Objekt',
        required: true,
        default: '',
        desc: '`{ "kind": "table", "schema"?, "name" }` oder `{ "kind": "query", "sql" }` (nur lesend, Platzhalter werden nicht aufgelöst).',
      },
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Zieltabelle (muss es geben).',
      },
      {
        key: 'mapping',
        type: 'Array',
        required: true,
        default: '',
        desc: '`[{ "column": "Spalte der Quelle", "field": "Feld der Tabelle" }]`.',
      },
      {
        key: 'keyColumn',
        type: 'string',
        required: false,
        default: '',
        desc: 'Spalte der Quelle, deren Wert der Schlüssel wird — Voraussetzung für `upsert`.',
      },
      {
        key: 'mode',
        type: 'string',
        required: false,
        default: 'upsert',
        desc: '`upsert` (zusammenführen) oder `replace` (Bestand ersetzen).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Bilanz `{ total, created, updated, skipped, removed }`.',
      },
    ],
    examples: [
      {
        title: 'Kunden jede Nacht abgleichen',
        body: '```json\n{ "type": "db_transfer", "targetAppId": 3, "connectorId": 7, "source": { "kind": "table", "schema": "public", "name": "kunden" }, "collection": "kunden", "mapping": [{ "column": "Name", "field": "name" }], "keyColumn": "id", "mode": "upsert" }\n```',
      },
    ],
    related: ['query – lesen', 'upsert_record – einen Datensatz schreiben'],
  },

  notify: {
    label: 'Benachrichtigen',
    summary: 'Persistiert eine Benachrichtigung unter einer Ziel-App und pusht sie per SSE.',
    overview:
      'Da Workflows cross-app sind, ist die `targetAppId` (unter der die Notification erscheint) explizit. `recipient` adressiert einen Nutzer, sonst Standard.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App, unter der die Notification erscheint.',
      },
      {
        key: 'recipient',
        type: 'string',
        required: false,
        default: '',
        desc: 'Empfänger (token-aufgelöst).',
      },
      {
        key: 'level',
        type: 'Auswahl',
        required: false,
        default: 'info',
        desc: '`info` · `success` · `warning` · `error`.',
      },
      { key: 'title', type: 'string', required: true, default: '', desc: 'Titel.' },
      { key: 'body', type: 'string', required: false, default: '', desc: 'Optionaler Text.' },
    ],
    examples: [
      {
        title: 'Team informieren',
        body: '```json\n{ "type": "notify", "targetAppId": 3, "level": "success", "title": "Workflow fertig" }\n```',
      },
    ],
    related: ['send_email – E-Mail', 'emit_event – Folge-Logik'],
  },

  http_request: {
    label: 'HTTP-Anfrage',
    summary:
      'Ausgehender HTTP-Call (token-aufgelöst, SSRF-geschützt); Antwort → `${vars.resultKey}`.',
    overview:
      'Ruft eine externe API. URL/Header/Body sind token-aufgelöst. **Gleiche Fähigkeiten wie der Aktions-Schritt** — beide laufen durch dieselbe Implementierung: strukturierter JSON-Body, Datei-Upload, `${secret:…}` in Kopfzeilen, `expectOk` und der HTTP-Connector.',
    paramsNote: note,
    params: [
      {
        key: 'method',
        type: 'Auswahl',
        required: false,
        default: 'GET',
        desc: '`GET` `POST` `PUT` `PATCH` `DELETE`.',
      },
      { key: 'url', type: 'string', required: true, default: '', desc: 'Ziel-URL (SSRF-geprüft).' },
      {
        key: 'headers',
        type: 'Objekt<string>',
        required: false,
        default: '',
        desc: 'HTTP-Header.',
      },
      { key: 'body', type: 'string', required: false, default: '', desc: 'Request-Body.' },
      {
        key: 'responseAs',
        type: 'string',
        required: false,
        default: 'auto',
        desc: 'Gestalt der Antwort: `auto` · `text` · `json` · `base64` (Datei-Hülle).',
      },
      {
        key: 'httpConnectorId',
        type: 'number',
        required: false,
        default: '',
        desc: 'HTTP-Connector; `url` ist dann der **Pfad** an dessen Basis-Adresse.',
      },
      {
        key: 'expectOk',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Eine 4xx/5xx-Antwort als Fehler werten.',
      },
      {
        key: 'bodyJson',
        type: 'object',
        required: false,
        default: '',
        desc: 'Strukturierter JSON-Body (String-Blätter token-aufgelöst, sicher serialisiert). Sonderformen als Wert: `{"$fromJson": "…"}` (Text als JSON-Struktur) und `{"$ifSet": "…"}` (Text) — beide lassen den Schlüssel weg, wenn der Wert leer ist oder fehlt.',
      },
      {
        key: 'multipart',
        type: 'object',
        required: false,
        default: '',
        desc: '`multipart/form-data`: `{ fileField, filename, fileContent, fields? }`.',
      },
      {
        key: 'targetAppId',
        type: 'number',
        required: false,
        default: '',
        desc: 'App für Connector und Geheimnisse; ohne Angabe nur die instanzweiten.',
      },
      {
        key: 'paginate',
        type: 'object',
        required: false,
        default: '',
        desc: 'Blättern: `{ mode, itemsPath?, nextPath?, cursorParam?, pageParam?, offsetParam?, limitParam?, limit?, startPage?, maxPages }`. `mode`: `page` · `offset` · `cursor` · `link` (Link-Kopfzeile) · `nextUrl` (vollständige nächste Adresse im Body unter `nextPath`, z. B. `@odata.nextLink`).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Antwort hier ablegen.',
      },
    ],
    examples: [
      {
        title: 'Ein verlinktes PDF holen und lesen',
        body: '```json\n{ "type": "http_request", "method": "GET", "url": "${vars.belegUrl}", "responseAs": "base64", "resultKey": "antwort" }\n```',
      },
      {
        title: 'Status melden',
        body: '```json\n{ "type": "http_request", "method": "POST", "url": "https://api.example/status", "body": "ok" }\n```',
      },
    ],
    tips: [
      'Mit `paginate` holt der Schritt **alle** Seiten und legt die Elemente als ein Zeilen-Array ab. Wird `maxPages` erreicht, **scheitert** er — ein Lauf, der stillschweigend nur die ersten 2.000 von 5.000 Datensätzen übergibt, ist schlimmer als einer, der abbricht.',
      'Microsoft Graph und OData nennen die nächste Seite als Adresse im Body: `paginate: { "mode": "nextUrl", "itemsPath": "value", "nextPath": "@odata.nextLink", "maxPages": 50 }`. Ein Schlüssel mit Punkt wird wörtlich gefunden. Bei `link` und `nextUrl` diktiert die Gegenstelle die Adresse — sie muss auf dem **Ursprung der ersten Anfrage** bleiben, sonst bricht der Schritt ab, damit die Anmeldung nicht an einen fremden Host reist. Meldet sich der Connector mit einem Schlüssel als Query-Parameter an (`auth.kind: query`), hängt der Schritt ihn an jede Folgeseite wieder an; nennt die Gegenstelle ihn schon selbst, wird er nicht verdoppelt. Im Probelauf und in jeder Meldung steht der Schlüssel als `***`.',
      'Antwortet die Gegenstelle mit **429** (oder **503** bei GET) und nennt `Retry-After`, wartet der Schritt und wiederholt — höchstens dreimal und insgesamt höchstens 60 Sekunden je Schritt. Verlangt sie mehr, kommt die Antwort sofort zurück (mit `expectOk` scheitert der Schritt und nennt die verlangte Wartezeit). Ohne `Retry-After` wird nicht wiederholt.',
      'Ein Connector mit **OAuth2 (Client Credentials)** holt seinen Zugriffstoken selbst, hält ihn im Server und erneuert ihn vor Ablauf; vor jeder Seite gilt der aktuelle Token. Lehnt die Schnittstelle einen Token aus dem Speicher mit 401 ab, wird er verworfen und die Anfrage einmal mit frischem wiederholt; lehnt sie auch einen frisch geholten ab, liegt es an Rolle oder Scope — dann wird nicht wiederholt. Im Schritt ist dafür nichts einzustellen. Dasselbe gilt für einen Connector mit **OAuth2 mit verbundenem Konto** (Authorization Code): Er erneuert über das Konto, das ein Admin in der Verwaltung verbunden hat. Ist keins verbunden oder hat der Anbieter die Verbindung beendet, scheitert der Schritt vor jedem Abruf mit `no account is connected` bzw. `must be connected again` — verbinden kann nur ein Mensch im Browser, nie der Schritt.',

      'Über einen **HTTP-Connector** liegen Basis-Adresse, Standard-Kopfzeilen und Anmeldung an **einer** Stelle statt in jedem Schritt — und seine Host-Freigabe (`allowPrivateHosts`) ist der einzige feingranulare Weg zu einer Intranet-Adresse, ohne den globalen Schalter zu ziehen.',
      'Ohne `expectOk` gilt auch eine `500`-Antwort als Erfolg und der Lauf geht weiter.',

      'Mit `responseAs: "base64"` kommt die Antwort als `{ base64, mimeType, filename }` unter `${vars.<resultKey>}.body` — dieselbe Gestalt wie bei `load_resource`. Ein nachgeschaltetes `parse_file`/`ocr_extract`/`ai_vision_extract` liest sie direkt über den Pfad `<resultKey>.body`.',
    ],
    related: ['send_email – E-Mail', 'notify – In-App'],
  },

  connector_call: connectorCallSpec('workflow'),

  send_email: {
    label: 'E-Mail senden',
    summary:
      'Versendet eine E-Mail (env-gegateter SMTP-Transport; alle Felder token-aufgelöst) — auf Wunsch mit Anhängen.',
    overview:
      'Wie der Action-Step. `html: true` für HTML-Body; eingesetzte Token-Werte werden dann maskiert. Die Anmeldung am Mail-Server (Passwort oder OAuth2/`XOAUTH2`) stellt der Betreiber ein; ein gescheiterter Token-Abruf meldet sich mit `send_email: SMTP OAuth2 —`, eine abgelehnte Anmeldung mit `SMTP login rejected`, eine nicht zustande gekommene (kein TLS, kein `AUTH XOAUTH2`) mit `SMTP sign-in not possible`, eine gescheiterte Verbindung (Zertifikat, Erreichbarkeit) mit `SMTP connection to … failed`.\n\n**Anhänge** (`attachments`, höchstens 10, zusammen bis 20 MB): `var` nimmt eine Datei-Hülle `{ base64, mimeType, filename }` aus den Variablen — das PDF aus `render_report`, eine Datei aus `load_resource` oder ein `http_request` mit `responseAs: base64`; `resource` lädt eine gespeicherte Datei (`resourceId`, token-aufgelöst) aus der App `targetAppId` des Schritts. Ohne `targetAppId` ist ein `resource`-Anhang ein Fehler. Einen Export „dieses Laufs“ wie in der Aktion gibt es im Workflow nicht.\n\n**Versandnachweis:** `resultKey` erhält `{ messageId, to, sentAt, attachments }`.',
    paramsNote: note,
    params: [
      { key: 'to', type: 'string', required: true, default: '', desc: 'Empfänger.' },
      { key: 'subject', type: 'string', required: true, default: '', desc: 'Betreff.' },
      { key: 'body', type: 'string', required: true, default: '', desc: 'Inhalt.' },
      { key: 'html', type: 'boolean', required: false, default: 'false', desc: 'Body als HTML.' },
      {
        key: 'attachments',
        type: 'object',
        required: false,
        default: '',
        desc: 'Liste von `{ source: "var" | "resource", sourceKey?, resourceId?, filename? }`.',
      },
      {
        key: 'targetAppId',
        type: 'number',
        required: false,
        default: '',
        desc: 'App, aus der `resource`-Anhänge stammen.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Erhält den Versandnachweis `{ messageId, to, sentAt, attachments }`.',
      },
    ],
    examples: [
      {
        title: 'Eskalation',
        body: '```json\n{ "type": "send_email", "to": "lead@firma.de", "subject": "Eskalation", "body": "Bitte prüfen." }\n```',
      },
      {
        title: 'Gerenderten Bericht versenden',
        body: 'Nach `render_report` mit `resultKey: "pdf"`:\n\n```json\n{ "type": "send_email", "to": "${vars.email}", "subject": "Monatsbericht", "body": "Anbei.", "attachments": [{ "source": "var", "sourceKey": "pdf" }], "resultKey": "versand" }\n```',
      },
    ],
    related: ['notify – In-App', 'render_report – PDF erzeugen', 'save_resource – Datei ablegen'],
  },

  render_report: {
    label: 'Bericht rendern',
    summary:
      'Rendert eine Berichtsvorlage einer (Ziel-)App zu einem PDF unter `${vars.resultKey}`.',
    overview:
      'Workflows haben keinen Download-Kanal — das PDF (filename/base64/mimeType) landet als Variable: `send_email` hängt es an (`source: "var"`), `save_resource` legt es dauerhaft ab, `http_request` lädt es hoch, `e_invoice` macht daraus eine ZUGFeRD-Rechnung (`pdf: { "source": "var", "sourceKey": … }`; die Schrift ist eingebettet).',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App der Berichtsvorlage.',
      },
      { key: 'reportId', type: 'number', required: true, default: '', desc: 'ID der Vorlage.' },
      {
        key: 'filename',
        type: 'string',
        required: false,
        default: 'report.pdf',
        desc: 'Dateiname.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'PDF-Artefakt hier ablegen.',
      },
    ],
    examples: [
      {
        title: 'Report für Versand',
        body: '```json\n{ "type": "render_report", "targetAppId": 3, "reportId": 12, "resultKey": "pdf" }\n```',
      },
    ],
    related: [
      'send_email – versenden',
      'save_resource – ablegen',
      'http_request – hochladen',
      'e_invoice – ZUGFeRD-Rechnung daraus machen',
    ],
  },

  log: {
    label: 'Protokoll',
    summary: 'Schreibt eine token-aufgelöste Meldung ins Step-Protokoll (Diagnose).',
    overview: 'Reiner Diagnose-Helfer; `level` = `info`/`warn`/`error`.',
    paramsNote: note,
    params: [
      {
        key: 'message',
        type: 'string',
        required: true,
        default: '',
        desc: 'Meldung (token-aufgelöst).',
      },
      {
        key: 'level',
        type: 'Auswahl',
        required: false,
        default: 'info',
        desc: '`info` · `warn` · `error`.',
      },
    ],
    examples: [
      { title: 'Marker', body: '```json\n{ "type": "log", "message": "Schritt 3 erreicht" }\n```' },
    ],
    related: ['notify – sichtbar machen'],
  },

  set_subject: {
    label: 'Datensatz zuordnen',
    summary: 'Bindet den Lauf an einen Datensatz — „Angebot A-17“.',
    overview:
      'Danach zeigen „Meine Aufgaben“, das Protokoll und eine Status-Matrix mit Datensatz-Filter, zu welchem Datensatz der Lauf gehört. Für Läufe, die ein Ereignis oder ein Zeitplan startet; ein Knopf (`workflow-trigger` mit `subjectCollection`/`subjectKey`) setzt den Bezug beim Start selbst.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'Zahl',
        required: true,
        default: '',
        desc: 'App, der die Tabelle gehört.',
      },
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Tabelle des Datensatzes.',
      },
      {
        key: 'recordKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Schlüssel des Datensatzes (token-aufgelöst). Leer nach dem Auflösen ⇒ der Schritt scheitert.',
      },
    ],
    examples: [
      {
        title: 'Eingegangenes Angebot zuordnen',
        body: '```json\n{ "type": "set_subject", "targetAppId": 3, "collection": "angebote", "recordKey": "${vars.record_key}" }\n```',
      },
    ],
    related: ['user_interaction – Aufgabe', 'approval – Freigabe'],
  },

  ai_completion: {
    label: 'KI-Antwort',
    summary: 'Ein einzelner LLM-Aufruf; die Antwort landet in `${vars.resultKey}`.',
    overview:
      'Generiert Text aus `prompt` (+ optional `systemPrompt`). `temperature` (0–1) und `maxTokens` steuern die Ausgabe.',
    paramsNote: note,
    params: [
      {
        key: 'prompt',
        type: 'string',
        required: true,
        default: '',
        desc: 'Prompt (token-aufgelöst).',
      },
      {
        key: 'systemPrompt',
        type: 'string',
        required: false,
        default: '',
        desc: 'System-Anweisung.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für die Antwort.',
      },
      {
        key: 'maxTokens',
        type: 'number',
        required: false,
        default: '',
        desc: 'Längenbegrenzung (bis 8000).',
      },
      {
        key: 'temperature',
        type: 'number',
        required: false,
        default: '',
        desc: 'Kreativität 0–1.',
      },
      {
        key: 'model',
        type: 'string',
        required: false,
        default: '',
        desc: 'Modell; leer ⇒ Standardmodell.',
      },
    ],
    examples: [
      {
        title: 'Zusammenfassung',
        body: '```json\n{ "type": "ai_completion", "prompt": "Fasse zusammen: ${vars.text}", "resultKey": "kurz" }\n```',
      },
    ],
    related: ['ai_condition – Entscheidung', 'ai_summarize – über Zeilen'],
  },

  ai_condition: {
    label: 'KI-Entscheidung',
    summary: 'Ein LLM trifft eine Ja/Nein-Entscheidung und verzweigt über true/false.',
    overview:
      'Stellt dem Modell eine `question`; je nach Antwort folgt der Graph der true- bzw. false-Kante. Das Ergebnis kann unter `resultKey` festgehalten werden.',
    paramsNote: note,
    params: [
      {
        key: 'question',
        type: 'string',
        required: true,
        default: '',
        desc: 'Ja/Nein-Frage (token-aufgelöst).',
      },
      {
        key: 'systemPrompt',
        type: 'string',
        required: false,
        default: '',
        desc: 'System-Anweisung.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Entscheidung hier ablegen.',
      },
      {
        key: 'model',
        type: 'string',
        required: false,
        default: '',
        desc: 'Modell; leer ⇒ Standardmodell.',
      },
    ],
    examples: [
      {
        title: 'Beschwerde?',
        body: '```json\n{ "type": "ai_condition", "question": "Ist ${vars.text} eine Beschwerde?" }\n```',
      },
    ],
    related: ['condition – regelbasiert', 'ai_classify – mehrere Kategorien'],
  },

  council: {
    label: 'KI-Gremium',
    summary:
      'Mehrere KI-Rollen beraten dieselbe Frage; der Schritt verzweigt an ihrer Einigkeit (Konsens/Dissens).',
    overview:
      'Ruft ein **Council-Setup** in Morfira Core auf (dort `mode: council`) und legt dessen ' +
      'vollständiges Ergebnis unter `resultKey` ab: `synthesis`, `byMember` (Antwort je Rolle), ' +
      '`consensus`, `agreements`, `disagreements`, `failed`, `budget`. Der Schritt hat **zwei ' +
      'Ausgänge**: `consensus` ab der Schwelle, `dissent` darunter. Konnte der Rat keine Haltungen ' +
      'zuordnen (`consensus: null`), geht es über `dissent` — im Zweifel entscheidet ein Mensch, ' +
      'weshalb dort meist ein `approval`-Schritt hängt.\n\n' +
      'Zwei Dinge sind vor dem Einsatz zu bedenken. **Laufzeit:** Ein Rat aus fünf Rollen über drei ' +
      'Runden macht fünfzehn Modellaufrufe — was als `ai_completion` Sekunden dauerte, dauert hier ' +
      'Minuten. **Kosten:** Sie vervielfachen sich im selben Maß. Wer nur eine bessere Antwort will ' +
      'und die Struktur nicht braucht, wählt das Council-Setup einfach als Modell in `ai_completion`.',
    paramsNote: note,
    params: [
      {
        key: 'question',
        type: 'string',
        required: true,
        default: '',
        desc: 'Die Frage an das Gremium (token-aufgelöst).',
      },
      {
        key: 'model',
        type: 'string',
        required: true,
        default: '',
        desc: 'Das Council-Setup aus Core (Auswahlfeld „Modell").',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das vollständige Ergebnis.',
      },
      {
        key: 'systemPrompt',
        type: 'string',
        required: false,
        default: '',
        desc: 'Zusätzliche Anweisung an alle Rollen.',
      },
      {
        key: 'consensusThreshold',
        type: 'number',
        required: false,
        default: '0.7',
        desc: 'Ab welcher Einigkeit (0–1) der Konsens-Ausgang genommen wird.',
      },
    ],
    examples: [
      {
        title: 'Bei Uneinigkeit einen Menschen fragen',
        body:
          '```json\n' +
          '{ "type": "council", "model": "@core/produktentscheidung",\n' +
          '  "question": "Sollen wir ${vars.vorhaben} umsetzen?",\n' +
          '  "resultKey": "rat", "consensusThreshold": 0.7 }\n' +
          '```\n' +
          'Der `consensus`-Ausgang führt weiter, der `dissent`-Ausgang auf einen ' +
          '`approval`-Schritt. Danach steht die Synthese in `${vars.rat.synthesis}`, die Stimme ' +
          'einer Rolle in `${vars.rat.byMember.skeptiker}`.',
      },
    ],
    related: [
      'ai_completion – eine Stimme (ein Council-Setup ist dort als Modell wählbar)',
      'approval – der übliche Anschluss am Dissens-Ausgang',
      'ai_condition – Ja/Nein statt Beratung',
    ],
  },

  agent: {
    label: 'Agent',
    summary:
      'Ein Agent des Core bearbeitet eine Aufgabe — mit seinen Werkzeugen, Unteragenten und Freigaben; der Schritt verzweigt danach, ob etwas auf eine Freigabe wartet.',
    overview:
      'Startet einen **Agenten aus Morfira Core** (angelegt unter _KI & Wissen › Agenten_ oder im Agenten-Arbeitsplatz einer App) und gibt ihm die Aufgabe aus `question`. Der Agent arbeitet mit allem, was er mitbringt: Werkzeuge, ganze MCP-Server, Unteragenten, Wissen. Was er **nach außen** tun will, fragt er als Freigabe an — sie erscheint in der _Aufsicht_ bei der Person, die den Agenten verantwortet.\n\nDer Schritt legt unter `resultKey` ab:\n\n| Feld        | Inhalt                                                                                              |\n| ----------- | --------------------------------------------------------------------------------------------------- |\n| `answer`    | die Antwort als Text                                                                                |\n| `data`      | die Antwort als **Objekt**, wenn der Agent ein Ausgabe-Schema hat und sie dazu passt — sonst `null` |\n| `runId`     | die Kennung des Laufs im Core (Agenten-Läufe)                                                       |\n| `approvals` | die Kennungen der Freigaben, die der Lauf angefragt hat                                             |\n| `agentPath` | welche Agenten beteiligt waren                                                                      |\n| `toolCalls` | wie viele Werkzeugaufrufe es gab                                                                    |\n\n**Zwei Ausgänge:** `done` (✓) — fertig, nichts wartet; `pending` (⏳) — der Agent hat mindestens eine Freigabe angefragt. Scheitert der Lauf oder wird er abgebrochen, scheitert der Schritt (`onError`, oder ein `try` darum).\n\nDer Lauf geschieht **im Auftrag** dessen, der den Workflow trägt: Er steht im Nachweis des Core als „gestartet von“, und er zählt gegen das KI-Kontingent (Art „Agent des Core“).',
    params: [
      { key: 'agent', type: 'string', required: true, desc: 'Name des Agenten im Core.' },
      { key: 'question', type: 'string', required: true, desc: 'Die Aufgabe (token-aufgelöst).' },
      { key: 'resultKey', type: 'string', required: true, desc: 'Variable für das Ergebnis.' },
      {
        key: 'variables',
        type: 'object',
        required: false,
        desc: 'Variablen des Agenten (Werte token-aufgelöst). **Nur freigegebene:** Was der Agent fest vorgibt, lehnt der Core ab, und der Schritt scheitert.',
      },
    ],
    paramsNote: note,
    examples: [
      {
        title: 'Mahnentwurf je offener Rechnung',
        body: '```json\n{\n  "type": "agent",\n  "agent": "mahnwesen",\n  "question": "Prüfe Rechnung ${vars.rechnung.nr} von ${vars.rechnung.kunde} und entwirf eine Mahnung.",\n  "variables": { "ton": "freundlich" },\n  "resultKey": "mahnung"\n}\n```\n\nHat der Agent `mahnwesen` ein Ausgabe-Schema mit `betreff` und `text`, steht der Entwurf in `${vars.mahnung.data.betreff}`. Will er die Mahnung versenden, wartet der Versand als Freigabe — der Schritt geht dann über `pending`, wo zum Beispiel ein `notify`-Schritt den Verantwortlichen erinnert.',
      },
    ],
    related: [
      'ai_completion – eine einzelne Modellantwort ohne Werkzeuge',
      'council – mehrere Rollen beraten, ohne Werkzeuge',
      'approval – eine Freigabe im Workflow selbst',
    ],
  },

  ai_classify: {
    label: 'KI: Klassifizieren',
    summary: 'Ordnet jeder Zeile aus `${vars.sourceKey}` eine Kategorie zu → `${vars.resultKey}`.',
    overview:
      'Wie der Action-Step: Text aus `textColumn`, Kategorie aus `categories` in `resultColumn`.',
    paramsNote: note,
    params: [
      { key: 'sourceKey', type: 'string', required: true, default: '', desc: 'Zeilen-Array.' },
      { key: 'resultKey', type: 'string', required: true, default: '', desc: 'Ergebnis.' },
      { key: 'textColumn', type: 'string', required: true, default: '', desc: 'Textspalte.' },
      {
        key: 'categories',
        type: 'string[]',
        required: true,
        default: '',
        desc: 'Erlaubte Kategorien.',
      },
      {
        key: 'resultColumn',
        type: 'string',
        required: false,
        default: 'category',
        desc: 'Zielspalte.',
      },
      { key: 'model', type: 'string', required: false, default: '', desc: 'Modell.' },
    ],
    examples: [
      {
        title: 'Eingänge sortieren',
        body: '```json\n{ "type": "ai_classify", "sourceKey": "rows", "resultKey": "out", "textColumn": "text", "categories": ["A", "B"] }\n```',
      },
    ],
    related: ['ai_extract – Felder', 'ai_summarize – verdichten'],
  },

  ai_extract: {
    label: 'KI: Extrahieren',
    summary: 'Zieht strukturierte Felder aus Freitext je Zeile → `${vars.resultKey}`.',
    overview: 'Wie der Action-Step: `schema` (Feld→Typ) je `textColumn`.',
    paramsNote: note,
    params: [
      { key: 'sourceKey', type: 'string', required: true, default: '', desc: 'Zeilen-Array.' },
      { key: 'resultKey', type: 'string', required: true, default: '', desc: 'Ergebnis.' },
      { key: 'textColumn', type: 'string', required: true, default: '', desc: 'Textspalte.' },
      {
        key: 'schema',
        type: 'Objekt<string>',
        required: true,
        default: '',
        desc: 'Feld → Typ-Hinweis.',
      },
      { key: 'model', type: 'string', required: false, default: '', desc: 'Modell.' },
    ],
    examples: [
      {
        title: 'Daten ziehen',
        body: '```json\n{ "type": "ai_extract", "sourceKey": "rows", "resultKey": "out", "textColumn": "text", "schema": { "datum": "date" } }\n```',
      },
    ],
    related: ['ai_classify – Kategorie', 'ai_vision_extract – aus Scans'],
  },

  ai_summarize: {
    label: 'KI: Zusammenfassen',
    summary:
      'Fasst alle Zeilen aus `${vars.sourceKey}` zu einem Text zusammen → `${vars.resultKey}`.',
    overview: 'Wie der Action-Step: `promptTemplate` steuert die Zusammenfassung.',
    paramsNote: note,
    params: [
      { key: 'sourceKey', type: 'string', required: true, default: '', desc: 'Zeilen-Array.' },
      { key: 'resultKey', type: 'string', required: true, default: '', desc: 'Text.' },
      { key: 'promptTemplate', type: 'string', required: true, default: '', desc: 'Anweisung.' },
      {
        key: 'maxTokens',
        type: 'number',
        required: false,
        default: '',
        desc: 'Längenbegrenzung (bis 4096).',
      },
      { key: 'model', type: 'string', required: false, default: '', desc: 'Modell.' },
    ],
    examples: [
      {
        title: 'Tagesbericht',
        body: '```json\n{ "type": "ai_summarize", "sourceKey": "events", "resultKey": "bericht", "promptTemplate": "Fasse als Stichpunkte zusammen." }\n```',
      },
    ],
    related: ['ai_completion – einzelner Aufruf'],
  },

  load_resource: {
    label: 'Datei laden',
    summary:
      'Legt `{ base64, mimeType, filename }` einer Ressource einer (Ziel-)App unter `${vars.resultKey}` ab.',
    overview:
      'Cross-app-Variante: lädt die Bytes einer `application_resource` der `targetAppId` — Vorstufe für OCR/Vision.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App der Ressource.',
      },
      {
        key: 'resourceId',
        type: 'string',
        required: true,
        default: '',
        desc: 'Ressourcen-ID (token-aufgelöst).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für die Bytes.',
      },
    ],
    examples: [
      {
        title: 'Beleg laden',
        body: '```json\n{ "type": "load_resource", "targetAppId": 3, "resourceId": "${vars.id}", "resultKey": "beleg" }\n```',
      },
    ],
    related: ['ocr_extract – Text', 'ai_vision_extract – Felder'],
  },

  e_invoice: {
    label: 'E-Rechnung erzeugen',
    summary: E_INVOICE_SUMMARY,
    overview: E_INVOICE_OVERVIEW,
    constraints: E_INVOICE_CONSTRAINTS,
    paramsNote: note,
    params: eInvoiceParams('workflow'),
    examples: eInvoiceExamples('workflow'),
    details: E_INVOICE_DETAILS,
    related: E_INVOICE_RELATED,
  },

  e_invoice_read: {
    label: 'E-Rechnung lesen',
    summary: E_INVOICE_READ_SUMMARY,
    overview: E_INVOICE_READ_OVERVIEW,
    constraints: E_INVOICE_READ_CONSTRAINTS,
    paramsNote: note,
    params: eInvoiceReadParams('workflow'),
    examples: eInvoiceReadExamples('workflow'),
    details: E_INVOICE_READ_DETAILS,
    related: E_INVOICE_READ_RELATED,
  },

  save_resource: {
    label: 'Als Ressource speichern',
    summary: 'Legt eine Datei aus `${vars.sourceKey}` dauerhaft als Ressource einer (Ziel-)App ab.',
    overview:
      'Quelle ist eine Datei-Hülle `{ base64, mimeType, filename }` — das PDF aus `render_report`, eine Datei aus `load_resource` oder ein `http_request` mit `responseAs: base64`. Abgelegt wird nur, was auch ein Upload oder Export liefern darf (Bilder, PDF, Office, CSV, Text, JSON, XML) und höchstens 10 MB groß ist; eine fremde HTML-Antwort wird abgewiesen. `${vars.resultKey}` erhält `{ id, url, filename }` — die `id` versendet `send_email` (`source: "resource"`), die `url` lässt sich in einem Datensatz ablegen.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App, in der die Datei abgelegt wird.',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit der Datei-Hülle (Punkt-Pfade erlaubt).',
      },
      {
        key: 'filename',
        type: 'string',
        required: false,
        default: '',
        desc: 'Anzeige-Dateiname (token-aufgelöst); leer ⇒ der Name der Quelle.',
      },
      {
        key: 'retainYears',
        type: 'number',
        required: false,
        default: '',
        desc: 'Aufbewahren (1–30 Jahre): Die Datei bleibt bis zum Ende des Kalenderjahres „heute + Jahre“ — die Datenbank lässt sie vorher weder löschen noch austauschen, und ohne Anmeldung gibt es sie nicht (auch nicht über ihre Adresse). Rechnungen: 8. `resultKey` erhält dann zusätzlich `retainUntil`.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Erhält `{ id, url, filename }`.',
      },
    ],
    examples: [
      {
        title: 'Bericht ablegen',
        body: 'Nach `render_report` mit `resultKey: "pdf"`:\n\n```json\n{ "type": "save_resource", "targetAppId": 3, "sourceKey": "pdf", "filename": "bericht-${vars.monat}.pdf", "resultKey": "ablage" }\n```',
      },
      {
        title: 'Eingangsrechnung aufbewahren',
        body: 'Nach `e_invoice_read` mit `resultKey: "eingang"` — die Ansicht als Beleg:\n\n```json\n{ "type": "save_resource", "targetAppId": 3, "sourceKey": "eingang.view", "retainYears": 8, "resultKey": "beleg" }\n```',
      },
    ],
    related: [
      'render_report – PDF erzeugen',
      'load_resource – Datei laden',
      'send_email – Datei versenden',
    ],
  },

  remote_call: {
    label: 'Out-of-Process-Schritt',
    summary:
      'Delegiert an einen skill-bereitgestellten Dienst in einem **eigenen Prozess** (Berechtigung `net:plugin:<host>`).',
    overview:
      'Der Landeplatz für alles, was außerhalb des Backend-Prozesses laufen muss — ein Browser-Dienst für Seiten, die ihren Inhalt erst per JavaScript aufbauen, eine Spezial-Bibliothek, ein Fremdsystem mit eigenem Protokoll. Das Backend sendet `{ step, input, params }` an die **manifest-fixe** Adresse des Skills und legt dessen `output` unter `${vars.resultKey}` ab. Prozessgrenze = Sicherheitsgrenze: Ein abstürzender oder lahmer Dienst kippt nur diesen Schritt.',
    paramsNote: note,
    params: [
      {
        key: 'step',
        type: 'string',
        required: true,
        default: '',
        desc: 'stepKey der Remote-Step-Definition des Skills.',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable, deren Wert als `input` mitgeht (Punkt-Pfade erlaubt).',
      },
      {
        key: 'params',
        type: 'object',
        required: false,
        default: '',
        desc: 'Token-aufgelöste Parameter für den Dienst.',
      },
      {
        key: 'targetAppId',
        type: 'number',
        required: false,
        default: '',
        desc: 'App für das Dienst-Token; ohne Angabe das instanzweite.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für die Antwort des Dienstes.',
      },
    ],
    examples: [
      {
        title: 'Eine JavaScript-Seite über einen Browser-Dienst lesen',
        body: '```json\n{ "type": "remote_call", "step": "browser_task", "params": { "url": "${vars.seite}" }, "resultKey": "zeilen" }\n```',
      },
    ],
    tips: [
      'Der Dienst wird nur erreicht, wenn sein Skill **aktiv** ist und einen `net:plugin:<host>`-Grant auf genau diese Adresse hält — die Adresse steht im Manifest und ist nicht über Tokens beeinflussbar.',
      'Für **statische** Seiten ist `html_extract` der einfachere Weg: kein zusätzlicher Dienst, kein Browser.',
    ],
    related: ['html_extract – statische Seiten', 'js_transform – Rechnen in der Sandbox'],
  },

  solve: {
    label: 'Optimierung',
    summary:
      'Löst ein gespeichertes Optimierungsmodell und liefert die beste gefundene Zuteilung als Zeilen (ADR 0147/0148).',
    overview:
      'Der Schritt rechnet, **was das Beste ist** — zwischen `aggregate` („was war?") und `ai_generate` („was meint ein Modell?"). Die Struktur des Modells (Variablen, Restriktionen, Ziel) steht in `Bausteine → Optimierungsmodelle`; hier kommen nur die **Werte** dazu. Deshalb kann eine KI die Werte liefern, ohne zu bestimmen, was gerechnet wird. `${vars.resultKey}` erhält `{ rows, metrics, explanation }` — die Zeilen zuerst, damit `transform`, `upsert_record` oder eine Tabelle direkt anschließen.',
    constraints: [
      'Das Modell muss in der Ziel-App vorhanden **und aktiv** sein; sonst scheitert der Schritt deterministisch.',
      'Nur `greedy`, `assignment` und `local_search` rechnen heute. `milp`, `cp_sat` und `min_cost_flow` sind geplant — der Schritt sagt beim Lauf, was zur Verfügung steht.',
      '`assignment` ist **exakt**, aber nur für die reine 1:1-Zuordnung. Sobald eine Summenrestriktion (etwa eine Kapazität) dabei ist, lehnt das Verfahren ab, statt ein falsches Ergebnis zu liefern.',
      '`greedy` und `local_search` melden nie `optimal`, sondern `feasible` — sie finden eine gute Lösung, nicht beweisbar die beste.',
    ],
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App, der das Modell gehört.',
      },
      {
        key: 'model',
        type: 'string',
        required: true,
        default: '',
        desc: 'Name des gespeicherten Modells.',
      },
      {
        key: 'engine',
        type: 'string',
        required: false,
        default: '',
        desc: 'Verfahren; leer ⇒ das im Modell hinterlegte. Optionen: `greedy`, `assignment`, `local_search` (verfügbar), `min_cost_flow`, `milp`, `cp_sat` (geplant).',
      },
      {
        key: 'values',
        type: 'string',
        required: false,
        default: '',
        desc: 'Token-Template, das ein JSON-Objekt mit allen Werten liefert — der Weg für eine KI-Antwort.',
      },
      {
        key: 'valueFields',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Einzelwerte als Paare; jeder Wert ist ein Token-Template. Gewinnt gegen `values`.',
      },
      {
        key: 'timeBudgetMs',
        type: 'number',
        required: false,
        default: '',
        desc: 'Überschreibt das Zeitbudget des Modells.',
      },
      {
        key: 'seed',
        type: 'number',
        required: false,
        default: '',
        desc: 'Überschreibt den Startwert. Gleicher Seed ⇒ gleiches Ergebnis.',
      },
      {
        key: 'failOnInvalidValues',
        type: 'boolean',
        required: false,
        default: 'true',
        desc: '`false`: Passen die Werte nicht zum Modell, wird das als `metrics.status: "invalid_values"` mit `issues` **gemeldet** statt geworfen — die Grundlage der Korrekturschleife.',
      },
      {
        key: 'onInfeasible',
        type: 'string',
        required: false,
        default: 'abort',
        desc: 'Wenn es keine Lösung gibt: `abort` (Schritt kippt) · `explain` (weiter, und `explanation.relaxation` sagt, **welche Bedingung um wie viel** nachgeben müsste) · `continue` (weiter, ohne zweiten Rechengang).',
      },
      {
        key: 'inherit',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Kette: `{ from, mode, tolerance? }`. `from` ist ein Token auf das Ergebnis einer Vorstufe; `mode` ist `warmstart` (Startpunkt), `lexicographic` (Zielwert der Vorstufe als Schranke, `tolerance` = Anteil) oder `fix` (Lösung festnageln).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für `{ rows, metrics, explanation }`.',
      },
    ],
    examples: [
      {
        title: 'Beispiel 1: Werte aus einer Variablen',
        body: '```json\n{ "type": "solve", "targetAppId": 3, "model": "auswahl", "values": "${vars.problem}", "resultKey": "plan" }\n```',
      },
      {
        title: 'Beispiel 2: Eine KI beschreibt die Aufgabe, der Solver rechnet',
        body: 'Ein `ai_generate`-Schritt erzeugt das Werte-Objekt, dieser Schritt nimmt es entgegen. Die Restriktionen bleiben dabei fest — das Modell steht in der Werkstatt.\n\n```json\n{ "type": "solve", "targetAppId": 3, "model": "auswahl", "engine": "local_search", "values": "${vars.ki_werte}", "seed": 42, "resultKey": "plan" }\n```',
      },
    ],
    tips: [
      'Erst `greedy` versuchen: Es ist auf jedes Modell anwendbar und zeigt in Sekunden, ob die Werte stimmen.',
      '`explanation.bottlenecks` nennt die ausgelasteten Grenzen — die Antwort auf „warum nicht mehr?".',
      'Bei `status: "infeasible"` steht in `explanation.violated`, welche Bedingung nicht erfüllbar war — mit `onInfeasible: "explain"` zusätzlich in `explanation.relaxation`, um wie viel sie nachgeben müsste („M2 bräuchte sechs Stunden mehr").',
      'Der Seed gehört ins Ergebnis: Gleicher Seed und gleiche Werte liefern dieselbe Lösung — sonst wäre „nachrechnen" nicht möglich.',
      'Auch die Verfahren, die als Auftrag laufen (`milp`, `cp_sat`), stehen zur Auswahl — im Workflow, der warten kann.',
    ],
    details: [
      {
        title: 'Ketten: mehrere Läufe, die aufeinander aufbauen',
        body: 'Ein zweiter `solve`-Schritt kann von einem ersten erben — der Ablauf bleibt der gewöhnliche Workflow, nur die **Vererbungsart** wird benannt.\n\n**`lexicographic`** ist der häufigste Fall: „Maximiere den Deckungsbeitrag, dann minimiere die Wege — bei mindestens 98 % des Deckungsbeitrags." Stufe 1 maximiert, Stufe 2 minimiert etwas anderes und erbt den Zielwert als Schranke.\n\n```jsonc\n// Stufe 2 nach einem Schritt mit resultKey "stufe1":\n{\n  "model": "touren",\n  "inherit": { "from": "${vars.stufe1}", "mode": "lexicographic", "tolerance": 0.98 },\n  "resultKey": "final"\n}\n```\n\n**`warmstart`** ist der billigste Gewinn: Die Lösung der Vorstufe wird zum Startpunkt, festgelegt ist nichts. **`fix`** nagelt sie fest — für Stufenpläne, in denen Stufe 1 den Rahmen setzt (die Schichten) und Stufe 2 darin verteilt (die Aufgaben).\n\nStammt das Vorergebnis aus einem **anderen** Modell, bricht der Schritt ab, statt Zahlen auf Variablen zu legen, zu denen sie nicht gehören.',
      },
      {
        title: 'Die Korrekturschleife: KI liefert Werte, der Schritt sagt was fehlt',
        body: 'Ein Sprachmodell trifft die Form eines JSON-Objekts nicht immer beim ersten Versuch. Mit `failOnInvalidValues: false` kippt der Schritt deshalb nicht, sondern liefert `metrics.status: "invalid_values"` und in `issues` je Befund einen Pfad (`items[3].cost`), einen Code und den betroffenen Namen. Ein `condition`-Schritt verzweigt darauf, ein zweiter `ai_generate` bekommt die Befunde in seinen Prompt, und der `solve` läuft erneut.\n\nDen Prompt selbst muss niemand schreiben: Er steht unter dem Schritt und in der Modell-Werkstatt, **erzeugt** aus der gespeicherten Struktur. Damit kann er nicht veralten — und er beschreibt ausschließlich die Parameter, nie die Restriktionen.',
      },
    ],
    related: ['js_transform – rechnen ohne Optimierung', 'aggregate – auswerten, was war'],
  },

  js_transform: {
    label: 'Rechenvorschrift (Sandbox)',
    summary:
      'Führt eine **gespeicherte** Rechenvorschrift einer App in der QuickJS-Sandbox aus (ADR 0068).',
    overview:
      'Für Umformungen, die die deklarativen `transform`-Operationen nicht abdecken. Der Code kommt aus der App (*Bausteine → Rechenvorschriften*), nicht aus dem Schritt: Läge er im Schritt, reiste LLM-erzeugter Code bei jedem Lauf mit — angreifbar und über die Zeit nicht reproduzierbar. `${vars.resultKey}` erhält `{ ok, value, error, durationMs, codeHash }`.',
    paramsNote: note,
    params: [
      {
        key: 'targetAppId',
        type: 'number',
        required: true,
        default: '',
        desc: 'App, der die Vorschrift gehört.',
      },
      {
        key: 'fn',
        type: 'string',
        required: true,
        default: '',
        desc: 'Name der gespeicherten Vorschrift.',
      },
      {
        key: 'input',
        type: 'string',
        required: false,
        default: '{}',
        desc: 'Token-Template der Eingabe.',
      },
      {
        key: 'failOnError',
        type: 'boolean',
        required: false,
        default: 'true',
        desc: '`false`: der Lauf geht weiter, der Status steht in `.ok`.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Ergebnis-Objekt.',
      },
    ],
    examples: [
      {
        title: 'Beträge normalisieren',
        body: '```json\n{ "type": "js_transform", "targetAppId": 3, "fn": "normalisiere_betraege", "input": "${vars.zeilen}", "resultKey": "sauber" }\n```',
      },
    ],
    tips: [
      'Kein Zugriff auf Netz, Dateisystem, Uhr oder Zufall — die Vorschrift ist rein und damit wiederholbar.',
      'Erst `transform` versuchen: Was deklarativ geht, braucht keinen Code und keine Prüfung.',
    ],
    related: ['transform – deklarativ umformen', 'remote_call – außerhalb des Prozesses'],
  },

  parse_file: {
    label: 'Datei lesen',
    summary:
      'Liest eine Datei über die Parser-Registry zu **Zeilen** unter `${vars.resultKey}` — ohne zu schreiben.',
    overview:
      'Der Schritt, mit dem ein zeit- oder ereignisgesteuerter Import ohne Umweg über eine Aktion beginnt: Ein Eingangskanal legt die Datei als Ressource ab und löst `resource:uploaded` aus, dieser Schritt macht Zeilen daraus. Quelle ist `sourceKey` (Text, base64 oder das `{ base64 }`-Objekt aus `load_resource`) **oder** `resourceId` — dann wird `targetAppId` gebraucht, denn die Ressource gehört einer App. `options` reicht die Einstellungen des Formats durch.',
    paramsNote: note,
    params: [
      {
        key: 'format',
        type: 'string',
        required: true,
        default: '',
        desc: 'Parser-Schlüssel (`csv`, `json`, `xlsx`).',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable mit dem Inhalt (Alternative zu `resourceId`).',
      },
      {
        key: 'targetAppId',
        type: 'number',
        required: false,
        default: '',
        desc: 'App der Ressource — nur bei `resourceId`.',
      },
      {
        key: 'resourceId',
        type: 'string',
        required: false,
        default: '',
        desc: 'Gespeicherte Ressource (token-aufgelöst).',
      },
      {
        key: 'options',
        type: 'object',
        required: false,
        default: '',
        desc: 'Einstellungen des Formats (z. B. `{ "sheet": "Bestand" }`).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Zeilen-Array.',
      },
    ],
    examples: [
      {
        title: 'Angehängte Tabelle aus dem Postfach lesen',
        body: '```json\n{ "type": "parse_file", "format": "xlsx", "targetAppId": 3, "resourceId": "${vars.resourceId}", "resultKey": "zeilen" }\n```',
      },
    ],
    tips: [
      'Der Trigger `resource:uploaded` liefert `resourceId` und `mimeType` — ein Filter darauf trennt Tabellen von Belegen.',
    ],
    related: ['load_resource – Bytes', 'transform – Zeilen umformen', 'http_request – übergeben'],
  },

  html_extract: {
    label: 'Webseite auslesen',
    summary: 'Liest eine HTML-Seite über Selektoren zu **Zeilen** — deklarativ, ohne Browser.',
    overview:
      'Der überwiegende Teil dessen, wofür man nach Browser-Automatisierung ruft, ist eine statische Seite hinter einem Link: eine Preisliste, ein Verzeichnis, eine Ergebnistabelle. `rowSelector` benennt die sich wiederholende Einheit (leer ⇒ eine Zeile aus dem ganzen Dokument), `fields` bildet Feldnamen auf Selektoren ab. Ein Selektor liest den **Text** (`td.name`), ein **Attribut** (`td.name a@href`) oder ein Attribut der Zeile selbst (`@data-id`). Adress-Attribute werden gegen `baseUrl` absolut gemacht. **Die Seite holt der Schritt nicht selbst** — davor gehört `http_request` (Header, Auth, SSRF-Schutz, Größengrenze).',
    paramsNote: note,
    params: [
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit dem HTML (Punkt-Pfade erlaubt, z. B. `antwort.body`).',
      },
      {
        key: 'rowSelector',
        type: 'string',
        required: false,
        default: '',
        desc: 'Die sich wiederholende Einheit; leer ⇒ eine Zeile.',
      },
      {
        key: 'fields',
        type: 'object',
        required: true,
        default: '',
        desc: 'Feldname → Selektor (`sel` · `sel@attr` · `@attr`).',
      },
      {
        key: 'baseUrl',
        type: 'string',
        required: false,
        default: '',
        desc: 'Basis für relative Adressen (token-aufgelöst).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Zeilen-Array.',
      },
    ],
    examples: [
      {
        title: 'Preisliste einer Seite auslesen',
        body: '```json\n{ "type": "html_extract", "sourceKey": "antwort.body", "rowSelector": "table tbody tr", "fields": { "name": "td.name", "link": "td.name a@href", "preis": "td.preis" }, "baseUrl": "${vars.seiteUrl}", "resultKey": "artikel" }\n```',
      },
    ],
    tips: [
      'Ein fehlendes Element ergibt `null`, kein leeres Feld — der Unterschied zwischen „nicht da" und „leer" bleibt erhalten.',
      'Skript- und Style-Inhalte fließen **nicht** in den Text ein.',
      'Seiten, die ihren Inhalt erst per JavaScript aufbauen oder eine Anmeldung verlangen, erreicht dieser Schritt nicht — dafür ist ein echter Browser nötig, und der gehört außerhalb des Backend-Prozesses.',
    ],
    related: ['http_request – Seite holen', 'transform – Zeilen umformen'],
  },

  ocr_extract: {
    label: 'OCR-Text (Scan)',
    summary: 'Zieht reinen Text aus einem Dokument einer (Ziel-)App (OCR / PDF-Textebene).',
    overview:
      'Quelle ist `resourceId` (in `targetAppId`) **oder** `sourceKey` (base64) + `mimeType`. `languages` setzt die OCR-Sprachen.',
    paramsNote: note,
    params: [
      { key: 'targetAppId', type: 'number', required: true, default: '', desc: 'App-Kontext.' },
      { key: 'resourceId', type: 'string', required: false, default: '', desc: 'Ressourcen-ID.' },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'base64-Bytes (Alternative).',
      },
      {
        key: 'mimeType',
        type: 'string',
        required: false,
        default: '',
        desc: 'MIME-Typ bei `sourceKey`.',
      },
      { key: 'languages', type: 'string[]', required: false, default: '', desc: 'OCR-Sprachen.' },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für den Text.',
      },
    ],
    examples: [
      {
        title: 'Scan lesen',
        body: '```json\n{ "type": "ocr_extract", "targetAppId": 3, "resourceId": "${vars.id}", "resultKey": "text" }\n```',
      },
    ],
    related: [
      'e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten',
      'ai_vision_extract – Felder',
      'load_resource – Bytes',
    ],
  },

  ai_vision_extract: {
    label: 'KI-Vision-Extrahieren (Scan)',
    summary: 'Zieht strukturierte Felder direkt aus einem (Scan-)Dokument einer (Ziel-)App.',
    overview:
      'Vision-Modell liefert die in `schema` beschriebenen Felder (auch aus Scan-PDFs). `prompt` als optionale Zusatz-Anweisung.',
    paramsNote: note,
    params: [
      { key: 'targetAppId', type: 'number', required: true, default: '', desc: 'App-Kontext.' },
      { key: 'resourceId', type: 'string', required: false, default: '', desc: 'Ressourcen-ID.' },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'base64-Bytes (Alternative).',
      },
      {
        key: 'mimeType',
        type: 'string',
        required: false,
        default: '',
        desc: 'MIME-Typ bei `sourceKey`.',
      },
      {
        key: 'schema',
        type: 'Objekt<string>',
        required: true,
        default: '',
        desc: 'Feld → Typ-Hinweis.',
      },
      {
        key: 'prompt',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionale Zusatz-Anweisung.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für die Felder.',
      },
      { key: 'model', type: 'string', required: false, default: '', desc: 'Vision-Modell.' },
    ],
    examples: [
      {
        title: 'Rechnung auslesen',
        body: '```json\n{ "type": "ai_vision_extract", "targetAppId": 3, "resourceId": "${vars.id}", "schema": { "betrag": "number" }, "resultKey": "felder" }\n```',
      },
    ],
    related: [
      'e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten',
      'ocr_extract – nur Text',
      'upsert_record – speichern',
    ],
  },
};
