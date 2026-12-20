<!-- translated from ABGESTUFTE-SOUVERAENITAET.de.md, sha256:4cd0518ae4d3 -->
**English** · [Deutsch](ABGESTUFTE-SOUVERAENITAET.de.md)

# Graded sovereignty — decision aid & hardware sizing

> **Purpose:** The trade-off between “full sovereignty (local model)” and “maximum model quality
> (cloud)” is not argued away in the suite but **decided per use case** — this document is the
> decision aid for that, plus the hardware sizing guide for the local tier. Target readers: AI
> champions and IT managers.
> **As of:** 2026-07-02 · v1 · Technical foundation: model registry + default model per function
> (ROADMAP block 1 ✅), PII guardrail (Core ADR-014), cost budgets (Core ADR-013),
> local model recipe `docs/LOKALES-MODELL.md` (verified live).

---

## 1. The three tiers

All three tiers run **at the same time in the same instance** — the choice is a setting
per setup/function/step, not a rebuild:

| | **Tier 1: Fully sovereign** | **Tier 2: Cloud with protective layer** | **Tier 3: Cloud with control** |
|---|---|---|---|
| Model | Local (Ollama/vLLM behind Core) | Cloud model | Cloud model |
| Data outflow | **None** — not a byte leaves the house (verified live) | The prompt leaves, but **PII is redacted beforehand** (guardrail, deterministic) | The prompt leaves (non-critical content) |
| Typical cases | Contracts, HR, health/client data, M&A | Knowledge Q&A on internal documents containing personal data, classification of customer mail | Marketing copy, code/formula help, public research |
| Always active | Audit, budgets, approval requirement | + guardrail report (counters) | Budgets/audit |
| Prerequisite | Own hardware (see §3) | DPA with the model provider | DPA with the model provider |

**Decision rule (short form):** *Personal data or secret → tier 1. Personal data possible, quality
matters → tier 2. Neither → tier 3 (cheap/best quality).* When in doubt, start one tier stricter —
moving up is a setting.

## 2. How the tiers are drawn technically

1. **Connect models:** Core → “Models” — local model via `api_base` (Ollama/vLLM),
   cloud model via provider key (Fernet-encrypted). Recipe: `docs/LOKALES-MODELL.md`.
2. **Assign:** default model **per function** (agent/chat/classify/extract/…) in Apps
   (AI assistant panel) or model per step/element; a setup slug travels like a model name.
3. **Arm tier 2:** in the setup, `config.guardrail` (PII types, deny patterns,
   `on_input: true`) — redaction **before** the model, report only counters.
4. **Cap tier 3:** budget per setup/period (Core, ADR-013) with alarm + enforcement.
5. **Prove it:** the trace shows model, retrieval sources and guardrail counters for each request —
   the tier decision is auditable, not merely claimed.

## 3. Hardware sizing for the local tier

> **Honest preface:** Local model quality depends on the hardware. The figures are
> conservative guideline values for getting started (Q4/Q5-quantized models via Ollama); your own
> measurement on the pilot use case beats any table. The suite itself (both backends + DB) is
> frugal — the driver is solely the LLM.

### Suite without a local LLM (tier 2/3 only)

| Component | Minimum | Recommended |
|---|---|---|
| CPU / RAM / disk | 4 cores / 8 GB / 100 GB SSD | 8 cores / 16 GB / 250 GB SSD (incl. backups) |

### Adding a local LLM (tier 1)

| Stage | Example models (quantized) | Hardware guideline | Realistically handles |
|---|---|---|---|
| **Entry** | 7–9B (e.g. Llama-3-8B class) | 1× GPU with **12–16 GB VRAM** (e.g. RTX 4070/4080 class) or a modern CPU with 32 GB RAM (considerably slower) | Knowledge Q&A (RAG carries the facts!), classification, extraction from short texts, summaries |
| **Solid middle** | 12–14B | 1× GPU with **24 GB VRAM** (e.g. RTX 4090/L4) | + longer documents, better instruction following, simple agent runs |
| **Demanding** | 30–70B | 2× 24 GB or 1× 48–80 GB (L40S/A100/H100 class) | + complex agents/tool chains, demanding generation — a five-figure price tag |
| **Embeddings/OCR** | Embedding models, Tesseract | run well on the CPU side | Knowledge base ingestion needs **no** GPU of its own |

**Three practical truths for managing expectations:**

1. **RAG lifts small models:** For knowledge Q&A, retrieval quality (curation,
   chunking, citations) delivers more than the next model size — an 8B model with a good knowledge base
   beats a large model without one. That is exactly why tier 1 is realistic for the most common
   mid-market case (internal knowledge assistant).
2. **A function mix pays off:** classification/extraction (bulk work) locally on small
   hardware, the rare demanding generation via tier 2/3 — this lowers cloud costs
   *and* hardware needs.
3. **Measure first, then buy:** run a pilot on loaner/existing hardware (or tier 2 for a limited time),
   measure token throughput and quality on the real use case, then invest.

## 4. Approach for rollout

1. Collect use cases → apply the decision rule from §1 to each case (fill in the table).
2. If **at least one** tier 1 case results → size the hardware per §3 (usually Entry).
3. Tier 2/3 cases → clarify the model provider's DPA, define guardrail configuration + budget
   per case (attach the compliance document).
4. Document the result: the filled-in tier table belongs in the operations documentation and
   in the basis for the operation's DPIA.
