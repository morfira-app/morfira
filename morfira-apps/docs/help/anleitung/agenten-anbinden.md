# Agenten anbinden (`agenten-anbinden`)

> Einen KI-Agenten (Claude, Claude Code, ChatGPT, Copilot Studio) mit Morfira verbinden — per Anmeldung (OAuth) oder Token, mit den Rechten der eigenen Person.

## Überblick

Ein Agent arbeitet in Morfira **im Namen einer Person**: Er darf, was sie darf, nie mehr — ihre Seiten, ihre Rolle, nie als Admin. Was er tut, steht mit ihrem Namen im Protokoll und in der **Aufsicht** (Schild-Symbol in der Kopfzeile); was eine Zustimmung braucht, legt er ihr vor.

**Voraussetzung:** Ein Admin hat persönliche Zugänge erlaubt (Verwaltung → Verbindungen → MCP-Zugänge, „Personen dürfen Zugänge für ihre eigenen Agenten anlegen“), und die App gibt Werkzeuge für Agenten frei (App-Variable `AGENT_TOOLS_ENABLED=true`).

**Zwei Wege zum selben Zugang:**
- **Anmelden (OAuth):** Im Agenten nur die Adresse `https://<instanz>/mcp` eintragen. Er öffnet den Browser, du meldest dich an, siehst, wer fragt, wählst die Laufzeit und stimmst zu.
- **Token:** In „Mein Konto → Agenten“ einen Zugang anlegen und das Token, das genau einmal erscheint, in die Konfiguration des Agenten kopieren. Dort steht für jeden Client der fertige Baustein.

Beide Wege enden nach der gewählten Laufzeit (höchstens 90 Tage), mit einem gesperrten Konto und wenn du den Zugang in „Mein Konto → Agenten“ entziehst. Nach einem Entzug fragen manche Agenten (etwa claude.ai) von selbst neu an; die Zustimmungsseite nennt dann den Entzug, und erlauben kannst du erst nach einem ausdrücklichen Haken.

**Bauen lassen (nur Admins):** Hat der Admin „Agenten von Admins dürfen bauen“ eingeschaltet, bietet „Mein Konto“ bzw. die Zustimmung einem Instanz-Admin das Häkchen „darf bauen“ an — höchstens 7 Tage. Dann legt der Agent Tabellen, Seiten, Aktionen und Workflows an und ändert sie, mit den Werkzeugen des Bau-Assistenten. Jeder Bau läuft mit einem Checkpoint; in der **Aufsicht** steht, was er geändert hat, und „Zum Stand vorher“ setzt die App zurück. Daten, Rechte, Connectoren und Löschen bleiben beim Menschen.

**Was ohne Klick eines Menschen läuft, schaltet der Agent nicht scharf:** Ein Workflow mit Ereignis, Zeitplan oder Abruf im Takt und eine Aktion mit Webhook entstehen **ausgeschaltet**, sobald sie nach außen wirken (senden, löschen, eine schreibende Operation, KI, Aufgaben für Menschen — dieselbe Regel wie bei der Stufe einer Aktion; dazu zählt, ein fremdes System zu lesen, und was der Automatismus auslöst). Den Token eines Webhooks bekommt der Agent nie — den erzeugst du im Aktions-Editor. Neue Schritte mit Außenwirkung an einem eingeschalteten Automatismus, auch an einer Aktion, die ein solcher Workflow aufruft, nimmt der Agent nicht an. Einschalten tust du im Editor. Ein Workflow, den der Agent baut, liegt ganz in seiner App und nutzt nur Connectoren, die die App sehen darf. Ruft ein Automatismus, den ein Agent gebaut oder geändert hat, einen Connector, steht in der **Aufsicht**, welcher Agent ihn wann baute und wer ihn einschaltete.

## Voraussetzungen & Grenzen

- **Eigenes Zertifikat:** Läuft die Instanz ohne Domain (IP oder interner Name), nutzt sie eine eigene Zertifizierungsstelle. Dein Rechner muss ihr vertrauen — sonst scheitert die Verbindung, und Claude Code meldet in `/mcp` „unable to get local issuer certificate“ (bei der Anmeldung „SDK auth failed: unable to get local issuer certificate“). Abhilfe für beide Wege: die Datei von `https://<instanz>/morfira-root.crt` laden und Claude Code mit `NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt` starten.
- **Agenten aus der Cloud** (claude.ai, ChatGPT, Copilot Studio) rufen aus dem Netz ihres Anbieters an. Sie erreichen nur eine Instanz, die mit einer Domain und öffentlichem Zertifikat aus dem Internet erreichbar ist.
- Was ein Agent liest, geht an seinen Anbieter. Ob das im Betrieb gewollt ist, entscheidet der Admin mit dem Schalter.

## Beispiele

### Beispiel 1: Claude Code — mit Anmeldung

```bash
# nur ohne Domain (eigene Zertifizierungsstelle):
export NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt
claude mcp add --transport http morfira https://<instanz>/mcp
claude
```

Dann in Claude Code `/mcp` → `morfira` → Anmelden; der Browser öffnet die Zustimmung.

### Beispiel 2: Claude Code — mit Token und eigenem Zertifikat

```bash
export NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt
claude mcp add --transport http morfira https://<instanz>/mcp --header "Authorization: Bearer <DEIN-TOKEN>"
```

### Beispiel 3: Andere Clients (mcp.json: Cursor, VS Code, MCP Inspector)

```json
{
  "mcpServers": {
    "morfira": { "type": "http", "url": "https://<instanz>/mcp" }
  }
}
```

## Tipps & Stolperfallen

- **claude.ai / Claude Desktop:** Einstellungen → Connectors → eigenen Connector hinzufügen, Adresse `https://<instanz>/mcp`. Die Anmeldung läuft im Browser.
- **ChatGPT:** Developer Mode einschalten, Connector mit der Adresse anlegen, Anmeldung per OAuth.
- **Copilot Studio:** Werkzeug „MCP-Server“, Authentifizierung „API-Schlüssel“ im Header `Authorization` mit `Bearer <Token>` — oder OAuth.
- „unable to get local issuer certificate“? Dem Rechner fehlt das Zertifikat der Instanz — siehe oben. Ein 401 heißt: Token falsch, abgelaufen oder entzogen — oder der Admin hat persönliche Zugänge abgeschaltet.
- **Server aus einer `.mcp.json` im Projekt:** Claude Code fragt beim ersten Start in diesem Ordner, ob es ihn nutzen darf. Wer „ohne“ wählt, sieht `morfira` danach nicht mehr verbunden; `claude mcp reset-project-choices` im Projektordner stellt die Frage neu. Die Datei gilt nur, wenn Claude Code in diesem Ordner startet.
