[English](ABGESTUFTE-SOUVERAENITAET.md) · **Deutsch**

# Abgestufte Souveränität — Entscheidungshilfe & Hardware-Sizing

> **Zweck:** Der Zielkonflikt „volle Souveränität (lokales Modell) vs. maximale Modellqualität
> (Cloud)" wird in der Suite nicht wegdiskutiert, sondern **pro Anwendungsfall entschieden** —
> dieses Dokument ist die Entscheidungshilfe dafür plus der Hardware-Sizing-Guide für die lokale
> Stufe. Zielleser: KI-Champions und IT-Verantwortliche.
> **Stand:** 2026-07-02 · v1 · Technischer Unterbau: Modell-Registry + Standardmodell je Funktion
> (ROADMAP Block 1 ✅), PII-Guardrail (Core ADR-014), Kosten-Budgets (Core ADR-013),
> Lokalmodell-Rezept `docs/LOKALES-MODELL.de.md` (live verifiziert).

---

## 1. Die drei Stufen

Alle drei Stufen laufen **gleichzeitig in derselben Instanz** — die Wahl ist eine Einstellung
pro Setup/Funktion/Step, kein Umbau:

| | **Stufe 1: Voll souverän** | **Stufe 2: Cloud mit Schutzschicht** | **Stufe 3: Cloud mit Kontrolle** |
|---|---|---|---|
| Modell | Lokal (Ollama/vLLM hinter Core) | Cloud-Modell | Cloud-Modell |
| Datenabfluss | **Keiner** — kein Byte verlässt das Haus (live verifiziert) | Prompt geht raus, aber **PII wird vorher redigiert** (Guardrail, deterministisch) | Prompt geht raus (unkritische Inhalte) |
| Typische Fälle | Verträge, Personal, Gesundheits-/Mandantendaten, M&A | Wissens-Q&A auf internen Doku­menten mit Personenbezug, Klassifikation von Kundenpost | Marketing-Texte, Code-/Formel-Hilfe, öffentliche Recherche |
| Immer aktiv | Audit, Budgets, Genehmigungspflicht | + Guardrail-Report (Zähler) | Budgets/Audit |
| Voraussetzung | eigene Hardware (siehe §3) | AV-Vertrag mit Modell-Anbieter | AV-Vertrag mit Modell-Anbieter |

**Entscheidungsregel (Kurzform):** *Personenbezogen oder geheim → Stufe 1. Personenbezug möglich,
Qualität wichtig → Stufe 2. Weder noch → Stufe 3 (billig/beste Qualität).* Im Zweifel eine Stufe
strenger starten — hochstufen ist eine Einstellung.

## 2. Wie die Stufen technisch gezogen werden

1. **Modelle anbinden:** Core → „Modelle" — lokales Modell via `api_base` (Ollama/vLLM),
   Cloud-Modell via Provider-Key (Fernet-verschlüsselt). Rezept: `docs/LOKALES-MODELL.de.md`.
2. **Zuweisen:** Standardmodell **je Funktion** (agent/chat/classify/extract/…) in Apps
   (KI-Assistent-Panel) bzw. Modell pro Step/Element; ein Setup-Slug reist wie ein Modellname.
3. **Stufe 2 scharf schalten:** im Setup `config.guardrail` (PII-Typen, Deny-Muster,
   `on_input: true`) — Redaktion **vor** dem Modell, Report nur Zähler.
4. **Stufe 3 deckeln:** Budget je Setup/Zeitraum (Core, ADR-013) mit Alarm + Enforcement.
5. **Nachweisen:** Trace zeigt je Anfrage Modell, Retrieval-Quellen und Guardrail-Zähler —
   die Stufen-Entscheidung ist auditierbar, nicht nur behauptet.

## 3. Hardware-Sizing für die lokale Stufe

> **Ehrliche Vorbemerkung:** Lokale Modellqualität hängt an der Hardware. Die Angaben sind
> konservative Richtwerte für den Einstieg (Q4/Q5-quantisierte Modelle via Ollama); eigene
> Messung am Pilot-Use-Case schlägt jede Tabelle. Die Suite selbst (beide Backends + DB) ist
> genügsam — der Treiber ist ausschließlich das LLM.

### Suite ohne lokales LLM (Stufe 2/3 only)

| Komponente | Minimum | Empfohlen |
|---|---|---|
| CPU / RAM / Disk | 4 Kerne / 8 GB / 100 GB SSD | 8 Kerne / 16 GB / 250 GB SSD (inkl. Backups) |

### Lokales LLM dazu (Stufe 1)

| Ausbaustufe | Beispiel-Modelle (quantisiert) | Hardware-Richtwert | Trägt realistisch |
|---|---|---|---|
| **Einstieg** | 7–9B (z. B. Llama-3-8B-Klasse) | 1× GPU mit **12–16 GB VRAM** (z. B. RTX 4070/4080-Klasse) oder moderne CPU mit 32 GB RAM (deutlich langsamer) | Wissens-Q&A (RAG trägt die Fakten!), Klassifikation, Extraktion aus kurzen Texten, Zusammenfassungen |
| **Solide Mitte** | 12–14B | 1× GPU mit **24 GB VRAM** (z. B. RTX 4090/L4) | + längere Dokumente, bessere Instruktionstreue, einfache Agenten-Läufe |
| **Anspruchsvoll** | 30–70B | 2× 24 GB oder 1× 48–80 GB (L40S/A100/H100-Klasse) | + komplexe Agenten/Tool-Ketten, anspruchsvolle Generierung — Kostenpunkt fünfstellig |
| **Embeddings/OCR** | Embedding-Modelle, Tesseract | laufen CPU-seitig gut mit | Wissensbasis-Ingestion braucht **keine** eigene GPU |

**Drei Praxis-Wahrheiten fürs Erwartungsmanagement:**

1. **RAG hebt kleine Modelle:** Für Wissens-Q&A liefert die Retrieval-Qualität (Kuratierung,
   Chunking, Zitate) mehr als die nächste Modellgröße — ein 8B-Modell mit guter Wissensbasis
   schlägt ein großes Modell ohne. Genau deshalb ist Stufe 1 für den häufigsten
   Mittelstands-Case (interner Wissens-Assistent) realistisch.
2. **Funktions-Mix rechnet sich:** Klassifikation/Extraktion (Massengeschäft) lokal auf kleiner
   Hardware, die seltene anspruchsvolle Generierung über Stufe 2/3 — das drückt Cloud-Kosten
   *und* Hardware-Bedarf.
3. **Erst messen, dann kaufen:** Pilot auf Leih-/Bestands-Hardware (oder befristet Stufe 2)
   fahren, Token-Durchsatz und Qualität am echten Use Case messen, dann investieren.

## 4. Vorgehen bei der Einführung

1. Use Cases sammeln → je Fall die Entscheidungsregel aus §1 anwenden (Tabelle ausfüllen).
2. Ergibt sich **mindestens ein** Stufe-1-Fall → Hardware nach §3 dimensionieren (meist Einstieg).
3. Stufe-2/3-Fälle → AV-Vertrag des Modell-Anbieters klären, Guardrail-Konfiguration + Budget
   je Fall festlegen (Compliance-Dokument beilegen).
4. Ergebnis dokumentieren: die ausgefüllte Stufen-Tabelle gehört zur Betriebsdokumentation und
   zur DSFA-Grundlage des Betriebs.
