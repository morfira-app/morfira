# Glossary / Glossar

**English.** Morfira is built in German and translated to English. This glossary fixes **one** English
term for every German product term, so that the user interface (`morfira-apps/apps/frontend/src/locales/`),
the help, the documentation and the code comments use the same words. Translate with this table; when a
term is missing or does not fit, add or change it here first, in the same pull request.

**Deutsch.** Morfira ist auf Deutsch gebaut und ins Englische übersetzt. Dieses Glossar legt für jeden
deutschen Fachbegriff **genau eine** englische Entsprechung fest, damit Oberfläche, Hilfe, Doku und
Code-Kommentare dieselben Wörter benutzen. Fehlt ein Begriff oder passt er nicht, wird er zuerst hier
ergänzt oder geändert — im selben Pull Request.

## Rules / Regeln

- **American English** (`color`, `behavior`, `analyze`, `canceled`, `center`) — it matches the identifiers
  in the code (`color`, `center`) and common software usage. / **Amerikanisches Englisch.**
- **Sentence case** for buttons, headings and labels: “Create rule”, not “Create Rule”.
- **Address the user as “you”**; the German UI uses “du” in personal areas and “Sie” elsewhere — English
  has no such difference.
- **German legal and product names stay German** where they are proper names (`XRechnung`, `ZUGFeRD`,
  `GoBD`) and get an English explanation on first use in a document.
- **One German word, several meanings:** where German uses one word for different things (*Freigabe*,
  *Protokoll*, *Probelauf*), the table lists each meaning separately. Pick by meaning, not by word.

## Product and structure / Produkt und Aufbau

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| Instanz | instance | One installation of the Morfira bundle |
| Instanz-Admin | instance admin | Highest role of an instance |
| Betreuer | caretaker | An IT service provider that looks after an instance (status, maintenance) |
| Fernbetreuung | remote care | Looking after many instances from outside |
| App-Verwalter | app manager | Manages one app (roles, pages) without being instance admin |
| Verwaltung | Administration | The administration area of an instance |
| (feste) Bestandteile | built-in parts | Apps that ship with Morfira (Knowledge, Core console …) |
| Bündel | bundle | The Compose stack that is installed as one unit |
| Betriebs-Check | operations check | Health and maintenance overview of the instance |
| Zustand (der Instanz) | health | State of the running instance; *state* for data, *status* for runs |
| Rückweg | return path | Channel from the instance back to the host for interventions |
| Aushang | notice | Printable page for the office wall (e.g. CA fingerprint) |
| Souveränität (abgestufte) | (graded) sovereignty | How much data leaves the house, chosen per connection |

## Building apps / Apps bauen

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| App | app | |
| Seite | page | |
| Element | element | A part of a page (table, form, chart …) |
| Baustein | building block | Prepared combination of elements |
| Vorlage | template | Starting point for an app, page or connector |
| Werksvorlage | factory template | A template that ships with Morfira |
| Eigenschaften | properties | Settings of an element in the editor |
| Fach (eines Containers) | slot | The area of a container (tab, step, dialog) that holds child elements |
| Kachel | tile | |
| Reiter | tab | |
| Seitenleiste | sidebar | |
| Schlagwort | tag | |
| Kennzahl | KPI, metric | |
| Fächer der Eigenschaften: Inhalt · Daten · Darstellung · Ordnung · Verhalten · Zugriff | Content · Data · Appearance · Order · Behavior · Access | The six property groups (ADR 0082) |
| Erscheinungsbild | appearance | Look of an app (colors, type, table style) |
| Datenmodell | data model | |
| Sammlung | collection | A table of records owned by an app |
| Datensatz | record | |
| Feld | field | |
| berechnetes Feld | computed field | |
| Formel | formula | |
| Beziehung | relation | A field of the data model that points to a record of another table |
| Verweis auf einen Datensatz | reference to a record | Input type: choose a record, its key is stored |
| Standard-Aktion (der Tabelle) | built-in action | Creates, saves or deletes a record without an action having to be built |
| Entwurfszeile | draft row | A new row entered inside the table |
| Regel | rule | |
| Nummernkreis | number sequence | Gapless or simple running numbers for records |
| Datenquelle | data source | |
| Ansicht | view | A released, readable query for the user assistant |
| Element-Blick | element view | Diagnostic panel of one element — not a *view* in the sense above |
| Element-Inspektion | element inspection | |
| Aktion | action | |
| Schritt | step | |
| Workflow | workflow | |
| Lauf | run | One execution of a workflow, action or routine |
| Protokoll (eines Laufs) | log | What a run did, line by line |
| Protokoll (eines Rats) | transcript | What the council members said |
| Probelauf | test run | Runs for real against the source, shows the result |
| Probelauf (Seiteneffekte nur beschrieben) | dry run | Side effects are described, the run rolls back |

## People, rights and approvals / Personen, Rechte und Freigaben

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| Benutzer, Person | user, person | |
| Konto, Zugang | account | |
| Sitzung | session | |
| Rolle | role | |
| Fachrolle | role | A role defined by the app (not a platform role) |
| Recht, Berechtigung | permission | |
| Freigabe (Genehmigung eines Schritts) | approval | A human approves before a step continues |
| Freigabe (eines Rechts) | grant | Access given to a person, agent or app |
| Freigabe (einer Ansicht, App) | release / share | Making something available to the assistant or a group |
| Zugriffsanfrage | access request | |
| Zustimmung | consent | The user agrees to a single action of an assistant |
| Aufsicht | Oversight | Review of what agents did |
| Kontingent | quota | |

## AI / KI

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| Bau-Assistent | build assistant | Builds and maintains apps with the admin |
| Anwender-Assistent | user assistant | Answers questions about an app's data, read only |
| Mein Assistent | My assistant | The personal assistant of each person |
| Agent | agent | |
| Werkzeug | tool | |
| Skill | skill | |
| KI-Verbindung | AI connection | Configured access to a language model |
| Sprachmodell, Modell | language model, model | |
| lokal / extern | local / external | Where a model or service runs |
| Gedächtnis | memory | |
| Routine | routine | A recurring task of the personal assistant |
| Rückfrage | follow-up question | The assistant asks before it acts |
| Übergabe | handover | |
| Rat | council | Several models deliberate on one question |
| Prüfstand | test bench | Measures whether a model is fit for Morfira |
| Wissen | Knowledge | The built-in knowledge app |
| Wissensbasis | knowledge base | |
| Notizbuch | notebook | |
| Fundstelle | citation | Where an answer comes from |
| Beleg (einer Antwort) | evidence | The data a view returned for an answer, shown below it and read again with today's permissions |
| Spur (eines Laufs) | trace | Which views and records a run read, with which arguments |
| Rundgang | walkthrough | |
| Diktat | dictation (verb: dictate) | Speech to text |
| Vorlesen | read aloud | Text to speech |
| Texterkennung | text recognition (OCR) | |
| Einbettung | embedding | Vector representation for search (not *embed* in a web page) |

## Everyday work / Alltag

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| Heute | Today | The start page with what needs attention |
| Aufgaben, Meine Aufgaben | tasks, My tasks | |
| Benachrichtigung | notification | |
| Zustellung | delivery | How notifications reach a person |
| Gerät | device | |
| Postfach | mailbox | |
| Kalender | calendar | |
| Einsatzplanung | scheduling | Planning people and resources over time |
| Hilfe-Center | Help center | |

## Business and compliance / Geschäft und Recht

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| E-Rechnung | e-invoice | |
| Festschreiben | lock | Records can no longer be changed (GoBD) |
| Aufbewahrung | retention | |
| Sicherung | backup | |
| Wiederherstellen | restore | |
| Auftragsverarbeitung (AV-Vertrag) | data processing agreement (DPA) | GDPR Art. 28 |
| DSGVO | GDPR | |

## Engineering terms in code comments / Begriffe in Code-Kommentaren

| Deutsch | English | Meaning / Bedeutung |
|---|---|---|
| Wächter (Test) | guard | A test or check that keeps a rule from eroding |
| Sperrklinke | ratchet | A guard that lets a number only go down |
| Quality-Gate | quality gate | |
| Befund | finding | |
| Lehre (aus einem Vorfall) | lesson | |
| Seam, Naht | seam | A place where two parts meet (e.g. Apps ↔ Core) |
| agentweit | agent-wide | |
| Einmal-Dienst | one-off service | |
| Bündel | bundle | |
| Auslieferung | release, shipped state | |
| Bestand (Altbestand) | existing data | |
| Abbild | image (container) | |
| Gegenstelle | remote system | The other end of a connection (API, mail server); older comments also say “counterpart” |
| Kostenträger | cost bearer | Who an AI cost is booked to (user, job) |
| Abgleich | reconciliation | E.g. of built-in parts at startup |
| Inbetriebnahme | setup | |
| Fassung | version | |
| Abdruck, Fingerabdruck | fingerprint | |
| Befleckung | taint | Untrusted text mixed into a prompt |
| Lebenszeichen | heartbeat | |
| Abnahme | acceptance (check) | |
| Vorlage (zur Freigabe) | proposal | Something an agent proposes and a human approves — not a *template* |
| Hausnetz | internal network | Private addresses of the customer (LAN), as opposed to the internet |
| Rechner (Host) | host | |
| Rückfall | fallback | |
| Kanon | canon | The canonical list a guard compares against |
| Gegenprobe | counter-check | |
| Drossel | throttle | |
| Schreibmarke | caret | |
| Bestandsschutz | grandfathering | Existing data keeps its old behavior |


## Known gaps / Bekannte Lücken

- *Element-Blick* (element view) and *Ansicht* (view) share the English word. In running text, say
  “element view” in full; a separate term may follow if it causes confusion.
