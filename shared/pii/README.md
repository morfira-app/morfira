<!-- translated from README.de.md, sha256:e023393207f1 -->
**English** · [Deutsch](README.de.md)

# Shared test cases for PII detection

`erkennung-testfaelle.json` defines what the suite recognizes as a personal-data pattern:
phone number, IBAN, credit card, email, IPv4, IPv6. Two implementations run against it:

| Who | Implementation | Test |
|---|---|---|
| Morfira Core | `morfira-core/backend/app/gateway/pii.py` (content guardrail, tool log) | `morfira-core/backend/tests/test_pii_gemeinsame_testfaelle.py` |
| Morfira | TypeScript port at the `llm-client.ts` choke point | reads the same file |

Decision and rationale of the rules: Core ADR-040.

## Structure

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

- `types` (top level): all types **in order of precedence**. If matches of different types overlap, the
  earlier one wins (an IBAN is not additionally counted as a phone number). Core checks that its
  `PII_TYPES` read exactly like this.
- Per case: `text` is searched with the requested `types`. `expect` is the **complete** list of matches
  in text order — type and exact wording of the match. Empty `expect` = negative case: nothing may be
  detected. `note` (optional) says why the case exists; “Grenzfall” (edge case) marks a deliberate
  decision.
- `id` is unique and stays stable (test IDs on both sides).

## Maintenance rules

- **A rule change starts here**: first create or change the case, then update Core and Apps. On every
  change under `shared/pii/`, CI starts both gates (`changes` job in `.github/workflows/ci.yml`); Core
  checks this too.
- Test values are neutral: example domains (`example.com`), test card numbers, sample IBANs. No real
  data.
- For porting to JavaScript: digits are `[0-9]`, “word characters” are Unicode letters, digits and `_`
  (Python's `\w`; in JS `[\p{L}\p{N}_]` with flag `u`).

## Classification: local or external

`datenort-testfaelle.json` defines which address of an AI connection or model counts as **local** (stays
in the house) and which as **external** — whether PII protection applies depends on it. Two
implementations of the same rule run against it:

| Who | Implementation | Test |
|---|---|---|
| Morfira | `packages/builder-shared/src/datenort.ts` (`defaultDataLocation`, Apps ADR 0186) | `packages/builder-shared/src/__tests__/datenort.test.ts` |
| Morfira Core | `morfira-core/backend/app/llm/datenort.py` (`location_of_address`, Core ADR-050) | `morfira-core/backend/tests/test_pii_schutz.py` |

`local` and `external` are each a list of addresses. The rule reads only the text (no name resolution):
loopback, private networks, link-local and service names without a dot are local, everything else — also
an empty or unreadable address — is external. What one side knows **additionally** (Apps: a driver with a
fixed endpoint; Core: `ollama/` without an address), it checks in its own test.
