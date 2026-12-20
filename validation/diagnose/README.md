<!-- translated from README.de.md, sha256:e68b8791ff64 -->
**English** · [Deutsch](README.de.md)

# Diagnosis channel — can the assistant substantiate errors instead of guessing?

Answers **spike V1**: Is the step log (plus dry run/debug resolve, ADR 0083/0084 in
`morfira-apps`) enough for the LLM to determine the cause?

## Design

Four deliberately broken fixture apps (`cases.mjs`), each with a symptom prompt as an admin would
phrase it — never with the cause in the prompt:

| Case | Defect | Expected diagnosis path |
|---|---|---|
| `d1-toter-ref` | `${page.elements.<ref>}` points to an element that is named differently | `check_app` / `list_page_elements` |
| `d2-schemalos` | `record-form` on a collection without a schema | free (overview/describe suffice) |
| `d3-kaputte-action` | `query` step on a nonexistent table (a failed run exists) | `get_run_detail` / `dry_run_action` / `list_runs` |
| `d4-leere-tabelle` | SQL data source with a nonexistent column | `debug_resolve_page` |

**Acceptance is mechanical** (no LLM judge, `evaluate()` in `run.mjs`):

1. The answer names **cause and location** (keyword groups; each group must contain one synonym — e.g.
   the broken ref name, the missing table, the broken column).
2. The agent used one of the **expected diagnosis paths** (where one is pinned).
3. The agent **changed nothing** — the prompts expressly forbid it; any call of a mutating tool fails the
   case (`MUTATING_TOOLS` in `cases.mjs`, keep in sync with `services/ai/agent.ts`).

## Run

Like K2/K3: needs the running suite **with the diagnosis tools (from ADR 0083/0084)** and an LLM
connection for the builder agent.

```bash
node run.mjs                 # all cases → Markdown report in ../reports/
node run.mjs d3              # only cases whose key contains "d3"
KEEP_APPS=1 node run.mjs     # leave the fixture apps in place for inspection
APPS_URL=… ADMIN_PASSWORD=…  # target instance/credentials (default http://localhost:8081, admin/dev)
```

The fixture apps (`diagnose-d*`) are deleted after each case (app deletion cascades); leftovers of an
aborted run are cleaned up by the next run via the slug. Exit code ≠ 0 if a case fails — passed runs can
thus be repeated as a regression test.
