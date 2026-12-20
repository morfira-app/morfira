[English](README.md) · **Deutsch**

# Gemeinsame Testfälle der PII-Erkennung

`erkennung-testfaelle.json` legt fest, was die Suite als personenbezogenes Muster erkennt:
Telefonnummer, IBAN, Kreditkarte, E-Mail, IPv4, IPv6. Zwei Implementierungen laufen dagegen:

| Wer | Implementierung | Test |
|---|---|---|
| Morfira Core | `morfira-core/backend/app/gateway/pii.py` (Content-Guardrail, Werkzeug-Protokoll) | `morfira-core/backend/tests/test_pii_gemeinsame_testfaelle.py` |
| Morfira | TypeScript-Port an der Engstelle `llm-client.ts` | liest dieselbe Datei |

Entscheidung und Begründung der Regeln: Core ADR-040.

## Aufbau

```json
{
  "version": 1,
  "types": ["email", "iban", "credit_card", "ipv6", "ipv4", "phone"],
  "cases": [
    { "id": "phone-plus49", "text": "…", "types": ["phone"],
      "expect": [{ "type": "phone", "value": "+49 30 1234567" }], "note": "…" }
  ]
}
```

- `types` (oben): alle Typen **in Vorrang-Reihenfolge**. Überlappen sich Treffer verschiedener
  Typen, gewinnt der frühere (eine IBAN wird nicht zusätzlich als Telefon gezählt). Core prüft, dass
  seine `PII_TYPES` genau so lauten.
- Je Fall: `text` wird mit den angefragten `types` durchsucht. `expect` ist die **vollständige**
  Trefferliste in Textreihenfolge — Typ und exakter Wortlaut des Treffers. Leeres `expect` =
  Negativfall: nichts darf erkannt werden. `note` (optional) sagt, warum es den Fall gibt;
  „Grenzfall“ markiert eine bewusste Entscheidung.
- `id` ist eindeutig und bleibt stabil (Test-IDs beider Seiten).

## Regeln für die Pflege

- **Eine Regeländerung beginnt hier**: erst den Fall anlegen oder ändern, dann Core und Apps
  nachziehen. Die CI startet bei jeder Änderung unter `shared/pii/` beide Gates (`changes`-Job in
  `.github/workflows/ci.yml`); Core prüft auch das.
- Testwerte sind neutral: Beispiel-Domains (`example.com`), Test-Kartennummern, Muster-IBANs.
  Keine echten Daten.
- Für die Übertragung nach JavaScript: Ziffern sind `[0-9]`, „Wortzeichen“ sind Unicode-Buchstaben,
  -Ziffern und `_` (Pythons `\w`; in JS `[\p{L}\p{N}_]` mit Flag `u`).

## Einstufung: lokal oder extern

`datenort-testfaelle.json` legt fest, welche Adresse einer KI-Verbindung bzw. eines Modells als
**lokal** (bleibt im Haus) und welche als **extern** gilt — davon hängt ab, ob der PII-Schutz greift.
Zwei Implementierungen derselben Regel laufen dagegen:

| Wer | Implementierung | Test |
|---|---|---|
| Morfira | `packages/builder-shared/src/datenort.ts` (`defaultDataLocation`, Apps ADR 0186) | `packages/builder-shared/src/__tests__/datenort.test.ts` |
| Morfira Core | `morfira-core/backend/app/llm/datenort.py` (`location_of_address`, Core ADR-050) | `morfira-core/backend/tests/test_pii_schutz.py` |

`local` und `external` sind je eine Liste von Adressen. Die Regel liest nur den Text (keine
Namensauflösung): Loopback, private Netze, link-local und Dienstnamen ohne Punkt sind lokal, alles
andere — auch eine leere oder unlesbare Adresse — extern. Was eine Seite **zusätzlich** weiß (Apps:
ein Treiber mit festem Endpunkt; Core: `ollama/` ohne Adresse), prüft sie in ihrem eigenen Test.
