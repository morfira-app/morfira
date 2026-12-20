[English](SECURITY.md) · **Deutsch**

# Sicherheitsrichtlinie / Security Policy

## Lücken melden

Bitte melde Sicherheitslücken **vertraulich**, nicht als öffentliches Issue:

1. **GitHub (bevorzugt):** im Repository unter *Security → Report a vulnerability*
   (Private Vulnerability Reporting).
2. **E-Mail:** `kontakt@morfira.de`, wenn du kein GitHub-Konto hast. Bitte „Sicherheit“ in den Betreff.

Hilfreich sind: betroffener Teil (Apps, Core, Solver, Bündel und Skripte), Stand (Version oder Commit), Schritte
zum Nachstellen, mögliche Auswirkung. Wir bemühen uns, den Eingang innerhalb von fünf Werktagen zu bestätigen.
Morfira ist eine **Vorschau** und wird von einer Person betreut; feste Reaktionszeiten gibt es nicht.

## Unterstützte Versionen

Unterstützt wird nur der jüngste veröffentlichte Stand. Korrekturen erscheinen mit dem nächsten Stand; ältere
Stände bekommen keine eigenen Korrekturen.

Das gilt auch für die fertigen Abbilder einer Version. Sie enthalten neben Morfira unveränderte Pakete ihrer
Linux-Distribution (Liste je Abbild unter `/usr/share/doc/morfira/packages.tsv` und am Release). Ein Abbild wird
einmal zur Veröffentlichung gebaut und danach nicht nachgebaut: Eine Sicherheitskorrektur der Distribution kommt
erst mit der nächsten Version von Morfira. Die Basisabbilder sind per Digest festgelegt, ein eigener Bau desselben
Stands enthält also dieselben Pakete. Wer eine Korrektur früher braucht, hebt sie mit `scripts/base-images.sh
--update` an und baut selbst (`MORFIRA_IMAGES=build`, siehe [`docs/BACKUP-UPGRADE.de.md`](./docs/BACKUP-UPGRADE.de.md)).

## Vertrauensstufen

Wer was darf, bestimmt, wie weit ein Fehler reicht. Morfira unterscheidet:

| Stufe | Was sie kann | Folgerung |
|---|---|---|
| **Instanz-Admin** | Plugins, Code-Schritte, SQL-Anbindungen, Modelle, MCP-Server und Konten einrichten; Rechte an Agenten vergeben | entspricht **Codeausführung auf dem Server** — nur Personen, denen du den Server anvertrauen würdest |
| **App-Verwalter** | Seiten, Abläufe, Daten und Agenten der eigenen App bauen und beaufsichtigen | kann Agenten bauen, ihnen aber keine Werkzeuge, kein Wissen, keine Modelle und keine MCP-Server geben — das tut nur der Instanz-Admin |
| **Anwender** | sehen und ändern, was die Seiten ihrer Rollen anbieten | — |
| **Entwicklungsmodus** | Vorgabe des Bündels (`ENVIRONMENT=development`): Dev-Login, Start-Wächter warnen nur, Platzhalter-Schlüssel gelten | **nur auf dem eigenen Rechner.** Für den Betrieb das Overlay `docker-compose.morfira.prod.yml` — erst damit sind die Start-Wächter hart und der Dev-Login gesperrt |

## Was Morfira absichert — und wie weit

Stand dieser Vorschau, am Code geprüft. Jede Zusage nennt ihre Grenze.

- **SQL-Anbindungen sind nur lesend.** Apps lässt nur eine einzelne `SELECT`/`WITH`-Anweisung ohne gesperrte
  Funktionen durch; der Core öffnet die Transaktion zusätzlich `READ ONLY`.
- **Freigaben für schreibende KI-Aktionen** (Core): Aktionen, die nach außen schreiben, laufen über einen
  Genehmigungs-Workflow. *Grenze:* Freigabe-Regeln können vorab freigeben, und der Schutz lässt sich über
  Agenten-Nachrichten, Ereignisse und das agentweite Gedächtnis umgehen (Prompt-Injection, s. u.). Eine
  Freigabe-Regel darf ohne Bedingungen angelegt werden und bis zu 1000 Aufrufe am Tag vorab freigeben. Erklärt ein
  fremder MCP-Server ein Werkzeug als nur lesend (`readOnlyHint`), glaubt der Core das; ein schreibendes Werkzeug
  liefe dann ohne Freigabe. Ein Admin kann die Einstufung nur verschärfen.
- **Abgestufte Bestätigung für KI-Aktionen** (Apps): Löschen und Aktionen mit Außenwirkung verlangen einen Code, den
  der Mensch selbst schreibt. In einer neuen App gilt das ab Werk für jede Aktion. *Grenze:* Wo das je App
  ausgeschaltet ist — und in Apps, die vor dieser Werkseinstellung angelegt wurden —, führen der Assistent der App,
  der Bau-Assistent und fremde Agenten mit dem Recht, Aktionen auszulösen, einfache Aktionen sofort aus. Datenänderungen lassen sich je Lauf zurücknehmen, auch die eines Ablaufs — nicht
  aber, was nach außen ging.
- **Prüfung ausgehender Adressen** (Apps): HTTP-Schritte, Webhooks und Plugin-Aufrufe lösen den Host auf und
  sperren private und interne Netze. *Grenze:* DNS-Rebinding (zwischen Prüfung und Abruf) bleibt offen; im Core
  werden Webhook-, MCP- und Modell-Adressen nicht geprüft.
- **Geheimnisse liegen verschlüsselt** (AES-256-GCM in Apps, Fernet im Core) oder als Verweis. *Ausnahme:* Die
  `database_url` des Core-Werkzeugs `sql_query` liegt im Klartext und erscheint in Freigaben, Ereignissen und
  Benachrichtigungen.
- **Anmeldung:** Apps arbeitet mit Bearer-Token (JWT) und Widerruf, dazu lokale Konten, OIDC oder LDAP. Der Core
  kennt kein JWT; er arbeitet mit API-Schlüsseln.
- **Rechte je Zeile** (Apps): Eine Tabelle kann festlegen, dass jede Person nur ihre Zeilen sieht und benannte
  Rollen alle. Die Datenbank setzt das an jedem Weg durch (Zeilenregeln von PostgreSQL) — Seite, Suche,
  Auswahlliste, Historie und selbst geschriebenes SQL; ohne Angabe, wer fragt, zeigt eine geschützte Tabelle nichts.
  Assistent, „Heute“, Routinen und der Agent einer Person sehen die Zeilen dieser Person, der Agent nie als
  Verwalter; ein MCP-Zugang ohne Person sieht keine, bis der Instanz-Admin ihm „Alle Zeilen“ gibt.
  *Grenze:* Nur mit getrennten Datenbank-Rollen. Verwalter der App, Instanz-Admins, Abläufe, Zeitpläne, Webhooks und
  Aktionen „mit Systemsicht“ sehen alle Zeilen; was sie an Menschen weitergeben (Aufgaben, Benachrichtigungen,
  Mails), verantwortet ihr Verfasser. Ein Wert in einem eindeutigen Feld verrät, dass es eine unsichtbare Zeile gibt, und ein Verweis auf eine
  unsichtbare Zeile wird angenommen. Gespeicherte KI-Antworten und Lauf-Ergebnisse überdauern eine Rechteänderung.
  Rechte je Feld gibt es nicht.
- **Ratenbegrenzung** im Prozessspeicher (geht beim Neustart verloren); im Core mit Lücken.
- **Schutz personenbezogener Daten vor dem Modell** (Core): je Setup einzuschalten. Erkannt werden Muster für
  E-Mail, IBAN, Kreditkarte, IP-Adressen und Telefonnummern — **keine Namen, keine Anschriften**. Bilder und
  PDF-Scans sind ausgenommen, Embeddings ungeschützt.
- **Plugins** werden bei der Registrierung statisch untersucht — das Ergebnis ist ein Bericht, keine Sperre.
  Code-Ausführung (ab Werk aus) läuft in einem Subprozess; die einzige Grenze ist eine Prüfung des Syntaxbaums.
- **Sicherheitsrelevante Pfade haben Pflicht-Tests** im CI-Gate.

## Bekannte Grenzen dieser Vorschau

Bewusst noch nicht behoben. Wer Morfira betreibt, sollte sie kennen.

| Schwere | Grenze |
|---|---|
| mittel | Das Anmelde-Token liegt im `localStorage` und gilt höchstens 24 Stunden. Das ist eine bewusste Entscheidung: Es reist nur als Header, nie als Cookie, damit der Browser es nicht an fremde Anfragen hängt. Ein Skript, das in die Seite gelangt, könnte es lesen. Dagegen stehen das Abmelden nach 60 Minuten Untätigkeit (im Browser gemessen, einstellbar) und ein zweiter Faktor für lokale Konten — der freiwillig ist und sich nicht erzwingen lässt. |
| mittel | `scripts/enable-tls.sh` stellt den Entwicklungsmodus mit Dev-Login ins lokale Netz; dort warnen die Start-Wächter nur. |
| mittel | `install.sh` mit dem prod-Overlay endet mit HTTP auf allen Schnittstellen; das Core-Frontend sendet keine Content-Security-Policy. |
| mittel | Der Wurzelschlüssel der internen Zertifizierungsstelle liegt unverschlüsselt im Volume. |
| mittel | Prompt-Injection: siehe „Freigaben“ oben. |
| mittel | Freigabe-Regeln ohne Bedingungen und das Vertrauen in `readOnlyHint` fremder MCP-Server: siehe „Freigaben“ oben. |
| mittel | Belege im Core sind befristet: Agentenläufe, Werkzeugaufrufe und entschiedene Freigaben werden nach 90 Tagen gelöscht. Wer eine Freigabe entschieden hat, steht dauerhaft im Audit-Log von Morfira — ohne den Inhalt der Aktion, und nicht für verfallene Freigaben. |
| mittel | SSRF: siehe „Prüfung ausgehender Adressen“ oben. |
| mittel | Klartext-`database_url` im Core: siehe „Geheimnisse“ oben. |
| mittel | Keine Rechte je Feld („Kostensatz nur für den Meister“); eine heikle Spalte gehört bis dahin in eine eigene Tabelle mit Zeilenregel. |
| niedrig | Rechte je Zeile: eindeutige Felder und Verweise verraten unsichtbare Zeilen — siehe „Rechte je Zeile“ oben. |
| niedrig–mittel | Die Identität ist der Benutzername, über alle Anmeldewege gleich. Zwei Anbieter mit demselben Namen meinen dieselbe Person. |
| — | Code-Sandbox und Plugin-Scan: siehe oben. |
| — | Schutz personenbezogener Daten nur über Muster: siehe oben. |
| niedrig | Der Solver hat ab Werk keine Anmeldung und ruft jede angegebene Rückruf-Adresse auf; er ist nur im internen Netz des Bündels erreichbar. |
| — | Updates werden aus dem Quelltext gebaut; die Update-Quelle wird nicht über eine Signatur geprüft. |
| niedrig | Kleinere Lecks in Betriebsskripten und Sicherungen, Lücken der Ratenbegrenzung im Core, eine unvollständige Sperrliste der Leserolle, Pfad-Token im nginx-Log, kleine Abweichungen bei OIDC/OAuth. |

Was Morfira ab Werk nach außen schickt (Update-Prüfung, Sprachdaten der Texterkennung), steht im README unter
„Was nach außen geht“.
