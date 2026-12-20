---
name: morfira-apps-bausteine
description: >-
  Nachschlagewerk aller konfigurierbaren Morfira-Bausteine (Page-Elemente, Action-Steps,
  Report-Bloecke, Workflow-Steps): Konfigurations-Schluessel, valide JSON-Beispiele, Grenzen
  und Stolperfallen. Nutzen, wenn ein Baustein konfiguriert, erzeugt oder erklaert werden soll.
---

# Morfira-Bausteine

Jeder Baustein hat eine eigene Datei `<kategorie>/<typ>.md` mit fester Struktur
(Überblick · Voraussetzungen & Grenzen · Optionen & Parameter · Beispiele · Tipps · Vertiefung).
Erst den passenden Typ im Index unten wählen, dann **nur dessen Datei** lesen.
Alle ```json-Beispiele sind vollständig und schema-validiert (```jsonc = bewusst illustrativ).

## Page-Elemente

- [`text`](element/text.md) — Zeigt einen (token-aufgelösten) Text — wahlweise als Plaintext, Markdown oder HTML.
- [`kpi`](element/kpi.md) — Eine große Kennzahl mit Beschriftung — optional mit Icon, Unterzeile, Ton, Trend und Klickziel.
- [`button`](element/button.md) — Eine Schaltfläche, die navigiert, Daten neu lädt, ein Event sendet oder eine Aktion auslöst.
- [`datepicker`](element/datepicker.md) — Ein Datums-Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.
- [`dropdown`](element/dropdown.md) — Eine Einfachauswahl, deren Wert andere Elemente über den Referenznamen filtert.
- [`multiselect`](element/multiselect.md) — Eine Mehrfachauswahl; die gewählten Werte filtern Datenquellen (IN-Liste).
- [`table`](element/table.md) — Die zentrale Datentabelle mit Spalten-Formatierung, Sortierung, Filtern, Paging und Zeilen-Aktionen.
- [`spreadsheet`](element/spreadsheet.md) — Ein editierbares Tabellenkalkulations-Raster mit Bereichsauswahl, Excel-Copy/Paste, Fill-Handle, Tastatur-Navigation und mehreren Blättern.
- [`chart`](element/chart.md) — Visualisiert Datenreihen als Balken-, Linien-, Torten- oder Ring-Diagramm.
- [`computed`](element/computed.md) — Berechnet einen Wert aus anderen Element-Werten der Seite (ohne eigene Abfrage).
- [`container`](element/container.md) — Ein Layout-Element, das andere Elemente gruppiert und gemeinsam anordnet.
- [`form`](element/form.md) — Gruppiert Eingabe-Elemente zu einem Filter- oder Eingabeformular mit gemeinsamem „Anwenden".
- [`gauge`](element/gauge.md) — Zeigt einen Wert als Tacho/Skala zwischen `min` und `max`.
- [`progress`](element/progress.md) — Stellt einen Wert als Fortschrittsbalken relativ zu `max` dar.
- [`status`](element/status.md) — Bildet einen Wert über `mappings` auf eine farbige Statusanzeige (Ampel/Badge) ab.
- [`link`](element/link.md) — Ein Verweis auf eine interne oder externe Seite.
- [`page-header`](element/page-header.md) — Der Kopf einer Seite: Titel, ein Satz Zweck und bis zu zwei Knöpfe rechts — die Hauptaktion hervorgehoben, eine zweite zurückhaltend.
- [`html`](element/html.md) — Rendert einen HTML-Block — bereinigt mit DOMPurify (XSS-sicher).
- [`iframe`](element/iframe.md) — Bettet eine externe Seite per sandboxed iframe ein.
- [`sql-editor`](element/sql-editor.md) — Eine read-only SQL-Konsole, die eine Abfrage ausführt und das Ergebnis als Tabelle zeigt.
- [`sql-builder`](element/sql-builder.md) — Stellt eine Abfrage grafisch zusammen (Tabellen/Spalten/Filter) statt per Hand-SQL.
- [`markdown`](element/markdown.md) — Rendert Markdown-Text — aus der Konfiguration oder aus einer Datenspalte.
- [`image`](element/image.md) — Zeigt ein Bild aus einer URL oder Datenspalte.
- [`json`](element/json.md) — Zeigt Daten als formatierten, aufklappbaren JSON-Baum.
- [`diff`](element/diff.md) — Zeigt einen Zeilen-Diff (unified) zweier Werte — hinzugefügte/entfernte Zeilen farbig.
- [`property-grid`](element/property-grid.md) — Typisierter Key/Wert-Editor — je Zeile das zum value_type passende Feld.
- [`wizard`](element/wizard.md) — Geführtes Mehrschritt-Layout (Stepper) — Schritte aus Kind-Elementen mit Weiter/Zurück.
- [`graph`](element/graph.md) — Zeichnet einen Knoten-/Kanten-Graphen (Force-Directed) als SVG.
- [`tabs`](element/tabs.md) — Ein Layout mit mehreren Reitern, die je eine Gruppe von Elementen enthalten.
- [`detail-card`](element/detail-card.md) — Stellt einen einzelnen Datensatz als beschriftete Feldliste dar.
- [`date-range`](element/date-range.md) — Ein Von/Bis-Datumsfilter, der beide Grenzen über den Referenznamen publiziert.
- [`file-upload`](element/file-upload.md) — Lädt eine Datei hoch und stellt sie als Ressource/Wert für Aktionen bereit.
- [`transfer-list`](element/transfer-list.md) — Zwei Listen zum Hin- und Herschieben von Elementen (Auswahl großer Mengen).
- [`record-form`](element/record-form.md) — Legt App-Datensätze an oder bearbeitet sie (Record-Store-CRUD).
- [`record-history`](element/record-history.md) — Zeigt den Änderungsverlauf eines App-Datensatzes (Record-Store).
- [`knowledge-context`](element/knowledge-context.md) — Zeigt die Notizen aus Morfira Core, die an dieser Tabelle, einem ihrer Felder oder dem gerade bearbeiteten Datensatz hängen — und legt neue mit diesem Anker an.
- [`notebook`](element/notebook.md) — Das Wissen aus Morfira Core als Notizbuch: links Abschnitte und Seiten, rechts die geöffnete Seite zum Schreiben, daneben Gliederung, Netz, Verweise, Kommentare, Versionen, Vorschläge und Verwandtes.
- [`knowledge-coverage`](element/knowledge-coverage.md) — Zeigt je Tabelle, wie viel Wissen aus Morfira Core an ihr, ihren Feldern und Datensätzen hängt — und welche Anker auf eine App, Tabelle oder ein Feld zeigen, die es nicht mehr gibt.
- [`knowledge-interview`](element/knowledge-interview.md) — Die KI fragt, der Mensch antwortet: Ein Programm sucht in den Daten einer Tabelle, was sich nur mit Erfahrung erklären lässt, die KI stellt je Befund eine Frage, und jede Antwort wird eine Notiz an Feld oder Tabelle.
- [`search`](element/search.md) — Ein Suchfeld über die App-Datensätze (Record-Store) mit Trefferliste.
- [`saved-views`](element/saved-views.md) — Speichert die aktuellen Seiten-Parameter als benannte, wiederladbare Ansicht.
- [`sparkline`](element/sparkline.md) — Ein kompakter Mini-Verlauf (Linie) ohne Achsen — ideal in Karten/Tabellen.
- [`metric-group`](element/metric-group.md) — Mehrere Kennzahlen kompakt nebeneinander — aus einer Datenzeile.
- [`comparison`](element/comparison.md) — Stellt zwei Werte gegenüber (z. B. Soll/Ist, Vorjahr/Aktuell) inkl. Differenz.
- [`pivot-table`](element/pivot-table.md) — Eine Kreuztabelle, die Daten nach Zeilen-/Spaltenfeldern aggregiert.
- [`timeline`](element/timeline.md) — Stellt Ereignisse chronologisch auf einer Zeitachse dar.
- [`tree`](element/tree.md) — Stellt hierarchische Daten als auf-/zuklappbaren Baum dar.
- [`kanban`](element/kanban.md) — Ein Spalten-Board, das Datensätze nach einem Status-Feld in Spalten gruppiert (Ansicht).
- [`calendar`](element/calendar.md) — Zeigt datierte Datensätze als Monat, Woche oder Ressourcenplan — eintägig oder als Balken über einen Zeitraum.
- [`swimlane`](element/swimlane.md) — Ein Kanban-Board mit zusätzlicher Zeilenachse (Lane je Kategorie).
- [`sankey`](element/sankey.md) — Ein Flussdiagramm, das Mengenflüsse zwischen Knoten als Bänder darstellt.
- [`pdf-preview`](element/pdf-preview.md) — Rendert eine Berichtsvorlage live als PDF auf der Seite.
- [`workflow-status`](element/workflow-status.md) — Eine Run×Step-Matrix eines Workflows mit Absprung auf die Interaktionsseite.
- [`workflow-trigger`](element/workflow-trigger.md) — Ein Button/Formular, das einen Workflow mit optionalen Start-Variablen auslöst.
- [`approval-inbox`](element/approval-inbox.md) — Zeigt offene Genehmigungen (approval-Steps) und erlaubt Zustimmen/Ablehnen.
- [`task-list`](element/task-list.md) — Die Freigaben und Aufgaben, die auf den Betrachter warten — über alle Workflows der App, mit Absprung auf die Seite des Schritts.
- [`workflow-interaction`](element/workflow-interaction.md) — Rendert die editierbare Interaktionsseite eines `user_interaction`-Workflow-Steps.
- [`ai-chat`](element/ai-chat.md) — Ein Chat-Fenster mit dem konfigurierten LLM — optional mit App-Daten als Kontext.
- [`solver-input`](element/solver-input.md) — Stellt die **Werte** eines Optimierungsmodells zusammen und stellt sie als ein Objekt für den `solve`-Schritt bereit.
- [`solver-result`](element/solver-result.md) — Zeigt das Ergebnis eines `solve`-Schritts: Status, Zielwert, die Lösung als Tabelle und die Engpässe.
- [`council`](element/council.md) — Mehrere KI-Rollen beraten dieselbe Frage; die Seite zeigt Synthese, Einigkeit und jede Stimme einzeln.
- [`agent`](element/agent.md) — Ein Agent des Core arbeitet auf der Seite: Die Person gibt ihm eine Aufgabe, sieht seine Schritte, kann ihn abbrechen und erfährt, wenn etwas auf eine Freigabe wartet.
- [`agent-workspace`](element/agent-workspace.md) — Agenten des Core bauen, testen und beobachten — links die Hierarchie, rechts der gewählte Agent mit Reitern statt JSON.
- [`agent-overview`](element/agent-overview.md) — Eine Kachel je Agent: Zustand, letzter und nächster Lauf, was wartet, Tageslimit — mit Pausieren und Abbrechen.
- [`knowledge`](element/knowledge.md) — Beantwortet Fragen auf Basis hinterlegten Wissens (RAG in Morfira Core).
- [`ai-summary`](element/ai-summary.md) — Fasst angebundene Daten automatisch als Text zusammen — der Dashboard-Kommentar.
- [`input`](element/input.md) — Ein freies Text-Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.
- [`number-input`](element/number-input.md) — Ein numerisches Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.
- [`toggle`](element/toggle.md) — Ein Ja/Nein-Schalter, dessen Wert andere Elemente über den Referenznamen filtert.
- [`json-field`](element/json-field.md) — Ein editierbares JSON-/Code-Feld (CodeMirror) mit Syntax-Highlight und Fehleranzeige.
- [`dialog`](element/dialog.md) — Ein Modal- oder Drawer-Fenster, das eingebettete Kind-Elemente über den Event-Bus ein- und ausblendet.
- [`note-editor`](element/note-editor.md) — Markdown schreiben mit Live-Vorschau, `[[`-Vervollständigung für Verweise und automatischem Speichern.

## Action-Steps

- [`query`](action_step/query.md) — Führt ein parametrisiertes SELECT aus; die Zeilen landen unter `${vars.resultKey}`.
- [`write`](action_step/write.md) — Führt ein INSERT/UPDATE/DELETE aus; die betroffene Zeilenzahl landet unter `${vars.resultKey}`.
- [`upsert_record`](action_step/upsert_record.md) — Legt einen Datensatz im App-Record-Store an oder aktualisiert ihn (Patch-Merge).
- [`delete_record`](action_step/delete_record.md) — Entfernt einen Datensatz aus dem App-Record-Store.
- [`query_records`](action_step/query_records.md) — Liest Datensätze aus dem App-Record-Store als Array unter `${vars.resultKey}`.
- [`macro`](action_step/macro.md) — Führt ein registriertes Makro (`action_step_type_manifest`) mit Parametern aus.
- [`condition`](action_step/condition.md) — Vergleicht zwei token-aufgelöste Werte; bei `false` Lauf stoppen oder fortsetzen.
- [`set_variable`](action_step/set_variable.md) — Setzt eine Lauf-Variable `${vars.key}` — aus einem token-aufgelösten Text oder, mit einem einzelnen Platzhalter, aus einem ganzen Datensatz oder einer Liste.
- [`emit_event`](action_step/emit_event.md) — Sammelt ein Event, das nach erfolgreichem Lauf auf den Event-Bus gespielt wird.
- [`delay`](action_step/delay.md) — Wartet (abbrechbar) eine Anzahl Millisekunden.
- [`notify`](action_step/notify.md) — Persistiert eine Benachrichtigung und pusht sie nach Commit per SSE.
- [`reject`](action_step/reject.md) — Beendet den Lauf fachlich mit einer Meldung an die Nutzerin — alles wird zurückgerollt, Formular und Knopf zeigen die Meldung und behalten die Eingaben.
- [`http_request`](action_step/http_request.md) — Ausgehender HTTP-Call (token-aufgelöst, SSRF-geschützt); Antwort als Hülle `{ status, ok, headers, body }` → `${vars.resultKey}` — das JSON der Gegenstelle liegt unter `.body`.
- [`connector_call`](action_step/connector_call.md) — Ruft eine benannte **Operation** eines HTTP-Connectors auf (z. B. „Vorgang anlegen“ bei Jira, „Termine lesen“ bei Microsoft Graph); das Ergebnis — Zeilen oder Antwort — landet unter `${vars.resultKey}`.
- [`send_email`](action_step/send_email.md) — Versendet eine E-Mail über den (env-gegateten) SMTP-Transport — auf Wunsch mit Anhängen.
- [`excel_export`](action_step/excel_export.md) — Serialisiert ein Zeilen-Array aus `${vars.sourceKey}` als .xlsx-Download.
- [`pdf_export`](action_step/pdf_export.md) — Serialisiert ein Zeilen-Array aus `${vars.sourceKey}` als .pdf-Tabelle.
- [`render_report`](action_step/render_report.md) — Rendert eine Berichtsvorlage der App zu einem PDF-Download-Artefakt.
- [`transform`](action_step/transform.md) — Formt ein Zeilen-Array aus `${vars.sourceKey}` deklarativ um → `${vars.resultKey}`.
- [`aggregate`](action_step/aggregate.md) — Berechnet Kennzahlen über `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`.
- [`switch`](action_step/switch.md) — Mehrfache Verzweigung anhand eines token-aufgelösten Werts (N benannte Ausgänge).
- [`validate`](action_step/validate.md) — Prüft die Zeilen aus `${vars.sourceKey}` gegen deklarative Regeln → `${vars.resultKey}`.
- [`ai_classify`](action_step/ai_classify.md) — Ordnet jeder Zeile aus `${vars.sourceKey}` eine Kategorie zu → `${vars.resultKey}`.
- [`ai_extract`](action_step/ai_extract.md) — Zieht strukturierte Felder aus Freitext je Zeile → `${vars.resultKey}`.
- [`ai_summarize`](action_step/ai_summarize.md) — Fasst alle Zeilen aus `${vars.sourceKey}` zu einem Text zusammen → `${vars.resultKey}`.
- [`ai_generate`](action_step/ai_generate.md) — Freie LLM-Textgenerierung; die Antwort landet als Text unter `${vars.resultKey}`.
- [`agent`](action_step/agent.md) — Ein Agent des Core bearbeitet eine Aufgabe; sein Ergebnis — Text, strukturierte Daten, wartende Freigaben — liegt danach in einer Variable.
- [`knowledge_check`](action_step/knowledge_check.md) — Lässt ein Modell die Abschnittspaare der Wissensbasis prüfen, die Morfira Core als möglichen Widerspruch vorgemerkt hat; das Urteil erscheint im Pflegebericht.
- [`invoke_action`](action_step/invoke_action.md) — Führt eine Sub-Aktion einmal inline aus; deren Variablen landen unter `${vars.resultKey}`.
- [`for_each`](action_step/for_each.md) — Iteriert über `${vars.sourceKey}` und führt pro Zeile eine Sub-Aktion inline aus.
- [`try`](action_step/try.md) — Führt eine Sub-Aktion im SAVEPOINT aus; Fehler folgen dem `error`-Zweig statt den Lauf abzubrechen.
- [`log`](action_step/log.md) — Schreibt eine token-aufgelöste Diagnosezeile ins Server-Log (kein DB-Effekt).
- [`html_extract`](action_step/html_extract.md) — Liest eine HTML-Seite über Selektoren zu **Zeilen** — deklarativ, ohne Browser.
- [`import_file`](action_step/import_file.md) — Parst Dateitext aus `${vars.sourceKey}` und ersetzt damit eine Tabelle im Record-Store.
- [`parse_file`](action_step/parse_file.md) — Liest eine Datei über die Parser-Registry zu **Zeilen** unter `${vars.resultKey}` — ohne zu schreiben.
- [`save_resource`](action_step/save_resource.md) — Persistiert ein erzeugtes Export-Artefakt (Excel/PDF/Report) in `application_resource`.
- [`e_invoice`](action_step/e_invoice.md) — Erzeugt aus Rechnungsdaten nach BT-Nummern der EN 16931 eine E-Rechnung (XRechnung CII/UBL, CII EN 16931 oder ZUGFeRD als PDF/A-3) und prüft sie beim Prüfdienst.
- [`e_invoice_read`](action_step/e_invoice_read.md) — Liest eine eingehende E-Rechnung — XRechnung/EN 16931 als XML (CII oder UBL) oder ein PDF mit eingebetteter Rechnung (ZUGFeRD/Factur-X) — nach BT-Nummern, prüft sie beim Prüfdienst und erzeugt auf Wunsch eine lesbare Ansicht.
- [`solve`](action_step/solve.md) — Löst ein gespeichertes Optimierungsmodell und liefert die beste gefundene Zuteilung als Zeilen (ADR 0147/0148).
- [`js_transform`](action_step/js_transform.md) — Führt eine gespeicherte JavaScript-Rechenvorschrift in einer Sandbox aus und legt Ergebnis und Status unter `resultKey` ab.
- [`wasm_transform`](action_step/wasm_transform.md) — Wendet eine skill-bereitgestellte, sandboxed WASM-Transform auf `${vars.sourceKey}` an.
- [`remote_call`](action_step/remote_call.md) — Delegiert an einen skill-bereitgestellten Out-of-Process-Step (eigener Service).
- [`load_resource`](action_step/load_resource.md) — Legt `{ base64, mimeType, filename }` einer App-Ressource unter `${vars.resultKey}` ab.
- [`ocr_extract`](action_step/ocr_extract.md) — Zieht reinen Text aus einem Dokument (Bild via OCR, digitale PDFs via Textebene).
- [`ai_vision_extract`](action_step/ai_vision_extract.md) — Zieht strukturierte Felder direkt aus einem (Scan-)Dokument über das Vision-Modell.

## Report-Blöcke

- [`heading`](report_block/heading.md) — Eine Abschnitts-Überschrift in drei Größenstufen.
- [`text`](report_block/text.md) — Ein Fließtext-Absatz mit Schrift- und Ausrichtungsoptionen.
- [`keyValue`](report_block/keyValue.md) — Eine zweispaltige Liste aus Beschriftung und Wert (Dokumentenkopf).
- [`list`](report_block/list.md) — Eine gepunktete oder nummerierte Liste.
- [`table`](report_block/table.md) — Eine datengetriebene Tabelle aus einer Datenquelle oder aus Action-Variablen.
- [`chart`](report_block/chart.md) — Ein Balken-, Linien- oder Tortendiagramm (als SVG gerendert).
- [`kpi`](report_block/kpi.md) — Eine einzelne, hervorgehobene Kennzahl mit Beschriftung.
- [`image`](report_block/image.md) — Ein Bild (Logo, Grafik) als PNG oder JPEG — aus einer URL, einer eigenen Ressource oder einer Data-URL.
- [`qrcode`](report_block/qrcode.md) — Ein QR-Code aus einem (token-fähigen) Wert.
- [`callout`](report_block/callout.md) — Ein farbig hinterlegter Hinweis- oder Summen-Kasten.
- [`divider`](report_block/divider.md) — Eine horizontale Trennlinie zur optischen Gliederung.
- [`spacer`](report_block/spacer.md) — Ein vertikaler Leerraum fester Höhe.
- [`signature`](report_block/signature.md) — Eine Unterschriftslinie mit Beschriftung (Verträge/Formulare).
- [`columns`](report_block/columns.md) — Ein mehrspaltiges Layout — je Spalte eine Liste von Blöcken nebeneinander.
- [`watermark`](report_block/watermark.md) — Ein diagonales Wasserzeichen über die ganze Seite (z. B. „ENTWURF").
- [`pageBreak`](report_block/pageBreak.md) — Erzwingt an dieser Stelle einen Wechsel auf eine neue Seite.

## Workflow-Steps

- [`invoke_action`](workflow_step/invoke_action.md) — Führt eine Aktion einer (Ziel-)App aus; deren Ergebnis-Vars optional unter `${vars.resultKey}`.
- [`invoke_workflow`](workflow_step/invoke_workflow.md) — Startet einen anderen Workflow und wartet auf dessen Abschluss.
- [`condition`](workflow_step/condition.md) — Vergleicht zwei token-aufgelöste Werte und verzweigt über true/false.
- [`switch`](workflow_step/switch.md) — Mehrfache Verzweigung anhand eines token-aufgelösten Werts (N benannte Ausgänge).
- [`set_variable`](workflow_step/set_variable.md) — Setzt eine Lauf-Variable `${vars.key}` — aus einem token-aufgelösten Text oder, mit einem einzelnen Platzhalter, aus einem ganzen Datensatz oder einer Liste.
- [`delay`](workflow_step/delay.md) — Pausiert den Lauf für eine Anzahl Millisekunden (bis 300 s).
- [`approval`](workflow_step/approval.md) — Pausiert den Lauf für eine menschliche Entscheidung; verzweigt approved/rejected.
- [`user_interaction`](workflow_step/user_interaction.md) — Pausiert für eine echte Daten-Interaktion: editierbares Grid, dann freigeben/ablehnen.
- [`for_each`](workflow_step/for_each.md) — Führt pro Zeile aus `${vars.sourceKey}` eine Ziel-Aktion aus (sequenziell).
- [`parallel`](workflow_step/parallel.md) — Führt mehrere Aktions-Zweige nebenläufig aus und wartet auf alle (Join).
- [`stop`](workflow_step/stop.md) — Beendet den Lauf an dieser Stelle (terminaler Marker).
- [`emit_event`](workflow_step/emit_event.md) — Emittiert ein Domänen-Event auf den Workflow-Bus (explizite Verkettung).
- [`query`](workflow_step/query.md) — SELECT gegen eine (Ziel-)App; Zeilen → `${vars.resultKey}`.
- [`transform`](workflow_step/transform.md) — Formt ein Zeilen-Array aus `${vars.sourceKey}` deklarativ um → `${vars.resultKey}`.
- [`aggregate`](workflow_step/aggregate.md) — Berechnet Kennzahlen über `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`.
- [`validate`](workflow_step/validate.md) — Prüft Zeilen aus `${vars.sourceKey}` gegen deklarative Regeln → `${vars.resultKey}`.
- [`upsert_record`](workflow_step/upsert_record.md) — Schreibt einen Record in den Record-Store einer (Ziel-)App (Patch-Merge).
- [`delete_record`](workflow_step/delete_record.md) — Entfernt einen Record aus dem Record-Store einer (Ziel-)App.
- [`db_transfer`](workflow_step/db_transfer.md) — Übernimmt eine Tabelle oder Abfrage einer externen Datenbank in eine Tabelle der (Ziel-)App — alle Zeilen in einem Schritt.
- [`notify`](workflow_step/notify.md) — Persistiert eine Benachrichtigung unter einer Ziel-App und pusht sie per SSE.
- [`http_request`](workflow_step/http_request.md) — Ausgehender HTTP-Call (token-aufgelöst, SSRF-geschützt); Antwort → `${vars.resultKey}`.
- [`connector_call`](workflow_step/connector_call.md) — Ruft eine benannte **Operation** eines HTTP-Connectors auf (z. B. „Vorgang anlegen“ bei Jira, „Termine lesen“ bei Microsoft Graph); das Ergebnis — Zeilen oder Antwort — landet unter `${vars.resultKey}`.
- [`send_email`](workflow_step/send_email.md) — Versendet eine E-Mail (env-gegateter SMTP-Transport; alle Felder token-aufgelöst) — auf Wunsch mit Anhängen.
- [`render_report`](workflow_step/render_report.md) — Rendert eine Berichtsvorlage einer (Ziel-)App zu einem PDF unter `${vars.resultKey}`.
- [`log`](workflow_step/log.md) — Schreibt eine token-aufgelöste Meldung ins Step-Protokoll (Diagnose).
- [`set_subject`](workflow_step/set_subject.md) — Bindet den Lauf an einen Datensatz — „Angebot A-17“.
- [`ai_completion`](workflow_step/ai_completion.md) — Ein einzelner LLM-Aufruf; die Antwort landet in `${vars.resultKey}`.
- [`ai_condition`](workflow_step/ai_condition.md) — Ein LLM trifft eine Ja/Nein-Entscheidung und verzweigt über true/false.
- [`council`](workflow_step/council.md) — Mehrere KI-Rollen beraten dieselbe Frage; der Schritt verzweigt an ihrer Einigkeit (Konsens/Dissens).
- [`agent`](workflow_step/agent.md) — Ein Agent des Core bearbeitet eine Aufgabe — mit seinen Werkzeugen, Unteragenten und Freigaben; der Schritt verzweigt danach, ob etwas auf eine Freigabe wartet.
- [`ai_classify`](workflow_step/ai_classify.md) — Ordnet jeder Zeile aus `${vars.sourceKey}` eine Kategorie zu → `${vars.resultKey}`.
- [`ai_extract`](workflow_step/ai_extract.md) — Zieht strukturierte Felder aus Freitext je Zeile → `${vars.resultKey}`.
- [`ai_summarize`](workflow_step/ai_summarize.md) — Fasst alle Zeilen aus `${vars.sourceKey}` zu einem Text zusammen → `${vars.resultKey}`.
- [`load_resource`](workflow_step/load_resource.md) — Legt `{ base64, mimeType, filename }` einer Ressource einer (Ziel-)App unter `${vars.resultKey}` ab.
- [`e_invoice`](workflow_step/e_invoice.md) — Erzeugt aus Rechnungsdaten nach BT-Nummern der EN 16931 eine E-Rechnung (XRechnung CII/UBL, CII EN 16931 oder ZUGFeRD als PDF/A-3) und prüft sie beim Prüfdienst.
- [`e_invoice_read`](workflow_step/e_invoice_read.md) — Liest eine eingehende E-Rechnung — XRechnung/EN 16931 als XML (CII oder UBL) oder ein PDF mit eingebetteter Rechnung (ZUGFeRD/Factur-X) — nach BT-Nummern, prüft sie beim Prüfdienst und erzeugt auf Wunsch eine lesbare Ansicht.
- [`save_resource`](workflow_step/save_resource.md) — Legt eine Datei aus `${vars.sourceKey}` dauerhaft als Ressource einer (Ziel-)App ab.
- [`remote_call`](workflow_step/remote_call.md) — Delegiert an einen skill-bereitgestellten Dienst in einem **eigenen Prozess** (Berechtigung `net:plugin:<host>`).
- [`solve`](workflow_step/solve.md) — Löst ein gespeichertes Optimierungsmodell und liefert die beste gefundene Zuteilung als Zeilen (ADR 0147/0148).
- [`js_transform`](workflow_step/js_transform.md) — Führt eine **gespeicherte** Rechenvorschrift einer App in der QuickJS-Sandbox aus (ADR 0068).
- [`parse_file`](workflow_step/parse_file.md) — Liest eine Datei über die Parser-Registry zu **Zeilen** unter `${vars.resultKey}` — ohne zu schreiben.
- [`html_extract`](workflow_step/html_extract.md) — Liest eine HTML-Seite über Selektoren zu **Zeilen** — deklarativ, ohne Browser.
- [`ocr_extract`](workflow_step/ocr_extract.md) — Zieht reinen Text aus einem Dokument einer (Ziel-)App (OCR / PDF-Textebene).
- [`ai_vision_extract`](workflow_step/ai_vision_extract.md) — Zieht strukturierte Felder direkt aus einem (Scan-)Dokument einer (Ziel-)App.

## Design-Leitfäden

- [`seiten-anatomie`](design/seiten-anatomie.md) — Seitenarten statt eines Rezepts: Jede Seite folgt dem Muster ihrer Aufgabe — und sechs Regeln für alle: Seitenkopf mit Hauptaktion, Kacheln nur mit Ziel, eine Hauptliste, Stammdaten mit Dialog, keine Seite aus Verweisen, füllen oder scrollen.
- [`element-wahl`](design/element-wahl.md) — Welcher Baustein für welchen Zweck — je Baustein wann ja und wann nein (Seitenkopf, Kachel, Kennzahlen-Gruppe, Reiter, Detailkarte, Verlauf, Zustand, Fortschritt) und welche Diagrammform zu welcher Frage gehört.
- [`feinschliff`](design/feinschliff.md) — Die Abhakliste vor dem Abschluss: lesbare Auswahlwerte, Status als Plakette, Formate, Leertexte, höchstens sieben Spalten, keine Lösch-Zeilen, eine Hauptaktion, Kacheln mit Ziel, Diagramme ohne feste Farben, gegliederte Formulare, Menü-Icons und ein Theme mit Stil — je Punkt ein Beispiel.
- [`sprache-und-microcopy`](design/sprache-und-microcopy.md) — Titel benennen das Ergebnis, Labels sind kurz und deutsch, Leerzustände sagen den nächsten Schritt — und nirgends steht Platzhaltertext.
- [`theme-und-farbe`](design/theme-und-farbe.md) — Preset nach Domäne wählen, Akzentfarbe als Signal statt Dekor einsetzen — und alles muss im Dark-Mode lesbar bleiben.
- [`aufgaben-im-workflow`](design/aufgaben-im-workflow.md) — Wenn ein Mensch in einem Ablauf etwas prüfen, ausfüllen oder freigeben soll: der Schritt legt fest, was er sieht und zurückgibt, eine Seite stellt es dar, „Meine Aufgaben“ zeigt, was wartet.
- [`fachregeln`](design/fachregeln.md) — Was immer gelten muss, steht im Datenmodell — bedingte Pflicht, Prüfungen über mehrere Felder, Statusketten, Protokolle, die man nicht ändern kann. Die Datenbank hält es an jedem Weg.
- [`zeilenrechte`](design/zeilenrechte.md) — „Jeder Geselle sieht nur seine Zeiten“: eine Regel am Datenmodell, die die Datenbank an jedem Weg durchsetzt — Seite, Suche, Auswahlliste, Historie und selbst geschriebenes SQL.
- [`agenten-im-blick`](design/agenten-im-blick.md) — Was die Agenten des Core getan haben, wie oft ein Mensch eingreifen musste und was es kostet: zwei Datenquellen liefern Läufe und Kennzahlen als Zeilen, die jedes Element zeigt — Kennzahl, Diagramm, Tabelle, Zeitachse.

## Branchen-Leitfäden

- [`lebensmittel`](branche/lebensmittel.md) — Dorfladen, Hofladen, Bäckerei-Theke: Mindesthaltbarkeits- vs. Verbrauchsdatum, die 14 Hauptallergene, HACCP-Protokolle, die man nicht überschreibt, und Bestellen in Gebinden.
- [`handwerk`](branche/handwerk.md) — Dachdecker, Maler, Elektriker: Lohnanteil nach § 35a EStG auf der Rechnung, Regie- vs. Pauschalarbeiten mit abgezeichnetem Stundenzettel, Aufmaß als Grundlage der Mengen.
- [`planungsbuero`](branche/planungsbuero.md) — Architektur- und Ingenieurbüros: HOAI-Leistungsphasen mit ihren Anteilen, Pläne mit Index statt Überschreiben, Abschlagsrechnungen nach erbrachter Leistung.

## Anleitungen

- [`abfrage-trigger`](anleitung/abfrage-trigger.md) — Einen Workflow starten, sobald es bei einer anderen Anwendung (Jira, Microsoft 365, ein Shop) etwas Neues gibt — ohne öffentliche Adresse: Morfira fragt in einem Takt nach.
- [`konnektor-vorlagen`](anleitung/konnektor-vorlagen.md) — Eine fertige Anbindung an Jira Cloud oder Microsoft Graph (Mail, Kalender) aus einer Vorlage anlegen — oder eine eigene REST-API als Vorlagen-Datei weitergeben.
- [`agenten-anbinden`](anleitung/agenten-anbinden.md) — Einen KI-Agenten (Claude, Claude Code, ChatGPT, Copilot Studio) mit Morfira verbinden — per Anmeldung (OAuth) oder Token, mit den Rechten der eigenen Person.
