# Abruf im Takt (`abfrage-trigger`)

> Einen Workflow starten, sobald es bei einer anderen Anwendung (Jira, Microsoft 365, ein Shop) etwas Neues gibt — ohne öffentliche Adresse: Morfira fragt in einem Takt nach.

## Überblick

Ein Webhook braucht eine Adresse, die die Gegenstelle aus dem Internet erreicht. Steht Morfira im Büronetz, geht es andersherum: Der Auslöser **Abruf im Takt** ruft in einem Takt eine **lesende** Operation eines Connectors (Verbindungen → REST-API → Operationen), merkt sich, wie weit er gelesen hat, und startet je neuem Element einen Lauf (oder einen Lauf je Abruf mit allen neuen).

**Einrichten:** Workflow-Editor → Auslöser „Abruf im Takt“ → App des Connectors, Connector, Operation und ihre Werte → wie sich der Trigger merkt, was neu ist → Takt, Läufe, erster Abruf. Im Lauf steht das Element unter `${vars.item}` (je Stapel `${vars.items}`), dazu `${vars.poll}` mit Connector, Operation und Zeitpunkt.

**Drei Arten, sich zu merken, was neu ist:**
- **Zeitstempel-Marke** — der höchste gesehene Wert eines Felds (etwa `fields.updated`) geht beim nächsten Abruf als Parameter zurück, um die Überlappung früher. Die Operation muss nach diesem Feld **aufsteigend** sortieren (Jira: `ORDER BY updated ASC`). Ein Element, das sich wieder ändert, kommt wieder. Ein Zeitstempel ohne Zeitzone gilt in der eingestellten Zone (Vorgabe Europe/Berlin), ein reines Datum als ganzer Tag; ein Element aus der Zukunft wird zugestellt und gemerkt, die Marke folgt ihm nicht.
- **Folgeadresse / Delta-Marke** — die letzte Seite nennt, wo es weitergeht (Microsoft Graph: `@odata.deltaLink`). Gespeichert und gefolgt wird nur einer Adresse auf Host **und Pfad** der Operation, ohne Anmeldung.
- **Kennungen** — für eine schlichte Liste: neu ist, wessen Kennung noch nicht gemerkt ist.

**Zustellung mindestens einmal:** Ein Element kann zweimal einen Lauf bekommen — in der Überlappung, nach „Stand zurücksetzen“, wenn die Gegenstelle es noch einmal liefert — und wenn ein Lauf durch einen Neustart abbricht: Er wird einmal neu gestartet, und was er schon getan hatte, geschieht zweimal. Der Ablauf muss das vertragen (etwa: erst nachsehen, ob es den Datensatz schon gibt, dann anlegen). Bricht auch der zweite Versuch ab, wartet das Element im Zustand: „Erneut zustellen“ oder „Element verwerfen“.

**Zustand:** Unter dem Auslöser stehen letzter und nächster Abruf, der Stand, der letzte Fehler, angelegte Läufe und die jüngsten Abrufe; „Jetzt abrufen“, „Stand zurücksetzen“ und „Angelegte Läufe verwerfen“ (mit Rückfrage). Scheitert der Abruf, wartet der Trigger jedes Mal länger (bis sechs Stunden) und nie kürzer, als die Gegenstelle mit Retry-After verlangt — auch „Jetzt abrufen“ fragt dann ausdrücklich nach, und weder das noch „Stand zurücksetzen“ hebt die Pause auf; nach fünf Fehlschlägen, bei abgelehnter Anmeldung oder ausgeschaltetem Connector meldet der Betriebs-Check eine Störung.

**Ändern:** Takt, Überlappung, Zeitzone, Grenzen und Zustellung lassen sich jederzeit ändern. Wer Connector, Operation, Werte oder die Felder des Stands ändert, wird gefragt: Der Stand beginnt dann „ab jetzt“.

## Voraussetzungen & Grenzen

- Takt mindestens 60 Sekunden. Je Abruf höchstens die eingestellten Elemente (Vorgabe 100, bis 500) und Seiten (Vorgabe 10, bis 50); ein Abruf dauert höchstens 60 Sekunden; höchstens vier Abrufe laufen gleichzeitig. Was darüber hinausgeht, kommt beim nächsten Takt — nichts geht verloren.
- Ist der Workflow ausgeschaltet, warten angelegte Läufe höchstens sieben Tage, dann verfallen sie. Eingeschaltet verfällt nichts: Wartet ein angelegter Lauf länger als sieben Tage, meldet der Betriebs-Check eine Störung. Löschen verwirft angelegte Läufe und den Stand sofort.
- **Erster Abruf „ab jetzt“** (Vorgabe) setzt nur den Stand und stellt nichts zu. „Alles Vorhandene“ stellt den Bestand zu — begrenzt je Takt, nie tausende Läufe auf einmal.
- Nur Operationen, die lesen. Wird eine Operation später auf „schreibt“ gestellt, hält der Trigger an.
- Ein neuer Workflow mit Abruf im Takt ist ausgeschaltet — auch der, den der Assistent anlegt, und jeder, der ohne ausdrückliches Einschalten über die Schnittstelle entsteht (dasselbe gilt für Ereignis und Zeitplan). Einschalten tut ein Mensch — im Editor oder mit dem Bestätigungscode, den der Server dem Assistenten anhängt; ein fremder Agent über MCP kann es nicht. Die Läufe verantwortet, wer den Workflow zuletzt gespeichert hat.
- Gegen Jira und Microsoft Graph ist das Verhalten nicht geprüft — nur gegen nachgebaute Test-Server.

## Beispiele

### Beispiel 1: Jira: geänderte Vorgänge

Mit der Vorlage „Jira Cloud“ (Verbindungen → REST-API → Aus Vorlage): Operation „Vorgänge geändert seit“. Auslöser: Zeitstempel-Marke, Feld `fields.updated`, Parameter `seit_ms`, Kennung `key`, Überlappung 600 s. Der Parameter ist eine Zahl — der Trigger setzt Millisekunden seit 1970 ein, und JQL liest eine Zahl ohne Anführungszeichen genau so, unabhängig von der Zeitzone des Kontos (ein Datum in Anführungszeichen kennt höchstens Minuten und gilt in der Zeitzone des Kontos). Gegen Jira ungeprüft.

### Beispiel 2: Microsoft Graph: neue Mails

Mit der Vorlage „Microsoft Graph“: Operation „Neue und geänderte Mails eines Ordners (Delta)“ (`GET /users/{postfach}/mailFolders/{ordner}/messages/delta`, Ergebnis-Pfad `value`, Blättern „nächste Adresse“ über `@odata.nextLink`). Auslöser: Folgeadresse, Pfad `@odata.deltaLink`. Gelöschte oder verschobene Mails kommen mit `@removed` — eine Bedingung im Ablauf lässt sie aus.

## Tipps & Stolperfallen

- Doppelte vertragen: Mit „Datensatz anlegen oder ändern“ (Schlüssel = Kennung des Elements) wird aus einem doppelten Lauf ein zweites Speichern desselben Datensatzes.
- Viel auf einmal? „Je Stapel“ startet einen Lauf mit allen neuen Elementen statt vieler einzelner.
- „Übersprungen“ im Protokoll heißt: Die Läufe des letzten Abrufs sind noch nicht abgearbeitet — es wird erst wieder abgefragt, wenn sie durch sind.
