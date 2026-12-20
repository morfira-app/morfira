[English](README.md) · **Deutsch**

# Out-of-Process-Plugin-Service (Referenz)

Agentic Low Code, **Stufe C / AL6** (ADR 0032).

Ein **Plugin-Service** ist ein eigenständiger Container/Prozess, der echten, sprach-agnostischen Code
ausführt. Morfira delegiert über den `remote_call`-Step an ihn — die **Prozessgrenze ist die
Sicherheitsgrenze**: ein Absturz/Timeout des Services degradiert nur den Step (`status:'error'`),
bringt nie das Backend um. Single-Tenant-Philosophie: **der Betreiber betreibt seine eigenen
Plugin-Services.**

## Contract (`x-morfira-plugin-contract: 1`)

| Methode | Pfad      | Body                                                | Antwort |
|---------|-----------|-----------------------------------------------------|---------|
| GET     | `/health` | —                                                   | `200 { "ok": true }` |
| POST    | `/`       | `{ "step": "<stepKey>", "input": <json\|null>, "params": <obj> }` | `200 { "output": <json> }` (Erfolg) bzw. `200 { "error": "<msg>" }` (Fachfehler ⇒ Step-Fehler) |

Optional `Authorization: Bearer <token>` — Morfira schickt das Token aus
`skill_remote_step.secret_ref` (Secrets-Seam, nie Klartext im Manifest).

## Lokal starten

```bash
PLUGIN_TOKEN=geheim node examples/plugin-service/server.mjs   # Default-Port 8080
```

## In Morfira anbinden (Skill)

Ein Skill stellt den Remote-Step über den `remote-step`-Seam bereit und deklariert die
`net:plugin:<host>`-Capability:

```json
{
  "meta": { "key": "geocode-plugin", "version": "1.0.0", "name": "Geocode Plugin" },
  "provides": [
    {
      "seam": "remote-step",
      "content": {
        "stepKey": "uppercase-field",
        "serviceUrl": "http://plugin-service:8080/",
        "secretRef": "env:APP_SECRET_PLUGIN_TOKEN"
      }
    }
  ],
  "requires": ["seam:register:remote-step", "net:plugin:plugin-service"]
}
```

Das Apps-Backend liest den Verweis `env:APP_SECRET_PLUGIN_TOKEN` aus **seiner** Umgebung (derselbe
Wert wie `PLUGIN_TOKEN` beim Dienst). Ein `env:`-Verweis liest nur freigegebene Variablen — `APP_SECRET_*`
oder was `SECRET_ENV_ALLOW` nennt (ADR 0164). Besser ist `db:PLUGIN_TOKEN` aus dem verschlüsselten Store.

Nach **Aktivieren** des Skills (Capability-Zustimmung) ist der `remote_call`-Step in jeder Aktion
nutzbar: `remote_call { step: "uppercase-field", sourceKey: "rows", resultKey: "out", params: { field: "name" } }`.

## Deployment

Der Plugin-Service ist **kein** Teil des Morfira-Kern-Stacks. Der Betreiber stellt ihn neben dem
Backend bereit (eigener `docker-compose`-Service, Health-Check wie das Backend) — siehe den
Plugin-Service-Block in [`DEPLOYMENT.de.md`](../../DEPLOYMENT.de.md). Interne Hosts (Docker-Netz) sind
erlaubt: die Ziel-Allowlist ist die `net:plugin:<host>`-Capability, nicht ein IP-Blocklist; einzig
die Link-Local-/Metadaten-Range (169.254/fe80) ist immer blockiert.
