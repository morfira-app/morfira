# E-Rechnung lesen (`e_invoice_read`)

> Liest eine eingehende E-Rechnung — XRechnung/EN 16931 als XML (CII oder UBL) oder ein PDF mit eingebetteter Rechnung (ZUGFeRD/Factur-X) — nach BT-Nummern, prüft sie beim Prüfdienst und erzeugt auf Wunsch eine lesbare Ansicht.

## Überblick

**Vor OCR und Vision:** Eine E-Rechnung ist schon strukturiert — sie zu raten wäre schlechter als sie zu lesen. Der Schritt erkennt selbst, was vorliegt: reine XML, ein PDF mit `factur-x.xml`/`xrechnung.xml`/`zugferd-invoice.xml` oder **keine** E-Rechnung. Im letzten Fall bricht er nicht ab, sondern liefert `kind: "none"` mit Grund — dahinter folgt `ai_vision_extract` (Bedingung auf `${vars.eingang.kind}`).

**Die Angaben** stehen unter `invoice` mit denselben BT-Schlüsseln wie beim Erzeugen (`BT-1` Nummer, `BT-27` Verkäufer, `BG-25` Positionen), dazu was nur eine fremde Rechnung trägt: Summen (`BT-106` … `BT-115`), die volle Steueraufschlüsselung (`BG-23`), Nachlässe je Position (`BG-27`/`BG-28`). Beträge sind Zahlen. Das Wichtigste steht zusätzlich vorn: `invoiceNumber`, `seller`, `payable`, `currency`, `dueDate`.

**Gelesen wird, was die Rechnung sagt** — Summen werden nicht neu gerechnet. Passen sie nicht zu den Positionen, steht eine Warnung mit der Regel des Prüfers in `issues` (`BR-CO-10/13/14/15/16`). Elemente, die die Norm nicht kennt (Erweiterungen, Factur-X EXTENDED), stehen mit Pfad in `unread` — nichts verschwindet still.

**Das Urteil** (`status`): `valid` (Prüfdienst nimmt an), `invalid` (lehnt ab — **kein Abbruch**: wer eine Rechnung zurückweist, braucht ihren Inhalt) oder `not_checked`. `validation: "off"` fragt keinen Prüfdienst, `"required"` bricht ohne ihn ab.

**Das Original** bleibt unverändert. `sha256` ist seine Prüfsumme; stammt die Datei aus einer gespeicherten Ressource, vergleicht der Schritt sie mit der beim Ablegen gespeicherten (Fehler-Hinweis `MORFIRA-READ-CHECKSUM`, wenn sie abweicht).

## Voraussetzungen & Grenzen

- Gelesen werden UBL 2.1 (Invoice, CreditNote) und CII D16B nach EN 16931, also XRechnung und Factur-X/ZUGFeRD 2.x. ZUGFeRD 1.0 erkennt der Schritt und meldet es als `none`.
- Fremde XML mit DOCTYPE oder Entitäten wird nicht gelesen (`none`) — eine E-Rechnung braucht beides nie.
- Eingebettete Anlagen (`BT-125`) stehen nicht in `invoice`, sondern als Datei-Hüllen in `attachments` — `save_resource` mit `sourceKey: "eingang.attachments.0"` legt eine ab.
- Die Ansicht (`render: true`) setzt jeden Wert der Rechnung als Text; Platzhalter wie `${…}` aus einer fremden Rechnung werden nie ausgewertet.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | – | – | Die App, aus der die gespeicherte Datei stammt (bei `file.source: "resource"`, dem Regelfall nach einem Eingangskanal). |
| `file` | `file` | Objekt | ja | – | Die eingehende Rechnung: `{ "source": "resource", "resourceId": "${vars.resourceId}" }` (mit `targetAppId`) oder `{ "source": "var", "sourceKey": "datei" }`. |
| `validation` | `validation` | "auto" \| "required" \| "off" | – | `auto` | `auto`: prüfen, wenn ein Prüfdienst da ist; `required`: ohne Prüfdienst abbrechen; `off`: nicht prüfen. |
| `render` | `render` | boolean | – | `false` | Lesbare Ansicht als PDF unter `resultKey.view` (Datei-Hülle für `save_resource`/`send_email`). |
| `resultKey` | `resultKey` | string | ja | – | Erhält `{ kind, invoiceNumber, seller, payable, currency, dueDate, status, invoice, attachments, issues, unread, sha256, … }`; bei keiner E-Rechnung `{ kind: "none", reason, sha256 }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Rechnungseingang per Mail: erst lesen, sonst OCR

Workflow auf `resource:uploaded` (Eingangskanal), erster Schritt:

```json
{ "type": "e_invoice_read", "targetAppId": 3, "file": { "source": "resource", "resourceId": "${vars.resourceId}" }, "resultKey": "eingang" }
```

Dann eine Bedingung auf `${vars.eingang.kind}` — bei `e-invoice` die Angaben übernehmen, bei `none` weiter mit `ai_vision_extract`.

## Vertiefung

<details>
<summary>Zusätzliche Schlüssel einer gelesenen Rechnung</summary>

**Summen (BG-22):** `BT-106` Positionen · `BT-107` Nachlässe · `BT-108` Zuschläge · `BT-109` netto · `BT-110` Steuer · `BT-111` Steuer in Steuerwährung · `BT-112` brutto · `BT-113` gezahlt · `BT-114` Rundung · `BT-115` Zahlbetrag.

**Steuer (BG-23):** `[{ BT-116 Basis, BT-117 Betrag, BT-118 Kategorie, BT-119 Satz, BT-120/121 Befreiungsgrund }]`. Kategorien neben S/Z/E/AE: `K` innergemeinschaftlich, `G` Ausfuhr, `O` nicht steuerbar, `L`/`M` Kanaren/Ceuta.

**Je Position:** `BT-131` Nettobetrag · `BT-147` Preisnachlass · `BG-27`/`BG-28` Nachlässe/Zuschläge · `BT-157` Artikelkennung · `BT-158` Klassifikation · `BT-159` Herkunftsland · `BT-128` Objektkennung.

**Weitere:** `BT-6` Steuerwährung · `BT-7`/`BT-8` Steuerdatum · `BT-14`–`BT-18` Bezüge (Auftrag, Lieferschein, Ausschreibung, Objekt) · `BT-19` Buchungsreferenz · `BG-10` Zahlungsempfänger (`BT-59`–`BT-61`) · `BG-11` Steuervertreter (`BT-62`–`BT-69`) · Karte (`BT-87`/`BT-88`) · Lastschrift (`BT-89`–`BT-91`).

Darf ein BT mehrfach vorkommen, im Vertrag aber nur einfach (Verkäuferkennung `BT-29`, Klassifikation `BT-158`), steht der erste Wert unter dem Schlüssel und jeder weitere in `BT-29*` als Liste.

</details>

<details>
<summary>Meldungen beim Lesen</summary>

`BR-CO-*` (Warnung): Summen passen nicht zu den Positionen. `MORFIRA-READ-UNREAD` (Hinweis): Elemente außerhalb der Norm, siehe `unread`. `MORFIRA-READ-CHECKSUM` (Fehler): Die gespeicherte Datei hat sich seit dem Ablegen verändert. `MORFIRA-NO-SCENARIO` (Warnung): Für diese Spezifikation (`BT-24`) hat der Prüfdienst keine Regeln. Dazu die Meldungen des Prüfdienstes mit ihren Regelnummern.

</details>

## Verwandte Elemente

- ai_vision_extract – wenn es keine E-Rechnung ist
- save_resource – Ansicht, Anlagen oder Prüfbericht ablegen
- e_invoice – E-Rechnung erzeugen
