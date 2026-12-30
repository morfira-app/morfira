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
 * Help content for the action steps (action engine, phase 8). Parameters from the Zod schemas in
 * packages/zod-schemas/src/action.ts (discriminated union actionStepSchema). All action steps
 * run in ONE transaction (ADR 0013); values are `${token}`-resolved, results land under
 * `${vars.resultKey}`.
 */
const note = STEP_COMMON_NOTE;

export const ACTION_STEP_SPECS: Record<string, HelpSpec> = {
  query: {
    label: 'Abfrage',
    summary: 'Führt ein parametrisiertes SELECT aus; die Zeilen landen unter `${vars.resultKey}`.',
    overview:
      'Liest Daten in den Lauf. Die `query` ist read-only und token-aufgelöst (Platzhalter werden als gebundene Parameter eingesetzt, nicht string-konkateniert). Ohne `connectorId` läuft sie auf der Plattform-DB, sonst über eine externe Datenquelle (Connector).',
    paramsNote: note,
    params: [
      {
        key: 'query',
        type: 'string',
        required: true,
        default: '',
        desc: 'SELECT-SQL (read-only, token-aufgelöst → gebundene Parameter).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variablenname, unter dem das Zeilen-Array abgelegt wird.',
      },
      {
        key: 'connectorId',
        type: 'number',
        required: false,
        default: '',
        desc: 'Externe Datenquelle; leer ⇒ lokaler Pool.',
      },
    ],
    examples: [
      {
        title: 'Offene Posten lesen',
        body: '```json\n{ "type": "query", "query": "SELECT * FROM rechnungen WHERE status = ${vars.status}", "resultKey": "offene" }\n```',
      },
    ],
    tips: [
      'Nur SELECT — für Schreibzugriffe `write` oder `upsert_record` nutzen.',
      'Niemals Werte in den SQL-String einsetzen; immer `${…}`-Token verwenden (injektionssicher).',
      "Ein Platzhalter mitten in einem Text in Anführungszeichen wird **nicht** ersetzt, und der Schritt bricht ab — verketten: `'%' || ${params.suche} || '%'`. Füllt der Platzhalter die Anführungszeichen ganz aus, ist das in Ordnung.",
      '„Probleme“ im Editor und `check_app` lassen die Datenbank das SQL von `query` und `write` lesen, **ohne es auszuführen**: Unbekannte Spalten, unbekannte Funktionen und unpassende Typen stehen dort, bevor jemand den Knopf drückt (ADR 0641). Ob ein Wert zur Laufzeit passt, zeigt erst der Testlauf.',
    ],
    related: [
      'write – schreibende SQL',
      'query_records – App-Record-Store lesen',
      'transform – Ergebnis umformen',
    ],
  },

  write: {
    label: 'Schreiben',
    summary:
      'Führt ein INSERT/UPDATE/DELETE aus; die betroffene Zeilenzahl landet unter `${vars.resultKey}`.',
    overview:
      'Der schreibende SQL-Step. Wie `query` token-aufgelöst und parametrisiert, läuft aber auf dem Transaktions-Client des Laufs — bei einem späteren Fehler wird alles zurückgerollt (Atomarität).',
    paramsNote: note,
    params: [
      {
        key: 'query',
        type: 'string',
        required: true,
        default: '',
        desc: 'INSERT/UPDATE/DELETE (token-aufgelöst, parametrisiert).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionaler Variablenname für die betroffene Zeilenzahl.',
      },
    ],
    examples: [
      {
        title: 'Status setzen',
        body: '```json\n{ "type": "write", "query": "UPDATE rechnungen SET status = \'bezahlt\' WHERE id = ${vars.id}" }\n```',
      },
    ],
    tips: [
      'Für App-eigene Daten besser `upsert_record`/`delete_record` (Record-Store) statt roher SQL.',
      'Der Testlauf führt `write` nicht aus. Ein Fehler im SQL steht deshalb unter „Probleme“ — die Datenbank liest die Anweisung dort, ohne sie auszuführen (siehe `query`).',
    ],
    related: ['query – lesen', 'upsert_record – Record-Store schreiben'],
  },

  upsert_record: {
    label: 'Record speichern',
    summary: 'Legt einen Datensatz im App-Record-Store an oder aktualisiert ihn (Patch-Merge).',
    overview:
      'Der empfohlene Schreibweg in App-eigene Daten. Ohne `recordKey` entsteht ein neuer Datensatz (UUID), mit `recordKey` wird der bestehende per Merge aktualisiert. `data` ist eine Feld→Wert-Map (String-Werte sind token-aufgelöst); alternativ `dataJson` (token-aufgelöster JSON-String; ein Wert in Anführungszeichen bleibt eine Zeichenkette, ein Token an freier Stelle wird nur als vollständiger JSON-Wert übernommen — ein Wert kann so keine weiteren Felder setzen).',
    paramsNote: note,
    params: [
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Ziel-Tabelle im Record-Store.',
      },
      {
        key: 'recordKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Natürlicher Schlüssel; leer ⇒ neuer Datensatz.',
      },
      {
        key: 'data',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Feld→Wert (string/number/boolean/null); Strings sind token-aufgelöst.',
      },
      {
        key: 'dataJson',
        type: 'string',
        required: false,
        default: '',
        desc: 'Alternative zu `data`: token-aufgelöster JSON-String.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Legt den (erzeugten) Schlüssel hier ab.',
      },
    ],
    examples: [
      {
        title: 'Kontakt anlegen/aktualisieren',
        body: '```json\n{\n  "type": "upsert_record",\n  "collection": "kontakte",\n  "recordKey": "${vars.email}",\n  "data": { "name": "${vars.name}", "email": "${vars.email}" }\n}\n```',
      },
    ],
    related: ['delete_record – löschen', 'query_records – lesen', 'import_file – Massen-Import'],
  },

  delete_record: {
    label: 'Record löschen',
    summary: 'Entfernt einen Datensatz aus dem App-Record-Store.',
    overview:
      'Löscht den Record mit dem token-aufgelösten `recordKey` aus der `collection`. Die Anzahl (0/1) kann unter `resultKey` abgelegt werden.',
    paramsNote: note,
    params: [
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Tabelle im Record-Store.',
      },
      {
        key: 'recordKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Schlüssel des zu löschenden Datensatzes (token-aufgelöst).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Anzahl gelöschter Zeilen (0/1).',
      },
    ],
    examples: [
      {
        title: 'Kontakt löschen',
        body: '```json\n{ "type": "delete_record", "collection": "kontakte", "recordKey": "${params.key}" }\n```',
      },
    ],
    related: ['upsert_record – schreiben', 'query_records – lesen'],
  },

  query_records: {
    label: 'Records lesen',
    summary: 'Liest Datensätze aus dem App-Record-Store als Array unter `${vars.resultKey}`.',
    overview:
      'Der lesende Gegenpart zu `upsert_record` — ohne Umweg über eine Seiten-Datenquelle. Optionaler exakter Filter `whereField = whereValue` (token-aufgelöst) und `limit`.',
    paramsNote: note,
    params: [
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Tabelle im Record-Store.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variablenname für das Zeilen-Array.',
      },
      {
        key: 'whereField',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionales Filterfeld.',
      },
      {
        key: 'whereValue',
        type: 'string',
        required: false,
        default: '',
        desc: 'Filterwert (token-aufgelöst).',
      },
      { key: 'limit', type: 'number', required: false, default: '', desc: 'Maximale Zeilenzahl.' },
    ],
    examples: [
      {
        title: 'Aktive Kontakte',
        body: '```json\n{ "type": "query_records", "collection": "kontakte", "whereField": "status", "whereValue": "aktiv", "resultKey": "aktive" }\n```',
      },
    ],
    related: ['query – freie SQL', 'transform – Ergebnis umformen'],
  },

  macro: {
    label: 'Makro',
    summary: 'Führt ein registriertes Makro (`action_step_type_manifest`) mit Parametern aus.',
    overview:
      'Der eine generische Runtime-Step (G7 v2). Referenziert über `macroType` ein Manifest; die token-aufgelösten `params` werden als Lauf-Variablen gesetzt und die Body-Kern-Steps des Manifests linear ausgeführt — codelos, kein eval.',
    paramsNote: note,
    params: [
      {
        key: 'macroType',
        type: 'string',
        required: true,
        default: '',
        desc: 'Schlüssel des Makro-Manifests.',
      },
      {
        key: 'params',
        type: 'Objekt<string>',
        required: false,
        default: '{}',
        desc: 'Parameter (string-typisiert, token-aufgelöst).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionaler Ergebnis-Schlüssel.',
      },
    ],
    examples: [
      {
        title: 'Record-CRUD-Makro',
        body: '```json\n{ "type": "macro", "macroType": "kontakt_anlegen", "params": { "name": "${vars.name}" } }\n```',
      },
    ],
    tips: [
      'Makros werden im Baustein-Katalog (Building Blocks) gepflegt — neue Makro-Typen erscheinen automatisch in der Palette.',
    ],
    related: ['invoke_action – ganze Sub-Aktion aufrufen'],
  },

  condition: {
    label: 'Bedingung',
    summary: 'Vergleicht zwei token-aufgelöste Werte; bei `false` Lauf stoppen oder fortsetzen.',
    overview:
      'Verzweigt den Lauf. `left`/`right` werden token-aufgelöst und mit `operator` verglichen. Über die `true`/`false`-Kanten im Flow geht es weiter; `onFalse` bestimmt das Verhalten ohne Verzweigungskante.',
    paramsNote: note,
    params: [
      {
        key: 'left',
        type: 'string',
        required: true,
        default: '',
        desc: 'Linker Vergleichswert (token-aufgelöst).',
      },
      {
        key: 'operator',
        type: 'Auswahl',
        required: true,
        default: '',
        desc: '`==` `!=` `>` `<` `>=` `<=` `empty` `not_empty`.',
      },
      {
        key: 'right',
        type: 'string',
        required: false,
        default: '',
        desc: 'Rechter Vergleichswert (bei `empty`/`not_empty` leer).',
      },
      {
        key: 'onFalse',
        type: 'Auswahl',
        required: false,
        default: 'stop',
        desc: '`stop` = Lauf beenden · `continue` = weiterlaufen.',
      },
    ],
    examples: [
      {
        title: 'Nur wenn Betrag > 0',
        body: '```json\n{ "type": "condition", "left": "${vars.betrag}", "operator": ">", "right": "0" }\n```',
      },
    ],
    related: ['switch – mehrfache Verzweigung', 'validate – Regelprüfung über Zeilen'],
  },

  set_variable: {
    label: 'Variable setzen',
    summary:
      'Setzt eine Lauf-Variable `${vars.key}` — aus einem token-aufgelösten Text oder, mit einem einzelnen Platzhalter, aus einem ganzen Datensatz oder einer Liste.',
    overview:
      'Legt Zwischenergebnisse oder zusammengesetzte Werte als Variable ab, die folgende Schritte über `${vars.key}` nutzen.',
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
        title: 'Anzeigename bauen',
        body: '```json\n{ "type": "set_variable", "key": "anzeige", "value": "${vars.vorname} ${vars.nachname}" }\n```',
      },
      {
        title: 'Liste weiterreichen',
        body: '```json\n{ "type": "set_variable", "key": "zeilen", "value": "${vars.antwort.body.items}" }\n```\n\nDie Liste liegt danach unter `${vars.zeilen}` — zum Beispiel als Quelle einer Schleife. Zusammen mit anderem Text (`"Treffer: ${vars.antwort.body.items}"`) bleibt der Wert Text.',
      },
    ],
    related: ['transform – Zeilen umformen'],
  },

  emit_event: {
    label: 'Event senden',
    summary: 'Sammelt ein Event, das nach erfolgreichem Lauf auf den Event-Bus gespielt wird.',
    overview:
      'Stößt Folge-Logik an (z. B. einen Workflow, der auf das Event hört, oder UI-Regeln mit Trigger „Event empfangen"). Das Event wird erst nach erfolgreichem Commit der Aktion ausgelöst. Ohne `broadcast` erreicht es nur die Seite des Auslösers (Antwort-Replay); **mit `broadcast`** wird es per SSE an die offenen Seiten **aller** Nutzer mit Zugriff auf die App zugestellt — auch an den Auslöser (statt des Replays, nie doppelt).',
    paramsNote: note,
    params: [
      {
        key: 'eventName',
        type: 'string',
        required: true,
        default: '',
        desc: 'Name des Events (z. B. `rechnung:erstellt`).',
      },
      {
        key: 'payload',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Beliebige Nutzdaten (JSON).',
      },
      {
        key: 'broadcast',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Zustellung per SSE an alle verbundenen Nutzer mit App-Zugriff (RBAC-gescoped) statt nur an den Auslöser.',
      },
    ],
    examples: [
      {
        title: 'Folge-Workflow auslösen',
        body: '```json\n{ "type": "emit_event", "eventName": "rechnung:erstellt", "payload": { "id": "${vars.id}" } }\n```',
      },
      {
        title: 'Alle offenen Dashboards aktualisieren',
        body:
          'Jeder berechtigte Betrachter erhält das Event; eine UI-Regel mit Trigger „Event empfangen" (`bestellung:freigegeben`) lädt dort z. B. die Tabelle neu:\n\n' +
          '```json\n{ "type": "emit_event", "eventName": "bestellung:freigegeben", "payload": { "id": "${vars.id}" }, "broadcast": true }\n```',
      },
    ],
    related: ['notify – Benachrichtigung an Nutzer', 'invoke_action – direkte Verkettung'],
  },

  delay: {
    label: 'Warten',
    summary: 'Wartet (abbrechbar) eine Anzahl Millisekunden.',
    overview: 'Pausiert den Lauf. Maximal 60.000 ms (60 s) in einer Aktion.',
    paramsNote: note,
    params: [
      {
        key: 'ms',
        type: 'number',
        required: true,
        default: '',
        desc: 'Wartezeit in Millisekunden (0–60000).',
      },
    ],
    examples: [
      { title: '2 Sekunden warten', body: '```json\n{ "type": "delay", "ms": 2000 }\n```' },
    ],
    related: ['Workflow-`delay` – längere Wartezeiten (bis 300 s)'],
  },

  notify: {
    label: 'Benachrichtigen',
    summary: 'Persistiert eine Benachrichtigung und pusht sie nach Commit per SSE.',
    overview:
      'Informiert einen Nutzer in der App (Glocke + Echtzeit-Push). Standard-Empfänger ist der auslösende Nutzer; `recipient` (token-aufgelöst) adressiert andere.',
    paramsNote: note,
    params: [
      {
        key: 'level',
        type: 'Auswahl',
        required: false,
        default: 'info',
        desc: '`info` · `success` · `warning` · `error`.',
      },
      {
        key: 'title',
        type: 'string',
        required: true,
        default: '',
        desc: 'Titel der Benachrichtigung.',
      },
      { key: 'body', type: 'string', required: false, default: '', desc: 'Optionaler Text.' },
      {
        key: 'recipient',
        type: 'string',
        required: false,
        default: '${user.USERNAME}',
        desc: 'Empfänger (token-aufgelöst).',
      },
    ],
    examples: [
      {
        title: 'Erfolg melden',
        body: '```json\n{ "type": "notify", "level": "success", "title": "Rechnung gespeichert" }\n```',
      },
    ],
    related: ['send_email – E-Mail statt In-App', 'emit_event – Folge-Logik'],
  },

  reject: {
    label: 'Abweisen',
    summary:
      'Beendet den Lauf fachlich mit einer Meldung an die Nutzerin — alles wird zurückgerollt, Formular und Knopf zeigen die Meldung und behalten die Eingaben.',
    overview:
      'Der Weg, mit dem eine Aktion „nein" sagt: hinter eine `condition` gesetzt, prüft der Ablauf eine Regel (Grenzwert überschritten, Status passt nicht, Entwurf schon vorhanden) und weist ab. Der Lauf endet mit `status: "rejected"` — **kein** Fehler im Monitoring, kein roter „Aktion fehlgeschlagen"-Toast, sondern die Meldung selbst als Hinweis. Ein `record-form` zeigt sie unter dem Knopf und leert die Felder nicht. `onError` greift nicht (eine Absage zu wiederholen oder zu überspringen hebt die Regel auf); ein `try`-Schritt fängt sie wie jeden Fehler einer Unteraktion. **Nie** einen Abbruch über einen absichtlich fehlerhaften SQL-Ausdruck bauen (`SELECT \'…\'::int`) — die Nutzerin liest dann „invalid input syntax for type integer".',
    paramsNote: note,
    params: [
      {
        key: 'message',
        type: 'string',
        required: true,
        default: '',
        desc: 'Meldung an die Nutzerin (token-aufgelöst, z. B. `Über ${vars.grenze.0.max} °C: bitte eine Maßnahme eintragen.`).',
      },
      {
        key: 'field',
        type: 'string',
        required: false,
        default: '',
        desc: 'Formularfeld, zu dem die Meldung gehört (Feldname).',
      },
    ],
    examples: [
      {
        title: 'Prüfen → abweisen (Statuskette)',
        body: '```json\n{ "type": "condition", "left": "${vars.mangel.0.status}", "operator": "!=", "right": "behoben", "then": [ { "type": "reject", "message": "Abnehmen geht erst, wenn die Firma den Mangel als behoben gemeldet hat." } ], "else": [ { "type": "upsert_record", "collection": "maengel", "recordKey": "${params.recordKey}", "data": { "status": "abgenommen" } } ] }\n```',
      },
      {
        title: 'Pflichtangabe abhängig von einem Wert',
        body: '```json\n{ "type": "condition", "left": "${params.massnahme}", "operator": "empty", "then": [ { "type": "reject", "message": "Über dem Grenzwert: Bitte eine Maßnahme eintragen.", "field": "massnahme" } ] }\n```',
      },
    ],
    related: [
      'condition – die Regel davor',
      'validate – Zeilen prüfen, ohne abzubrechen',
      'try – Absage einer Unteraktion abfangen',
    ],
  },

  http_request: {
    label: 'HTTP-Request',
    summary:
      'Ausgehender HTTP-Call (token-aufgelöst, SSRF-geschützt); Antwort als Hülle `{ status, ok, headers, body }` → `${vars.resultKey}` — das JSON der Gegenstelle liegt unter `.body`.',
    overview:
      'Ruft eine externe API. URL/Header/Body sind token-aufgelöst. Optional `multipart` für Datei-Uploads (eine Datei + Felder). Mit `expectOk` scheitert der Step bei 4xx/5xx, statt den Fehler zu verschlucken.',
    paramsNote: note,
    params: [
      {
        key: 'method',
        type: 'Auswahl',
        required: false,
        default: 'GET',
        desc: '`GET` `POST` `PUT` `PATCH` `DELETE`.',
      },
      {
        key: 'url',
        type: 'string',
        required: true,
        default: '',
        desc: 'Ziel-URL (token-aufgelöst, SSRF-geprüft).',
      },
      {
        key: 'headers',
        type: 'Objekt<string>',
        required: false,
        default: '',
        desc: 'HTTP-Header.',
      },
      {
        key: 'body',
        type: 'string',
        required: false,
        default: '',
        desc: 'Request-Body als **String** (Token textuell ersetzt). Für JSON mit freien Textwerten `bodyJson` bevorzugen.',
      },
      {
        key: 'bodyJson',
        type: 'Objekt',
        required: false,
        default: '',
        desc: '**Strukturierter JSON-Body**: String-Blätter (auch Schlüssel) werden token-aufgelöst und dann sicher `JSON.stringify`-t — Anführungszeichen/Zeilenumbrüche im Wert brechen den Body nicht (anders als `body`). Zahlen/Booleans bleiben literal. Setzt `body` außer Kraft; Content-Type json. Zwei Sonderformen als Wert: `{"$fromJson": "${params.x}"}` setzt den Text als JSON-Struktur ein, `{"$ifSet": "${params.x}"}` als Text — beide lassen den Schlüssel **weg**, wenn der Wert leer ist oder fehlt.',
      },
      {
        key: 'multipart',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Datei-Upload `{ fileField, filename, fileContent, fields? }` statt `body`.',
      },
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
        desc: 'Antwort hier ablegen — als Hülle: `${vars.<key>.status}`, `.ok`, `.headers` und das JSON der Gegenstelle unter `.body` (z. B. `${vars.<key>.body.items.0.title}`). Ein Pfad ohne `.body` findet nie etwas.',
      },
      {
        key: 'expectOk',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Bei 4xx/5xx scheitern (Fehler sichtbar machen).',
      },
    ],
    examples: [
      {
        title: 'Ein verlinktes PDF holen und lesen',
        body: '```json\n{ "type": "http_request", "method": "GET", "url": "${vars.belegUrl}", "responseAs": "base64", "resultKey": "antwort" }\n```',
      },
      {
        title: 'Webhook posten',
        body: '```json\n{ "type": "http_request", "method": "POST", "url": "https://api.example/hook", "headers": { "Content-Type": "application/json" }, "body": "{\\"id\\": ${vars.id}}", "expectOk": true }\n```',
      },
    ],
    tips: [
      'Mit `paginate` holt der Schritt **alle** Seiten und legt die Elemente als ein Zeilen-Array ab. Wird `maxPages` erreicht, **scheitert** er — ein Lauf, der stillschweigend nur die ersten 2.000 von 5.000 Datensätzen übergibt, ist schlimmer als einer, der abbricht.',
      'Microsoft Graph und OData nennen die nächste Seite als Adresse im Body: `paginate: { "mode": "nextUrl", "itemsPath": "value", "nextPath": "@odata.nextLink", "maxPages": 50 }`. Ein Schlüssel mit Punkt wird wörtlich gefunden. Bei `link` und `nextUrl` diktiert die Gegenstelle die Adresse — sie muss auf dem **Ursprung der ersten Anfrage** bleiben, sonst bricht der Schritt ab, damit die Anmeldung nicht an einen fremden Host reist. Meldet sich der Connector mit einem Schlüssel als Query-Parameter an (`auth.kind: query`), hängt der Schritt ihn an jede Folgeseite wieder an; nennt die Gegenstelle ihn schon selbst, wird er nicht verdoppelt. Im Probelauf und in jeder Meldung steht der Schlüssel als `***`.',
      'Antwortet die Gegenstelle mit **429** (oder **503** bei GET) und nennt `Retry-After`, wartet der Schritt und wiederholt — höchstens dreimal und insgesamt höchstens 10 Sekunden (eine Aktion hält eine Datenbank-Transaktion offen). Verlangt sie mehr, kommt die Antwort sofort zurück (mit `expectOk` scheitert der Schritt und nennt die verlangte Wartezeit). Ohne `Retry-After` wird nicht wiederholt.',
      'Ein Connector mit **OAuth2 (Client Credentials)** holt seinen Zugriffstoken selbst, hält ihn im Server und erneuert ihn vor Ablauf; vor jeder Seite gilt der aktuelle Token. Lehnt die Schnittstelle einen Token aus dem Speicher mit 401 ab, wird er verworfen und die Anfrage einmal mit frischem wiederholt; lehnt sie auch einen frisch geholten ab, liegt es an Rolle oder Scope — dann wird nicht wiederholt. Im Schritt ist dafür nichts einzustellen. Dasselbe gilt für einen Connector mit **OAuth2 mit verbundenem Konto** (Authorization Code): Er erneuert über das Konto, das ein Admin in der Verwaltung verbunden hat. Ist keins verbunden oder hat der Anbieter die Verbindung beendet, scheitert der Schritt vor jedem Abruf mit `no account is connected` bzw. `must be connected again` — verbinden kann nur ein Mensch im Browser, nie der Schritt.',

      'Über einen **HTTP-Connector** liegen Basis-Adresse, Standard-Kopfzeilen und Anmeldung an **einer** Stelle statt in jedem Schritt — und seine Host-Freigabe (`allowPrivateHosts`) ist der einzige feingranulare Weg zu einer Intranet-Adresse, ohne den globalen Schalter zu ziehen.',
      'Ohne `expectOk` gilt auch eine `500`-Antwort als Erfolg und der Lauf geht weiter.',
      '**Eigener Fehlerzweig für „nicht erreichbar":** `onError: "skip"` setzen und danach `${vars.<resultKey>.ok}` prüfen. Antwortet die Gegenstelle mit Fehlerstatus, ist `ok` `false`; kommt gar keine Antwort (Zeitüberschreitung, DNS, Verbindung abgelehnt), legt der übersprungene Schritt `{ ok: false, error }` ab — `${vars.<resultKey>.error}` nennt Ziel und Grund, z. B. „musicbrainz.org nicht erreichbar: Zeitüberschreitung beim Verbindungsaufbau (ETIMEDOUT)". Mit `onError: "abort"` (Vorgabe) bricht der Lauf bei einem Netzfehler ab und der Fehlerzweig wird nie erreicht.',

      'Mit `responseAs: "base64"` kommt die Antwort als `{ base64, mimeType, filename }` unter `${vars.<resultKey>}.body` — dieselbe Gestalt wie bei `load_resource`. Ein nachgeschaltetes `parse_file`/`ocr_extract`/`ai_vision_extract` liest sie direkt über den Pfad `<resultKey>.body`.',
      'Geheimnisse nicht im Klartext — über `${app.KEY}`/Secrets referenzieren.',
    ],
    related: ['send_email – E-Mail', 'save_resource – Antwort als Datei sichern'],
  },

  connector_call: connectorCallSpec('action'),

  send_email: {
    label: 'E-Mail senden',
    summary:
      'Versendet eine E-Mail über den (env-gegateten) SMTP-Transport — auf Wunsch mit Anhängen.',
    overview:
      'Alle Felder sind token-aufgelöst. `html: true` interpretiert den Body als HTML, sonst als Plaintext; im HTML-Modus werden eingesetzte Token-Werte maskiert — sie erscheinen als Text, nie als Markup. Erfordert eine konfigurierte SMTP-Verbindung; der Server meldet sich mit Passwort oder per OAuth2 (`XOAUTH2`, etwa für Microsoft 365) an — das stellt der Betreiber ein, nicht der Schritt. Mit OAuth2 geht der Token nur über TLS hinaus, und ohne Anmeldung wird nicht gesendet. Scheitert schon der Token-Abruf, beginnt die Meldung mit `send_email: SMTP OAuth2 —`; lehnt der Mail-Server die Anmeldung ab, mit `SMTP login rejected`; kommt sie gar nicht zustande (kein TLS, kein `AUTH XOAUTH2` am Server), mit `SMTP sign-in not possible`; kommt schon die Verbindung nicht zustande (Zertifikat nicht vertraut, Server nicht erreichbar — bei jeder Anmeldeart), mit `SMTP connection to … failed`.\n\n**Anhänge** (`attachments`, höchstens 10, zusammen bis 20 MB) kommen aus drei Quellen: `artifact` ist ein Export **dieses Laufs** (`render_report`, `pdf_export`, `excel_export`; ohne `artifactIndex` der zuletzt erzeugte), `resource` eine gespeicherte Datei der App (`resourceId`, token-aufgelöst — etwa aus `save_resource` oder dem Eingang), `var` eine Datei-Hülle `{ base64, mimeType, filename }` aus den Variablen (`load_resource`, `http_request` mit `responseAs: base64`). `filename` je Anhang überschreibt den Namen der Quelle. Fehlt eine Quelle, scheitert der Schritt mit Meldung — es geht keine Mail ohne den Anhang hinaus. Der Probelauf liest die Anhänge, versendet aber nicht.\n\n**Versandnachweis:** `resultKey` erhält `{ messageId, to, sentAt, attachments }` — zum Ablegen am Datensatz (etwa bei einer Rechnung: wann ging sie an wen). Auch der Probelauf liefert ihn, mit der Nachrichten-ID `<probelauf@morfira.invalid>` — so lässt sich das Ablegen am Datensatz mitprüfen.',
    paramsNote: note,
    params: [
      {
        key: 'to',
        type: 'string',
        required: true,
        default: '',
        desc: 'Empfänger (token-aufgelöst).',
      },
      { key: 'subject', type: 'string', required: true, default: '', desc: 'Betreff.' },
      {
        key: 'body',
        type: 'string',
        required: true,
        default: '',
        desc: 'Inhalt (Text oder HTML).',
      },
      {
        key: 'html',
        type: 'boolean',
        required: false,
        default: 'false',
        desc: 'Body als HTML interpretieren.',
      },
      {
        key: 'attachments',
        type: 'object',
        required: false,
        default: '',
        desc: 'Liste von `{ source: "artifact" | "resource" | "var", artifactIndex?, resourceId?, sourceKey?, filename? }`.',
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
        title: 'Bestätigung',
        body: '```json\n{ "type": "send_email", "to": "${vars.email}", "subject": "Eingang bestätigt", "body": "Danke, ${vars.name}!" }\n```',
      },
      {
        title: 'Rechnung als PDF versenden',
        body: 'Nach einem `render_report`-Schritt; der Nachweis landet in `${vars.versand}`:\n\n```json\n{ "type": "send_email", "to": "${vars.kunde.email}", "subject": "Rechnung ${vars.nr}", "body": "Guten Tag, anbei Ihre Rechnung.", "attachments": [{ "source": "artifact", "filename": "Rechnung-${vars.nr}.pdf" }], "resultKey": "versand" }\n```',
      },
    ],
    related: [
      'notify – In-App-Benachrichtigung',
      'render_report – PDF als Anhang erzeugen',
      'save_resource – Datei dauerhaft ablegen',
    ],
  },

  excel_export: {
    label: 'Excel-Export',
    summary: 'Serialisiert ein Zeilen-Array aus `${vars.sourceKey}` als .xlsx-Download.',
    overview:
      'Erzeugt ein Download-Artefakt im Lauf. Quelle ist ein Zeilen-Array (z. B. aus `query`). Mit `save_resource` lässt sich das Artefakt zusätzlich dauerhaft ablegen.',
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
        key: 'filename',
        type: 'string',
        required: false,
        default: 'export.xlsx',
        desc: 'Dateiname.',
      },
      {
        key: 'sheetName',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionaler Tabellenblatt-Name.',
      },
    ],
    examples: [
      {
        title: 'Offene Posten exportieren',
        body: '```json\n{ "type": "excel_export", "sourceKey": "offene", "filename": "offene-posten.xlsx" }\n```',
      },
    ],
    related: [
      'pdf_export – PDF-Tabelle',
      'render_report – formatiertes PDF',
      'save_resource – dauerhaft speichern',
    ],
  },

  pdf_export: {
    label: 'PDF-Export',
    summary: 'Serialisiert ein Zeilen-Array aus `${vars.sourceKey}` als .pdf-Tabelle.',
    overview:
      'Schnelle, einfache PDF-Tabelle (kein Layout-Editor). Für gestaltete Dokumente `render_report` nutzen. Die Schrift (Liberation Sans) ist eingebettet: €, typografische Anführungszeichen und Namen wie „Łukasz“ oder „Şükrü“ erscheinen, wie sie sind. Eine Zeile endet nach 120 Zeichen.',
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
        key: 'filename',
        type: 'string',
        required: false,
        default: 'export.pdf',
        desc: 'Dateiname.',
      },
      {
        key: 'title',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionaler Titel über der Tabelle.',
      },
    ],
    examples: [
      {
        title: 'Liste als PDF',
        body: '```json\n{ "type": "pdf_export", "sourceKey": "offene", "title": "Offene Posten" }\n```',
      },
    ],
    related: ['excel_export – Excel', 'render_report – gestaltetes PDF'],
  },

  render_report: {
    label: 'Bericht rendern',
    summary: 'Rendert eine Berichtsvorlage der App zu einem PDF-Download-Artefakt.',
    overview:
      'Verwendet eine im Berichts-Editor gestaltete Vorlage (`reportId`). Die Vorlagen-Datenquellen werden beim Rendern aufgelöst; Action-Variablen stehen als `${vars.*}` zur Verfügung.\n\nDie Schrift (Liberation Sans, alle vier Schnitte) ist eingebettet: Der Bericht taugt so als lesbarer Teil einer **ZUGFeRD-Rechnung** — `e_invoice` mit `format: "zugferd"` und `pdf: { "source": "artifact" }` direkt danach macht aus ihm ein PDF/A-3 mit eingebetteter XML.',
    paramsNote: note,
    params: [
      {
        key: 'reportId',
        type: 'number',
        required: true,
        default: '',
        desc: 'ID der Berichtsvorlage.',
      },
      {
        key: 'filename',
        type: 'string',
        required: false,
        default: 'report.pdf',
        desc: 'Dateiname des PDFs.',
      },
    ],
    examples: [
      {
        title: 'Rechnung erzeugen',
        body: '```json\n{ "type": "render_report", "reportId": 12, "filename": "rechnung-${vars.nr}.pdf" }\n```',
      },
    ],
    related: [
      'save_resource – PDF dauerhaft ablegen',
      'send_email – PDF versenden',
      'e_invoice – aus dem Bericht eine ZUGFeRD-Rechnung machen',
      'pdf_export – einfache Tabelle',
    ],
  },

  transform: {
    label: 'Transformieren',
    summary: 'Formt ein Zeilen-Array aus `${vars.sourceKey}` deklarativ um → `${vars.resultKey}`.',
    overview:
      'Reine Zeilen-Umformung ohne DB-Roundtrip. `operations` ist eine geordnete Liste: `rename`, `filter`, `select`, `drop`, `sort`, `limit`, `date` (format/add/diff/start_of/end_of; `format`: `iso`, `date`, `de` oder `year` — nur das Jahr, z. B. aus `2001-10-15` oder `2008-07` wird `2001` bzw. `2008`), `compute` (+ − × ÷ über Felder), `join` (Felder aus einem zweiten Zeilen-Satz nachschlagen), `unpivot` (Spalten → Zeilen), `dedupe`, `flatten` (verschachtelte Objekte → Spalten) und `explode` (Array-Feld → Zeilen). Kein Code-Eval. `sourceKey` nimmt auch ein **Einzelobjekt** (= eine Zeile) und versteht Punkt-Pfade (`antwort.body`). Felder dürfen **Pfade** sein (`volumeInfo.title`; eine gleichnamige Spalte hat Vorrang), `explode` auf einem Pfad setzt jedes Element an die Stelle des Arrays; der Vergleichswert von `filter` darf **Tokens** enthalten (`${params.isbn}`).',
    paramsNote: note,
    params: [
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit dem Eingangs-Array.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Ergebnis-Array.',
      },
      {
        key: 'operations',
        type: 'Liste',
        required: false,
        default: '[]',
        desc: 'Geordnete Operationen (rename/filter/select/drop/sort/limit/date/compute/join/unpivot/dedupe/flatten/explode).',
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
        title: 'Filtern, berechnen, sortieren',
        body: '```json\n{\n  "type": "transform", "sourceKey": "rows", "resultKey": "out",\n  "operations": [\n    { "op": "filter", "field": "status", "operator": "==", "value": "offen" },\n    { "op": "compute", "to": "brutto", "operator": "*", "left": "netto", "right": "faktor" },\n    { "op": "sort", "field": "brutto", "dir": "desc" }\n  ]\n}\n```',
      },
    ],
    tips: [
      'Nur das Jahr ins Formular: `{ "op": "date", "field": "volumeInfo.publishedDate", "action": "format", "format": "year", "to": "jahr" }` — danach `${vars.<resultKey>.0.jahr}`.',
      'Nicht gedrehte Spalten bleiben beim `unpivot` als Kontext an jeder Zeile stehen — wer sie loswerden will, setzt ein `drop` davor.',
      '`join` schlägt **einmal** nach und nimmt bei mehreren Treffern den ersten. Eine Verknüpfung, die Zeilen vervielfacht, ist eine andere Operation.',
    ],
    related: ['aggregate – Kennzahlen bilden', 'validate – Regelprüfung'],
  },

  aggregate: {
    label: 'Aggregieren',
    summary:
      'Berechnet Kennzahlen über `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`.',
    overview:
      'Verdichtet Zeilen zu Kennzahlen. `operations` listet Aggregate (`count`, `count_distinct`, `sum`, `avg`, `min`, `max`, `first`, `last`, `collect`); mit `groupBy` je Gruppe eine Zeile.',
    paramsNote: note,
    params: [
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit dem Eingangs-Array.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Ergebnis.',
      },
      {
        key: 'groupBy',
        type: 'string',
        required: false,
        default: '',
        desc: 'Gruppierungsfeld; leer ⇒ eine Gesamt-Zeile.',
      },
      {
        key: 'operations',
        type: 'Liste',
        required: true,
        default: '',
        desc: 'Aggregate `{ op, field?, resultField? }` (mind. 1).',
      },
    ],
    examples: [
      {
        title: 'Umsatz je Kunde',
        body: '```json\n{ "type": "aggregate", "sourceKey": "rows", "resultKey": "summe", "groupBy": "kunde", "operations": [ { "op": "sum", "field": "betrag", "resultField": "umsatz" } ] }\n```',
      },
    ],
    related: ['transform – Zeilen umformen', 'chart-/kpi-Elemente – Ergebnis anzeigen'],
  },

  switch: {
    label: 'Switch',
    summary: 'Mehrfache Verzweigung anhand eines token-aufgelösten Werts (N benannte Ausgänge).',
    overview:
      'Verzweigt anhand von `field`. Jeder `case` (`{ value, handle }`) entspricht einer Ausgangskante im Flow; trifft kein Fall, geht es über `defaultHandle` weiter.',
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
        desc: 'Ausgang, wenn kein Fall passt.',
      },
    ],
    examples: [
      {
        title: 'Nach Status verzweigen',
        body: '```json\n{ "type": "switch", "field": "${vars.status}", "cases": [ { "value": "offen", "handle": "a" }, { "value": "bezahlt", "handle": "b" } ] }\n```',
      },
    ],
    related: ['condition – Ja/Nein', 'for_each – über Zeilen iterieren'],
  },

  validate: {
    label: 'Validieren',
    summary:
      'Prüft die Zeilen aus `${vars.sourceKey}` gegen deklarative Regeln → `${vars.resultKey}`.',
    overview:
      'Datenqualitäts-Check ohne Code. `rules` listet Prüfungen (`required`, `min`, `max`, `min_length`, `max_length`, `regex`, `in_list`, `unique`) je Feld; das Ergebnis enthält die gefundenen Verstöße.',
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
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Prüf-Ergebnis.',
      },
      {
        key: 'rules',
        type: 'Liste',
        required: true,
        default: '',
        desc: 'Regeln `{ field, check, value?/pattern?/list?, message? }`.',
      },
    ],
    examples: [
      {
        title: 'Pflichtfelder prüfen',
        body: '```json\n{ "type": "validate", "sourceKey": "rows", "resultKey": "fehler", "rules": [ { "field": "email", "check": "regex", "pattern": ".+@.+" } ] }\n```',
      },
    ],
    related: ['condition – auf das Ergebnis reagieren', 'transform – ungültige Zeilen filtern'],
  },

  ai_classify: {
    label: 'KI-Klassifizieren',
    summary: 'Ordnet jeder Zeile aus `${vars.sourceKey}` eine Kategorie zu → `${vars.resultKey}`.',
    overview:
      'Batch-LLM (tool-los, env-gegatet). Liest den Text aus `textColumn`, ordnet eine der `categories` zu und schreibt sie in `resultColumn`.',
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
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Ergebnis.',
      },
      {
        key: 'textColumn',
        type: 'string',
        required: true,
        default: '',
        desc: 'Spalte mit dem zu klassifizierenden Text.',
      },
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
        desc: 'Zielspalte für die Kategorie.',
      },
      {
        key: 'model',
        type: 'string',
        required: false,
        default: '',
        desc: 'Modell aus Cores Registry; leer ⇒ Standardmodell.',
      },
    ],
    examples: [
      {
        title: 'Tickets einordnen',
        body: '```json\n{ "type": "ai_classify", "sourceKey": "tickets", "resultKey": "out", "textColumn": "text", "categories": ["Frage", "Beschwerde", "Lob"] }\n```',
      },
    ],
    related: ['ai_extract – Felder ziehen', 'ai_summarize – zusammenfassen'],
  },

  ai_extract: {
    label: 'KI-Extrahieren',
    summary: 'Zieht strukturierte Felder aus Freitext je Zeile → `${vars.resultKey}`.',
    overview:
      'Liest `textColumn` und extrahiert die in `schema` (Feldname→Typ-Hinweis) beschriebenen Felder je Zeile.',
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
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Ergebnis.',
      },
      {
        key: 'textColumn',
        type: 'string',
        required: true,
        default: '',
        desc: 'Spalte mit dem Freitext.',
      },
      {
        key: 'schema',
        type: 'Objekt<string>',
        required: true,
        default: '',
        desc: 'Feldname → Typ-Hinweis (z. B. `{ betrag: "number" }`).',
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
        title: 'Beträge aus Mails ziehen',
        body: '```json\n{ "type": "ai_extract", "sourceKey": "mails", "resultKey": "out", "textColumn": "body", "schema": { "betrag": "number", "faellig_am": "date" } }\n```',
      },
    ],
    related: ['ai_classify – kategorisieren', 'ai_vision_extract – aus Scans'],
  },

  ai_summarize: {
    label: 'KI-Zusammenfassen',
    summary:
      'Fasst alle Zeilen aus `${vars.sourceKey}` zu einem Text zusammen → `${vars.resultKey}`.',
    overview:
      'Verdichtet ein Zeilen-Array zu einem Fließtext anhand des `promptTemplate`. `maxTokens` begrenzt die Länge.',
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
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für den Text.',
      },
      {
        key: 'promptTemplate',
        type: 'string',
        required: true,
        default: '',
        desc: 'Anweisung an das Modell (token-aufgelöst).',
      },
      {
        key: 'maxTokens',
        type: 'number',
        required: false,
        default: '',
        desc: 'Längenbegrenzung (bis 4096).',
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
        title: 'Wochenbericht',
        body: '```json\n{ "type": "ai_summarize", "sourceKey": "events", "resultKey": "bericht", "promptTemplate": "Fasse die Ereignisse als Bullet-Liste zusammen." }\n```',
      },
    ],
    related: ['ai_generate – freie Generierung', 'aggregate – numerisch verdichten'],
  },

  ai_generate: {
    label: 'KI-Text erzeugen',
    summary: 'Freie LLM-Textgenerierung; die Antwort landet als Text unter `${vars.resultKey}`.',
    overview:
      'Generiert Text aus `prompt` (+ optional `systemPrompt`), beide token-aufgelöst. `temperature` (0–2) steuert die Kreativität.',
    paramsNote: note,
    params: [
      {
        key: 'prompt',
        type: 'string',
        required: true,
        default: '',
        desc: 'Nutzer-Prompt (token-aufgelöst).',
      },
      {
        key: 'systemPrompt',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionale System-Anweisung.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für den erzeugten Text.',
      },
      {
        key: 'maxTokens',
        type: 'number',
        required: false,
        default: '',
        desc: 'Längenbegrenzung (bis 4096).',
      },
      {
        key: 'temperature',
        type: 'number',
        required: false,
        default: '',
        desc: 'Kreativität 0–2.',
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
        title: 'Antwortentwurf',
        body: '```json\n{ "type": "ai_generate", "prompt": "Schreibe eine freundliche Antwort auf: ${vars.frage}", "resultKey": "antwort" }\n```',
      },
    ],
    related: ['ai_summarize – über Zeilen', 'notify/send_email – Ergebnis zustellen'],
  },

  agent: {
    label: 'Agent',
    summary:
      'Ein Agent des Core bearbeitet eine Aufgabe; sein Ergebnis — Text, strukturierte Daten, wartende Freigaben — liegt danach in einer Variable.',
    overview:
      'Startet einen **Agenten aus Morfira Core** mit der Aufgabe aus `question` — zum Beispiel hinter einem Knopf auf einer Seite. Der Agent arbeitet mit seinen Werkzeugen, Unteragenten und seinem Wissen; was er **nach außen** tun will, fragt er als Freigabe an, die in der _Aufsicht_ bei seinem Verantwortlichen erscheint.\n\nDas Ergebnis liegt unter `${vars.<resultKey>}`: `answer` (Text), `data` (Objekt, wenn der Agent ein Ausgabe-Schema hat), `runId`, `approvals` (angefragte Freigaben), `agentPath`, `toolCalls`. Anders als der Workflow-Schritt verzweigt die Aktion nicht — ob etwas wartet, sagt `approvals` (leer = nein); eine Bedingung danach kann darauf prüfen.\n\nDer Lauf geschieht **im Auftrag** dessen, der die Aktion auslöst, steht im Nachweis des Core und zählt gegen das KI-Kontingent. Im Probelauf wird der Agent nicht gestartet.',
    params: [
      { key: 'agent', type: 'string', required: true, desc: 'Name des Agenten im Core.' },
      { key: 'question', type: 'string', required: true, desc: 'Die Aufgabe (token-aufgelöst).' },
      { key: 'resultKey', type: 'string', required: true, desc: 'Variable für das Ergebnis.' },
      {
        key: 'variables',
        type: 'object',
        required: false,
        desc: 'Variablen des Agenten (Werte token-aufgelöst) — nur freigegebene, sonst scheitert der Schritt.',
      },
    ],
    paramsNote: STEP_COMMON_NOTE,
    examples: [
      {
        title: 'Angebot aus dem Datensatz entwerfen',
        body: '```json\n{\n  "type": "agent",\n  "agent": "angebot",\n  "question": "Entwirf ein Angebot für ${record.kunde}: ${record.leistung}.",\n  "resultKey": "entwurf"\n}\n```\n\nEin folgender `upsert_record` schreibt `${vars.entwurf.data.text}` in das Feld „Angebotstext“.',
      },
    ],
    related: [
      'ai_generate – eine Modellantwort ohne Werkzeuge',
      'invoke_action – eine andere Aktion aufrufen',
    ],
  },

  knowledge_check: {
    label: 'Wissen auf Widersprüche prüfen',
    summary:
      'Lässt ein Modell die Abschnittspaare der Wissensbasis prüfen, die Morfira Core als möglichen Widerspruch vorgemerkt hat; das Urteil erscheint im Pflegebericht.',
    overview:
      'Der Prüflauf des inhaltlichen Gärtners. Morfira Core findet die Kandidaten **ohne Modell**: zwei Abschnitte, die sich ähneln und zur selben Sache verschiedene Werte nennen (Betrag, Prozent, Dauer, Maß, Uhrzeit, Menge — keine Daten). Dieser Schritt holt die noch nicht geprüften Paare über den Connector, legt jedes mit dem Text davor und danach einem Modell vor und gibt das Urteil zurück: **kein Widerspruch**, **Widerspruch** oder **veraltet** (mit der veralteten Seite). Core hält es am Inhalt beider Abschnitte fest — ändert jemand einen der beiden Texte, wird das Paar neu geprüft. Der Schritt ändert **nie** eine Notiz. Prüfen darf nur, wer bei Core zur Freigabe-Gruppe gehört; der Connector muss die Identität weiterreichen (`forwardEndUser`). Jedes Paar ist ein Modellaufruf und zählt im KI-Verbrauch als „Wissensprüfung“. Ohne eigenes Modell gilt das des Assistenten (Funktion `agent`). Ergebnis unter `${vars.resultKey}`: `checked`, `contradiction`, `outdated`, `none`, `failed` (ohne verwertbares Urteil, bleibt offen), `stale` (Text inzwischen geändert), `open` (danach noch ungeprüft), `truncated`.',
    paramsNote: note,
    params: [
      {
        key: 'httpConnectorId',
        type: 'number',
        required: true,
        default: '',
        desc: 'HTTP-Connector zu Morfira Core (mit Identitäts-Weitergabe).',
      },
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Name der Wissens-Collection, token-aufgelöst (z. B. `${app.COLLECTION}`).',
      },
      {
        key: 'limit',
        type: 'number',
        required: false,
        default: '10',
        desc: 'Höchstens so viele Paare je Lauf (1–20).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: 'pruefung',
        desc: 'Variable für die Zahlen des Laufs.',
      },
      {
        key: 'model',
        type: 'string',
        required: false,
        default: '',
        desc: 'Modell, token-aufgelöst; leer ⇒ das Modell des Assistenten. Die App braucht die Freigabe des Modells.',
      },
    ],
    examples: [
      {
        title: 'Zehn Paare prüfen und melden',
        body: '```json\n{ "type": "knowledge_check", "_httpConnectorName": "core-notes", "collection": "${app.COLLECTION}", "limit": 10, "model": "${app.PRUEF_MODELL}", "resultKey": "pruefung" }\n```\nDanach z. B. ein `notify` mit `${vars.pruefung.contradiction} Widersprüche, ${vars.pruefung.open} Paare offen`.',
      },
    ],
    related: ['Pflegebericht der Wissens-App – zeigt die Befunde', 'ai_generate – freier Text'],
  },

  invoke_action: {
    label: 'Aktion aufrufen',
    summary:
      'Führt eine Sub-Aktion einmal inline aus; deren Variablen landen unter `${vars.resultKey}`.',
    overview:
      'Komposition über der Engine: die Ziel-Aktion (derselben App) läuft **inline** auf demselben Transaktions-Client und Variablen-Kontext — kein zweiter Lauf, Atomarität bleibt erhalten. Zyklen werden erkannt und abgebrochen.',
    paramsNote: note,
    params: [
      {
        key: 'actionId',
        type: 'number',
        required: true,
        default: '',
        desc: 'ID der Sub-Aktion (gleiche App).',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variablen der Sub-Aktion hier ablegen.',
      },
    ],
    examples: [
      {
        title: 'Gemeinsame Prüf-Aktion',
        body: '```json\n{ "type": "invoke_action", "actionId": 7, "resultKey": "pruefung" }\n```',
      },
    ],
    related: ['for_each – pro Zeile aufrufen', 'try – Fehler abfangen', 'macro – Manifest-Makro'],
  },

  for_each: {
    label: 'Für jede Zeile',
    summary: 'Iteriert über `${vars.sourceKey}` und führt pro Zeile eine Sub-Aktion inline aus.',
    overview:
      'Massen-Verarbeitung: je Zeile steht der Datensatz unter `${vars.itemVar}`. Alle Iterationen teilen Transaktion und Variablen-Scope — Massen-Schreiben bleibt atomar.',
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
        key: 'actionId',
        type: 'number',
        required: true,
        default: '',
        desc: 'Pro Zeile auszuführende Sub-Aktion.',
      },
      {
        key: 'itemVar',
        type: 'string',
        required: false,
        default: 'item',
        desc: 'Variablenname der aktuellen Zeile.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Sammel-Ergebnis aller Iterationen.',
      },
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
        title: 'Alle Mahnungen erzeugen',
        body: '```json\n{ "type": "for_each", "sourceKey": "offene", "actionId": 9, "itemVar": "posten" }\n```',
      },
    ],
    tips: [
      "Mit `onItemError: 'collect'` kippt eine einzelne abgelehnte Zeile nicht mehr den ganzen Lauf — sie landet samt Meldung unter `errorKey`. Zum Aufbewahren ein `upsert_record` anhängen: die Fehler-Ablage, die man sonst von Hand baut.",
    ],
    related: ['invoke_action – einmaliger Aufruf', 'try – pro Zeile absichern'],
  },

  try: {
    label: 'Versuchen (Fehler abfangen)',
    summary:
      'Führt eine Sub-Aktion im SAVEPOINT aus; Fehler folgen dem `error`-Zweig statt den Lauf abzubrechen.',
    overview:
      'Fehlergrenze innerhalb der Transaktion. Erfolg ⇒ Zweig `success`; ein Fehler rollt nur bis zum SAVEPOINT zurück, legt die Meldung unter `${vars.errorKey}` ab und folgt dem Zweig `error`.',
    paramsNote: note,
    params: [
      {
        key: 'actionId',
        type: 'number',
        required: true,
        default: '',
        desc: 'Abzusichernde Sub-Aktion.',
      },
      {
        key: 'errorKey',
        type: 'string',
        required: false,
        default: 'error',
        desc: 'Variable für die Fehlermeldung.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Ergebnis bei Erfolg.',
      },
    ],
    examples: [
      {
        title: 'Externen Call absichern',
        body: '```json\n{ "type": "try", "actionId": 14, "errorKey": "callError" }\n```',
      },
    ],
    related: ['invoke_action – ohne Absicherung', 'condition – auf errorKey reagieren'],
  },

  log: {
    label: 'Log',
    summary: 'Schreibt eine token-aufgelöste Diagnosezeile ins Server-Log (kein DB-Effekt).',
    overview: 'Reiner Debug-/Audit-Helfer. `level` steuert die Log-Stufe (`info`/`warn`/`error`).',
    paramsNote: note,
    params: [
      {
        key: 'level',
        type: 'Auswahl',
        required: false,
        default: 'info',
        desc: '`info` · `warn` · `error`.',
      },
      {
        key: 'message',
        type: 'string',
        required: true,
        default: '',
        desc: 'Log-Text (token-aufgelöst).',
      },
    ],
    examples: [
      {
        title: 'Zwischenstand loggen',
        body: '```json\n{ "type": "log", "message": "Verarbeite ${vars.anzahl} Zeilen" }\n```',
      },
    ],
    related: ['notify – sichtbare Meldung'],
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

  import_file: {
    label: 'Datei importieren',
    summary:
      'Parst Dateitext aus `${vars.sourceKey}` und ersetzt damit eine Tabelle im Record-Store.',
    overview:
      'Massen-Import über die Datei-Parser-Registry. `format` ist ein Registry-Schlüssel (z. B. `csv`, `json`). Mit `keyField` wird ein Datenfeld als natürlicher `record_key` genutzt (statt UUID). Geschrieben auf dem Transaktions-Client.',
    paramsNote: note,
    params: [
      {
        key: 'collection',
        type: 'string',
        required: true,
        default: '',
        desc: 'Ziel-Tabelle (wird ersetzt).',
      },
      {
        key: 'format',
        type: 'string',
        required: true,
        default: '',
        desc: 'Parser-Schlüssel (z. B. `csv`, `json`).',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit dem Dateitext.',
      },
      {
        key: 'keyField',
        type: 'string',
        required: false,
        default: '',
        desc: 'Feld, dessen Wert als record_key dient.',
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
        required: false,
        default: '',
        desc: 'Anzahl importierter Records.',
      },
    ],
    examples: [
      {
        title: 'CSV importieren',
        body: '```json\n{ "type": "import_file", "collection": "kontakte", "format": "csv", "sourceKey": "datei", "keyField": "email" }\n```',
      },
    ],
    tips: [
      '`import_file` **ersetzt** die Tabelle — für additives Schreiben `upsert_record` (ggf. in `for_each`).',
    ],
    related: [
      'parse_file – nur lesen, ohne zu schreiben',
      'upsert_record – einzeln schreiben',
      'load_resource – Datei-Bytes laden',
    ],
  },

  parse_file: {
    label: 'Datei lesen',
    summary:
      'Liest eine Datei über die Parser-Registry zu **Zeilen** unter `${vars.resultKey}` — ohne zu schreiben.',
    overview:
      'Der Einstieg in jede Kette „Datei → umformen → übergeben". Quelle ist `sourceKey` (Text, base64 oder das `{ base64 }`-Objekt aus `load_resource`) **oder** `resourceId`; `format` ist ein Registry-Schlüssel (`csv`, `json`, `xlsx`), `options` reicht die vom Parser deklarierten Einstellungen durch — Trennzeichen, Anführungszeichen, Kopfzeile, Blatt, Kopfzeilen-Nummer. Anders als `import_file` landet nichts im Record-Store: Die Zeilen reisen durch den Lauf.',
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
        desc: 'Einstellungen des Formats (z. B. `{ "header": false }`).',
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
        title: 'Datei ohne Kopfzeile lesen',
        body: '```json\n{ "type": "parse_file", "format": "csv", "sourceKey": "datei", "options": { "header": false }, "resultKey": "zeilen" }\n```',
      },
      {
        title: 'Angehängte Arbeitsmappe lesen',
        body: '```json\n{ "type": "parse_file", "format": "xlsx", "resourceId": "${vars.resourceId}", "resultKey": "zeilen" }\n```',
      },
    ],
    tips: [
      'Ohne `options` gelten die Vorgaben des Formats: erste Zeile = Spaltennamen, erstes Blatt. Eine kopflose Datei verliert damit still ihre erste Zeile, eine Arbeitsmappe mit Deckblatt liefert Kopfzeilen-Trümmer. Das Trennzeichen rät der CSV-Parser selbst (`delimiter: auto`).',
      'Ein `xlsx` reist base64-kodiert; `load_resource` davor liefert genau die passende Gestalt.',
    ],
    related: ['import_file – in eine Tabelle schreiben', 'transform – Zeilen umformen'],
  },

  save_resource: {
    label: 'Als Ressource speichern',
    summary:
      'Persistiert ein erzeugtes Export-Artefakt (Excel/PDF/Report) in `application_resource`.',
    overview:
      'Macht ein zuvor erzeugtes Download-Artefakt dauerhaft (z. B. ein PDF für späteren Abruf). Ohne `artifactIndex` wird das zuletzt erzeugte Artefakt gespeichert; `${vars.resultKey}` erhält `{ id, url, filename }`. Grenze wie beim Upload: höchstens 10 MB. Eine gespeicherte Datei lässt sich mit `send_email` (`source: "resource"`) versenden.\n\nMit `sourceKey` wird statt eines Artefakts eine Datei-Hülle `{ base64, mimeType, filename }` aus den Variablen abgelegt — etwa der Prüfbericht einer E-Rechnung (`erechnung.reportFile`), der kein Download werden soll.',
    paramsNote: note,
    params: [
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Datei-Hülle aus `${vars.*}` (Punkt-Pfade erlaubt) statt eines Artefakts; schlägt `artifactIndex`.',
      },
      {
        key: 'artifactIndex',
        type: 'number',
        required: false,
        default: '',
        desc: 'Index in der Artefaktliste; leer ⇒ letztes Artefakt.',
      },
      {
        key: 'filename',
        type: 'string',
        required: false,
        default: '',
        desc: 'Anzeige-Dateiname (überschreibt den des Artefakts).',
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
        title: 'PDF ablegen',
        body: 'Nach einem `render_report`-Schritt:\n\n```json\n{ "type": "save_resource", "filename": "rechnung.pdf", "resultKey": "ablage" }\n```',
      },
      {
        title: 'Prüfbericht einer E-Rechnung aufbewahren',
        body: 'Nach `e_invoice` mit `resultKey: "erechnung"`:\n\n```json\n{ "type": "save_resource", "sourceKey": "erechnung.reportFile", "resultKey": "bericht" }\n```',
      },
      {
        title: 'Rechnung acht Jahre aufbewahren',
        body: 'Nach `e_invoice` mit `resultKey: "erechnung"`:\n\n```json\n{ "type": "save_resource", "sourceKey": "erechnung.file", "retainYears": 8, "resultKey": "beleg" }\n```',
      },
    ],
    related: [
      'render_report – PDF erzeugen',
      'excel_export / pdf_export – Artefakte',
      'send_email – gespeicherte Datei versenden',
    ],
  },

  e_invoice: {
    label: 'E-Rechnung erzeugen',
    summary: E_INVOICE_SUMMARY,
    overview: E_INVOICE_OVERVIEW,
    constraints: E_INVOICE_CONSTRAINTS,
    paramsNote: note,
    params: eInvoiceParams('action'),
    examples: eInvoiceExamples('action'),
    details: E_INVOICE_DETAILS,
    related: E_INVOICE_RELATED,
  },

  e_invoice_read: {
    label: 'E-Rechnung lesen',
    summary: E_INVOICE_READ_SUMMARY,
    overview: E_INVOICE_READ_OVERVIEW,
    constraints: E_INVOICE_READ_CONSTRAINTS,
    paramsNote: note,
    params: eInvoiceReadParams('action'),
    examples: eInvoiceReadExamples('action'),
    details: E_INVOICE_READ_DETAILS,
    related: E_INVOICE_READ_RELATED,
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
        body: '```json\n{ "type": "solve", "model": "auswahl", "values": "${vars.problem}", "resultKey": "plan" }\n```',
      },
      {
        title: 'Beispiel 2: Eine KI beschreibt die Aufgabe, der Solver rechnet',
        body: 'Ein `ai_generate`-Schritt erzeugt das Werte-Objekt, dieser Schritt nimmt es entgegen. Die Restriktionen bleiben dabei fest — das Modell steht in der Werkstatt.\n\n```json\n{ "type": "solve", "model": "auswahl", "engine": "local_search", "values": "${vars.ki_werte}", "seed": 42, "resultKey": "plan" }\n```',
      },
    ],
    tips: [
      'Erst `greedy` versuchen: Es ist auf jedes Modell anwendbar und zeigt in Sekunden, ob die Werte stimmen.',
      '`explanation.bottlenecks` nennt die ausgelasteten Grenzen — die Antwort auf „warum nicht mehr?".',
      'Bei `status: "infeasible"` steht in `explanation.violated`, welche Bedingung nicht erfüllbar war — mit `onInfeasible: "explain"` zusätzlich in `explanation.relaxation`, um wie viel sie nachgeben müsste („M2 bräuchte sechs Stunden mehr").',
      'Der Seed gehört ins Ergebnis: Gleicher Seed und gleiche Werte liefern dieselbe Lösung — sonst wäre „nachrechnen" nicht möglich.',
      'In einer Aktion laufen nur die In-Prozess-Verfahren. Wer `milp` oder `cp_sat` braucht, baut den Schritt in einen Workflow: Eine Aktion hängt an einem Klick und kann nicht warten.',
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
    label: 'Rechenvorschrift ausführen',
    summary:
      'Führt eine gespeicherte JavaScript-Rechenvorschrift in einer Sandbox aus und legt Ergebnis und Status unter `resultKey` ab.',
    overview:
      'Für deterministische Berechnungen, die zu vielschichtig für eine Formel sind: Staffelrabatte, Umrechnungen, mehrstufige Bewertungen. Der typische Weg: Ein Sprachmodell schreibt die Vorschrift, ein Mensch prüft sie unter **Bausteine → Rechenvorschriften** per Testlauf, danach nutzt dieser Step sie.\n\nDie Vorschrift läuft in einer abgeschotteten JavaScript-Umgebung: **kein Netz, kein Dateisystem, keine Uhr, kein Zufall**. `Date.now()` liefert immer `0`, `Math.random()` immer `0.5` — dieselbe Eingabe ergibt damit immer dasselbe Ergebnis.',
    constraints: [
      'Die Vorschrift muss eine Funktion `transform(input)` definieren und einen JSON-fähigen Wert zurückgeben (Zahl, Text, Objekt, Array — **keine** Funktion).',
      'Der Code wird **nicht** hier eingetragen, sondern unter *Bausteine → Rechenvorschriften* gepflegt. Dieser Step wählt nur aus. Das ist Absicht: So läuft nur, was jemand angesehen und getestet hat.',
      'Zeitlimit je Vorschrift (Standard 1000 ms), Speicherlimit 16 MB, Ergebnis höchstens 256 KB. Eine Endlosschleife wird abgebrochen.',
      'Kein Zugriff auf andere Steps, die Datenbank oder das Internet — was die Vorschrift braucht, kommt über `input` hinein.',
    ],
    params: [
      {
        label: 'Rechenvorschrift',
        key: 'fn',
        type: 'Auswahl',
        required: true,
        desc: 'Name der gespeicherten Vorschrift dieser App.',
      },
      {
        label: 'Eingabe',
        key: 'input',
        type: 'Text/Token',
        required: false,
        default: '{}',
        desc: 'Token-Template. Ein einzelner Ausdruck wie `${vars.zeile}` übergibt das Objekt; zusammengesetztes JSON geht ebenso. Lässt sich das Ergebnis nicht als JSON lesen, reist es als Zeichenkette.',
      },
      {
        label: 'Ergebnis-Schlüssel',
        key: 'resultKey',
        type: 'Text',
        required: true,
        desc: 'Ziel in `vars`.',
      },
      {
        label: 'Fehler bricht ab',
        key: 'failOnError',
        type: 'Ja/Nein',
        required: false,
        default: 'true',
        desc: 'Aus: Die Aktion läuft weiter, der Status steht in `${vars.<resultKey>.ok}`.',
      },
    ],
    sections: [
      {
        title: 'Ergebnis',
        body: 'Unter `resultKey` liegt immer ein Objekt:\n\n```jsonc\n{\n  "ok": true,              // false bei Fehler in der Vorschrift\n  "value": { "endpreis": 508.98 },\n  "error": null,           // bei ok:false der Fehlertext\n  "durationMs": 3,\n  "codeHash": "9f2c…"      // welche Fassung gerechnet hat\n}\n```',
      },
    ],
    examples: [
      {
        title: 'Staffelrabatt auf eine Zeile',
        body: '```json\n{ "type": "js_transform", "name": "Rabatt rechnen", "onError": "abort", "fn": "staffelrabatt", "input": "${vars.zeile}", "resultKey": "preis" }\n```\n\nDie gespeicherte Vorschrift dazu:\n\n```jsonc\nfunction transform(input) {\n  const netto = input.menge * input.einzelpreis;\n  const rabatt = input.kundengruppe === \'A\' ? 0.15 : input.kundengruppe === \'B\' ? 0.08 : 0;\n  return {\n    netto: Math.round(netto * 100) / 100,\n    rabatt,\n    endpreis: Math.round(netto * (1 - rabatt) * 100) / 100,\n  };\n}\n```\n\nDanach steht `${vars.preis.value.endpreis}` den folgenden Steps zur Verfügung.',
      },
      {
        title: 'Fehler selbst behandeln',
        body: '```json\n{ "type": "js_transform", "name": "Bewertung", "onError": "abort", "fn": "risikobewertung", "input": "${vars.antrag}", "resultKey": "bewertung", "failOnError": false }\n```\n\nAnschließend verzweigt ein `condition`-Step auf `${vars.bewertung.ok}` und behandelt den Fehlerfall eigens.',
      },
    ],
    tips: [
      '**Das Ergebnis steht unter `.value`**, nicht direkt unter dem Schlüssel: `${vars.preis.value.endpreis}`, nicht `${vars.preis.endpreis}`.',
      '**Die Sandbox schützt das System, nicht das Ergebnis.** Sie verhindert Schaden an der Instanz — ob die Vorschrift *richtig* rechnet, zeigt nur der Testlauf. Das gilt besonders für Code, den eine KI geschrieben hat.',
      '**Zeit und Zufall sind eingefroren.** Wer den heutigen Tag braucht, übergibt ihn über `input` (z. B. `${sys.TODAY}`) — `new Date()` im Code hilft nicht.',
      '**Eine Vorschrift deaktivieren** ist der schnelle Riegel, wenn sie sich als falsch erweist: Der Step scheitert dann deterministisch, statt weiter falsch zu rechnen.',
    ],
    related: [
      '`transform` – Feldweise Umformung ohne eigenen Code',
      '`wasm_transform` – vorkompilierte Transform aus einem Skill',
      '`condition` – auf `${vars.<resultKey>.ok}` verzweigen',
    ],
    relatedTitle: 'Verwandte Schritte',
  },

  wasm_transform: {
    label: 'WASM-Transformation',
    summary:
      'Wendet eine skill-bereitgestellte, sandboxed WASM-Transform auf `${vars.sourceKey}` an.',
    overview:
      'Stufe C (AL5): rein rechnende Transformation in einer WASM-Sandbox (kein Netz/FS/Zeit; harte CPU-/Memory-/Timeout-Limits). `fn` ist der Schlüssel der vom Skill bereitgestellten Funktion; das Ergebnis-Array landet unter `resultKey`.',
    paramsNote: note,
    params: [
      {
        key: 'fn',
        type: 'string',
        required: true,
        default: '',
        desc: 'fnKey der Skill-Transform (transform-fn-Seam).',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable mit dem Eingangs-Array.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für das Ergebnis.',
      },
      {
        key: 'params',
        type: 'Objekt<string>',
        required: false,
        default: '',
        desc: 'Token-aufgelöste Parameter an die Funktion.',
      },
    ],
    examples: [
      {
        title: 'Skill-Berechnung',
        body: '```json\n{ "type": "wasm_transform", "fn": "scoring", "sourceKey": "rows", "resultKey": "scored" }\n```',
      },
    ],
    tips: ['Erfordert einen installierten Skill, der die `compute:wasm`-Funktion bereitstellt.'],
    related: ['transform – eingebaute Operationen', 'remote_call – Out-of-Process-Logik'],
  },

  remote_call: {
    label: 'Remote-Aufruf (Plugin)',
    summary: 'Delegiert an einen skill-bereitgestellten Out-of-Process-Step (eigener Service).',
    overview:
      'Stufe C (AL6): Das Backend POSTet `input` (optional aus `${vars.sourceKey}`) + `params` an die deklarierte Service-URL; die Antwort landet unter `resultKey`. Die Prozessgrenze ist die Sicherheitsgrenze (capability `net:plugin:<host>`).',
    paramsNote: note,
    params: [
      {
        key: 'step',
        type: 'string',
        required: true,
        default: '',
        desc: 'stepKey der Remote-Step-Definition (Skill).',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Optionale Rows/Daten als `input`.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für die Antwort.',
      },
      {
        key: 'params',
        type: 'Objekt<string>',
        required: false,
        default: '',
        desc: 'Token-aufgelöste Parameter.',
      },
    ],
    examples: [
      {
        title: 'Externer Dienst',
        body: '```json\n{ "type": "remote_call", "step": "geocode", "sourceKey": "adressen", "resultKey": "koordinaten" }\n```',
      },
    ],
    tips: [
      'Erfordert einen installierten Skill mit `remote-step`-Seam und erlaubter `net:plugin:*`-Capability.',
    ],
    related: ['wasm_transform – In-Process-Sandbox', 'http_request – generischer HTTP-Call'],
  },

  load_resource: {
    label: 'Datei laden',
    summary:
      'Legt `{ base64, mimeType, filename }` einer App-Ressource unter `${vars.resultKey}` ab.',
    overview:
      'Lädt die Bytes einer `application_resource` (z. B. ein hochgeladenes Scan-Dokument) in den Lauf — Vorstufe für `ocr_extract`/`ai_vision_extract` oder einen Upload.',
    paramsNote: note,
    params: [
      {
        key: 'resourceId',
        type: 'string',
        required: true,
        default: '',
        desc: 'Token-aufgelöste Ressourcen-ID.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für `{ base64, mimeType, filename }`.',
      },
    ],
    examples: [
      {
        title: 'Scan laden',
        body: '```json\n{ "type": "load_resource", "resourceId": "${vars.belegId}", "resultKey": "beleg" }\n```',
      },
    ],
    related: ['ocr_extract – Text ziehen', 'ai_vision_extract – Felder ziehen'],
  },

  ocr_extract: {
    label: 'OCR-Text (Scan)',
    summary: 'Zieht reinen Text aus einem Dokument (Bild via OCR, digitale PDFs via Textebene).',
    overview:
      'Quelle der Bytes ist `resourceId` **oder** `sourceKey` (base64) + `mimeType`. Bilder werden per Tesseract erkannt, digitale PDFs über ihre Textebene gelesen. `languages` setzt die OCR-Sprachen. Ein **reines Scan-PDF** ohne Textebene wird lokal gerastert und Seite für Seite per Tesseract erkannt; leere Seiten filtert `blankThreshold`.',
    paramsNote: note,
    params: [
      {
        key: 'resourceId',
        type: 'string',
        required: false,
        default: '',
        desc: 'Ressourcen-ID (Alternative zu `sourceKey`).',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable mit base64-Bytes (braucht `mimeType`).',
      },
      {
        key: 'mimeType',
        type: 'string',
        required: false,
        default: '',
        desc: 'MIME-Typ bei `sourceKey`.',
      },
      {
        key: 'languages',
        type: 'string[]',
        required: false,
        default: 'deu, eng',
        desc: 'OCR-Sprachen (Tesseract).',
      },
      {
        key: 'blankThreshold',
        type: 'number',
        required: false,
        default: '0.985',
        desc: 'Anteil heller Pixel, ab dem eine gerasterte Scan-Seite als leer übersprungen wird.',
      },
      {
        key: 'resultKey',
        type: 'string',
        required: true,
        default: '',
        desc: 'Variable für den erkannten Text.',
      },
    ],
    examples: [
      {
        title: 'Beleg lesen',
        body: '```json\n{ "type": "ocr_extract", "resourceId": "${vars.belegId}", "languages": ["deu"], "resultKey": "text" }\n```',
      },
    ],
    related: [
      'e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten',
      'load_resource – Bytes laden',
      'ai_vision_extract – strukturierte Felder',
      'ai_extract – Felder aus Text',
    ],
  },

  ai_vision_extract: {
    label: 'KI-Vision-Extrahieren (Scan)',
    summary: 'Zieht strukturierte Felder direkt aus einem (Scan-)Dokument über das Vision-Modell.',
    overview:
      'Wie `ocr_extract`, aber das Vision-Modell liefert direkt die in `schema` beschriebenen Felder (auch aus reinen Scan-PDFs). `prompt` gibt eine optionale Zusatz-Anweisung.',
    paramsNote: note,
    params: [
      {
        key: 'resourceId',
        type: 'string',
        required: false,
        default: '',
        desc: 'Ressourcen-ID (Alternative zu `sourceKey`).',
      },
      {
        key: 'sourceKey',
        type: 'string',
        required: false,
        default: '',
        desc: 'Variable mit base64-Bytes.',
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
        desc: 'Feldname → Typ-Hinweis.',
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
      {
        key: 'model',
        type: 'string',
        required: false,
        default: '',
        desc: 'Vision-Modell; leer ⇒ Standardmodell.',
      },
    ],
    examples: [
      {
        title: 'Rechnungsdaten aus Scan',
        body: '```json\n{ "type": "ai_vision_extract", "resourceId": "${vars.belegId}", "schema": { "rechnungsnummer": "string", "betrag": "number" }, "resultKey": "felder" }\n```',
      },
    ],
    related: [
      'e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten',
      'ocr_extract – nur Text',
      'ai_extract – aus vorhandenem Text',
      'upsert_record – Felder speichern',
    ],
  },
};
