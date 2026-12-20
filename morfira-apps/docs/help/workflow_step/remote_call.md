# Out-of-Process-Schritt (`remote_call`)

> Delegiert an einen skill-bereitgestellten Dienst in einem **eigenen Prozess** (Berechtigung `net:plugin:<host>`).

## Überblick

Der Landeplatz für alles, was außerhalb des Backend-Prozesses laufen muss — ein Browser-Dienst für Seiten, die ihren Inhalt erst per JavaScript aufbauen, eine Spezial-Bibliothek, ein Fremdsystem mit eigenem Protokoll. Das Backend sendet `{ step, input, params }` an die **manifest-fixe** Adresse des Skills und legt dessen `output` unter `${vars.resultKey}` ab. Prozessgrenze = Sicherheitsgrenze: Ein abstürzender oder lahmer Dienst kippt nur diesen Schritt.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `step` | `step` | string | ja | – | stepKey der Remote-Step-Definition des Skills. |
| `sourceKey` | `sourceKey` | string | – | – | Variable, deren Wert als `input` mitgeht (Punkt-Pfade erlaubt). |
| `params` | `params` | object | – | – | Token-aufgelöste Parameter für den Dienst. |
| `targetAppId` | `targetAppId` | number | – | – | App für das Dienst-Token; ohne Angabe das instanzweite. |
| `resultKey` | `resultKey` | string | ja | – | Variable für die Antwort des Dienstes. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Eine JavaScript-Seite über einen Browser-Dienst lesen

```json
{ "type": "remote_call", "step": "browser_task", "params": { "url": "${vars.seite}" }, "resultKey": "zeilen" }
```

## Tipps & Stolperfallen

- Der Dienst wird nur erreicht, wenn sein Skill **aktiv** ist und einen `net:plugin:<host>`-Grant auf genau diese Adresse hält — die Adresse steht im Manifest und ist nicht über Tokens beeinflussbar.
- Für **statische** Seiten ist `html_extract` der einfachere Weg: kein zusätzlicher Dienst, kein Browser.

## Verwandte Elemente

- html_extract – statische Seiten
- js_transform – Rechnen in der Sandbox
