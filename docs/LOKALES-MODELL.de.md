[English](LOKALES-MODELL.md) · **Deutsch**

# Lokales Modell anbinden (souveräner Betrieb)

> Stand: 2026-06-24. ROADMAP Block 1, Souveränität. **Live end-to-end verifiziert** gegen Ollama
> (`llama3`): `Apps → Core → lokales Modell` trägt, kein Cloud-Call — siehe Schritt 3
> ([`validation/verify-local-model.mjs`](../validation/verify-local-model.mjs)). Die Anbindung ist
> reine Konfiguration — **kein Code**.

## Warum

Heute ruft Morfira Core via litellm noch **OpenAI** (`CORE_OPENAI_API_KEY`) — damit verlassen Daten + KI-
Aufrufe die Kundenumgebung. Echte Souveränität (= das Souveränitäts-Versprechen) entsteht, sobald ein **lokales
Modell** hinter Core läuft: `Apps → Core → lokales Modell`, **kein Byte verlässt das Haus**. litellm spricht
jedes OpenAI-kompatible lokale Backend — Ollama, vLLM, llama.cpp, LM Studio.

## Voraussetzung (einmalig, wenn du loslegst)

Ein lokaler Modell-Server, OpenAI-kompatibel erreichbar. Empfehlung **Ollama** (am einfachsten):

```bash
# 1) Ollama installieren (https://ollama.com) und ein Modell ziehen
ollama pull qwen2.5:7b-instruct        # oder llama3.1:8b, mistral-nemo, …
# 2) Ollama lauscht standardmäßig auf http://localhost:11434 (OpenAI-kompatibel: /v1)
```

> **Netz-Erreichbarkeit aus dem Compose-Stack:** Core läuft im Container und erreicht den Host über
> `http://host.docker.internal:11434/v1` — das Bündel trägt den Namen für Core und Apps ein, auch unter Linux.
> Ollama muss auf allen Interfaces lauschen: `OLLAMA_HOST=0.0.0.0 ollama serve`.

## Bei der Installation

`scripts/install.sh` erledigt Schritt 1 und 2 selbst, wenn Sie bei der Frage nach dem Sprachmodell
`local` wählen: Es fragt die Adresse des Modell-Servers und den Namen des Modells (bei Ollama wie in
`ollama list`). Am Ende trägt `scripts/core-einrichten.sh` das Modell unter dem Namen **`local`** in
Core ein, stuft es ausdrücklich als „im Haus“ ein und fragt es einmal, ob es antwortet. Die Ausgabe
sagt, ob es antwortet — und wenn nicht, was zu prüfen ist. Die Apps nutzen `local` als Standardmodell,
solange in der Verwaltung kein anderes gewählt ist.

Die Angaben stehen in der `.env` (`CORE_LLM`, `CORE_LLM_BASE`, `CORE_LLM_MODEL`,
`APPS_AI_BACKEND_MODEL`). Einen bestehenden Eintrag ändert das Skript nie: Wer Adresse oder Modell
später wechselt, tut das in der Verwaltung unter **KI & Wissen › KI-Modelle › Modelle im Core** — oder
löscht den Eintrag dort und ruft `scripts/core-einrichten.sh` erneut auf.

Die folgenden Schritte brauchen Sie, wenn Sie bei der Installation `later` gewählt haben oder ein
weiteres Modell eintragen.

## Schritt 1 — Modell in Morfira Core registrieren

**In der UI** (empfohlen): `http://localhost:8091/core/` → **Modelle** → *Neu*:

| Feld | Wert (Beispiel Ollama) |
|---|---|
| **Name** | `qwen-local` (frei wählbar — dieser Name erscheint später in den Apps-Dropdowns) |
| **litellm_model** | `openai/qwen2.5:7b-instruct` (Präfix `openai/` = OpenAI-kompatibles Backend) |
| **api_base** | `http://host.docker.internal:11434/v1` |
| **api_key** | leer lassen (Ollama braucht keinen) |
| **Datenort** | `Lokal` — `host.docker.internal` gilt sonst wegen der Punkte im Namen als extern, und personenbezogene Werte gingen nur als Platzhalter an das Modell |

**Oder per API** (gegen Cores Admin-Endpunkt, Key `CORE_ADMIN_KEY` aus der `.env`):

```bash
curl -sS -X POST http://localhost:8091/api/v1/admin/models \
  -H "Authorization: Bearer $CORE_ADMIN_KEY" -H 'Content-Type: application/json' \
  -d '{"name":"qwen-local","litellm_model":"openai/qwen2.5:7b-instruct","api_base":"http://host.docker.internal:11434/v1"}'
```

Prüfen, dass Apps das Modell sieht (es liest Cores `/v1/models`):

```bash
# im Repository-Verzeichnis — admin-Token holen, dann:
curl -sS http://localhost:8081/api/admin/ai/models -H "Authorization: Bearer <APPS_ADMIN_TOKEN>"
# → enthält jetzt {"id":"qwen-local"}
```

## Schritt 2 — als Standardmodell setzen (kein Code)

In Morfira: **Admin – App → Verbindungen → KI-Assistent**:

- **Standardmodell (global):** `qwen-local` wählen → alle KI-Funktionen ohne eigenes Modell nutzen es.
- **Optional je Funktion:** unter *Standardmodelle je Funktion* z. B. Vision auf ein multimodales lokales
  Modell, Klassifikation auf ein kleines/schnelles legen (siehe [`ROADMAP.de.md`](../ROADMAP.de.md) Block 1).

Damit läuft jeder KI-Aufruf über das lokale Modell. **OpenAI bleibt nur Opt-in** (eigener Registry-Eintrag),
ist aber kein Default mehr.

Die so gesetzten Standardmodelle sind die **Standard-KI** — jede App nutzt sie ohne Freigabe. Jedes
**weitere** Modell einer globalen Verbindung (ein anderes Modell, ein Core-Setup) wählt eine App erst
nach der Freigabe in ihrer Verwaltung unter **Datenzugriff** → *Globale KI-Verbindungen* (Apps ADR 0223).

## Schritt 3 — gegenprüfen (One-Shot-Harness)

Die Harness registriert das Modell idempotent, prüft, dass Core **und** Apps es führen, und sendet
eine echte Completion über **genau den Pfad, den Apps nutzt** (`POST /v1/chat/completions`):

```bash
# im Repository-Verzeichnis — Keys aus der Core-.env (API_KEY/ADMIN_API_KEY):
CORE_URL=http://localhost:8000 \
CORE_API_KEY=<CORE_API_KEY> CORE_ADMIN_KEY=<CORE_ADMIN_KEY> \
LOCAL_MODEL_BASE=http://localhost:11434/v1 LOCAL_MODEL=llama3:latest MODEL_NAME=local-ollama \
APPS_URL=http://localhost:8081 \
node validation/verify-local-model.mjs
# → ✅ Souverän: Apps → Core → lokales Modell trägt — kein Cloud-Call nötig.
```

> Verifiziert (2026-06-24) gegen ein laufendes Ollama (`llama3:latest`): Registrierung, `/v1/models`
> und eine echte Antwort des lokalen Modells über den Apps-Pfad — alle grün.

Alternativ der bestehende Harness `node validation/config/model-selection.mjs` (baut eine Mini-App über
das Standardmodell) oder ein echter Bau über das KI-Assistent-Panel (`:8081`).

## Das Embedding-Modell der Wissensbasis

Das Sprachmodell formuliert Antworten, das **Embedding-Modell** entscheidet, welche Abschnitte der
Wissensbasis überhaupt gefunden werden. Ab Werk ist der `hash_embedder` aktiv — er braucht weder
Modell noch Schlüssel, zählt aber nur Buchstaben; der Inbetriebnahme-Status warnt vor jeder
Wissensbasis, die ihn nutzt.

- **Das Bündel bringt den Dienst mit.** `docker-compose.morfira.embedder.yml` startet
  `text-embeddings-inference` als Service `embedder`; Core erreicht ihn als `http://embedder:80/v1`.
  Bei einer laufenden Instanz schaltet `scripts/enable-embedder.sh` ihn dazu (trägt Modell und
  Adresse in die `.env`, wartet auf seine Gesundheit, meldet die Wissensbasis an Core).
- **Installer:** `scripts/install.sh` fragt `CORE_EMBEDDER` ab (`local` | `openai` | `test` | `later`).
  Für `local` sind Base-URL (`CORE_EMBED_BASE`) und Modell (`CORE_EMBED_MODEL`) mit dem
  mitgelieferten Dienst und `intfloat/multilingual-e5-small` vorbelegt, und das Overlay fährt mit.
- **Welches Modell:** Spike V3 hat am eigenen Bestand gemessen (2.623 Abschnitte, 12 Fragen):

  | Modell | MRR | s/100 Abschnitte | RAM im Dienst |
  |---|---|---|---|
  | `intfloat/multilingual-e5-small` *(Voreinstellung)* | 0,604 | **9,7** | 1.659 MB |
  | `BAAI/bge-m3` *(Qualitätsoption)* | **0,715** | 128,2 | 2.758 MB |

  Der Abstand in der Trefferquote bleibt bei Recall@5 unsichtbar (beide 12/12), die Rechenzeit
  unterscheidet sich um das Dreizehnfache. `bge-m3` per `scripts/enable-embedder.sh --model BAAI/bge-m3`.
  **Nicht Ollama als Einbettungs-Dienst:** Es arbeitet Stapel sequenziell ab — derselbe `bge-m3`
  braucht dort 894,9 s je 100 Abschnitte statt 128,2, und sein Abbild wiegt 9,18 GB statt 938 MB.
- **E5 braucht seine Präfixe.** `multilingual-e5-*` ist mit `query: …`/`passage: …` trainiert; ohne
  sie liegt fast jeder Text nahe an jedem anderen (gemessen auf der Instanz am 2026-10-02:
  0,92–0,95 zwischen fremden Notizen). Die Provisionierung setzt für ein E5-Modell darum
  `query_prefix`/`document_prefix` in die Optionen der Wissensbasis (Core ADR-043). Eine
  **bestehende, gefüllte** Wissensbasis bekommt sie nur über den Umzug — die gespeicherten Vektoren
  sind ohne Präfix entstanden; `core-einrichten.sh` meldet das. Unabhängig davon holt das
  Retrieval Abschnitte mit den **Wörtern** der Frage als zweiten Kandidatenkanal
  (`retriever_hybrid`, ab Werk an).
- **Einrichtung:** `scripts/core-einrichten.sh` (am Ende von `install.sh`, im Nachgang von `upgrade.sh`) legt danach die Wissensbasis `wissen` an. Die Dimension
  erfragt Core beim Embedder selbst (`POST /api/v1/admin/collections/embedder-probe`).
- **Später wechseln:** Eine **gefüllte** Wissensbasis wechselt ihren Embedder nur über den Umzug
  (Verwaltung → KI & Wissen → Wissensbasis → Collections → „Umzug“, Core ADR-022). Er bettet alles neu ein und schaltet erst
  dann um; die Suche läuft bis dahin auf dem alten Embedder weiter. Gemessen: 2.555 Abschnitte in
  7,5 Minuten mit einem kleinen mehrsprachigen Modell auf vier CPU-Kernen.

## Hinweise

- **Vision/Multimodal:** für `ai_vision_extract` ein multimodales lokales Modell registrieren (z. B.
  `openai/llama3.2-vision`/`minicpm-v` via Ollama) und es je Funktion als Vision-Default wählen.
- **Kein Byte nach außen:** sobald kein Registry-Eintrag mehr auf OpenAI/Cloud zeigt **und** kein Default
  darauf verweist, verlässt die Kundenumgebung nichts. `CORE_OPENAI_API_KEY` kann dann entfallen.
- **Leistung:** lokale 7–8B-Modelle genügen für Klassifikation/Extraktion/Zusammenfassung; für komplexe
  Builds/Agenten ggf. ein größeres lokales Modell (vLLM auf GPU) registrieren und je Funktion zuordnen.
