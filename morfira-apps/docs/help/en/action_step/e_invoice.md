# Create e-invoice (`e_invoice`)

> Creates an e-invoice (XRechnung CII/UBL, CII EN 16931 or ZUGFeRD as PDF/A-3) from invoice data using the BT numbers of EN 16931, and validates it with the validation service.

## Overview

The invoice arrives as **JSON whose keys are the business terms of the standard** (`BT-1` invoice number, `BT-44` buyer, `BG-25` line items). That way it can be built with a single `json_build_object` from the app's tables, and a validation message like “BR-DE-15 (BT-10)” names exactly the key that is missing.

**The step calculates totals and tax itself** (line amounts, allowances, charges, breakdown per tax rate, payable amount after deducting `BT-113`). The app does not supply them.

**Before generating**, the step checks the mandatory fields of the format and the tax categories (same rule numbers as the validation service). If something is missing, it aborts with the rule and BT number. **Afterward**, the invoice goes to the validation service (KoSIT validator, overlay `docker-compose.morfira.einvoice.yml`).

**ZUGFeRD** (`format: "zugferd"` or `"zugferd-xrechnung"`) is a PDF/A-3 with the XML inside: readable by people, machine-readable by programs. The readable part (`pdf`) is supplied by a report — `render_report` directly before, then `pdf: { "source": "artifact" }`. In the action, the invoice **replaces** this report: the run offers one PDF, not two. The report embeds its font; the step rejects a PDF that only references fonts (e.g. Helvetica) (`PDFA-6.2.11.4.1`), even with a release. What is validated is the XML contained in the PDF.

**The verdict** (`status`) has three values: `valid` (accepted), `released` (rejected, but only because of rules from `allowRules`) and `not_checked` (no validation service set up or reachable — never “valid”). With `validation: "required"`, the step aborts without a validation service. Schema errors (`XSD`) cannot be released.

## Requirements & limits

- Tax categories: `S` (standard rate, rate > 0), `Z` (zero rate, e.g. photovoltaics), `E` (exempt — reason in `BG-23` mandatory), `AE` (§ 13b, reason is added; buyer needs `BT-48` or `BT-47`). The step does not know other categories yet.
- Invoice types (`BT-3`): 380 invoice, 326 partial invoice, 384 invoice correction (with `BG-3`), 386 prepayment invoice, 875 partial invoice for construction work, 876 partial final invoice, 877 final invoice. Which type is right for a progress payment and for the final invoice is a tax question — the step leaves both open.
- XRechnung additionally requires: `BT-10` (Leitweg-ID or the customer's order reference), `BT-34`/`BT-49` (electronic addresses, an e-mail address suffices), seller contact `BT-41`/`BT-42`/`BT-43`, city and postal code of both sides, `BT-81` (payment type; for 58 = bank transfer an account in `BG-17`).
- For private customers without an e-invoicing obligation, the report alone (`render_report`) is enough — ZUGFeRD does no harm there, though: the PDF looks exactly the same.
- CII carries only **one** reference to a preceding invoice: with several progress invoices, the last one stays in `BG-3`, and all of them are additionally listed in the invoice text (notice `MORFIRA-CII-BG3`). UBL keeps all of them.
- Unknown keys are rejected — a typo like `BT-480` does not silently disappear.
- PostgreSQL accepts at most 100 arguments per function — more than 50 keys do not fit into one `json_build_object`. In that case, join two halves: `jsonb_build_object(…) || jsonb_build_object(…)`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Path to the invoice in the variables, e.g. `rechnung.0.bt` (first row of a query, column `bt`). JSON text is parsed. |
| `format` | `format` | "xrechnung-cii" \| "xrechnung-ubl" \| "cii" \| "zugferd" \| "zugferd-xrechnung" | – | `xrechnung-cii` | XRechnung for German recipients and public-sector clients; `cii` = EN 16931 without the German additional rules; `zugferd` = PDF/A-3 with `factur-x.xml` (EN 16931), the standard case between businesses; `zugferd-xrechnung` = PDF/A-3 with `xrechnung.xml` (German additional rules). Both ZUGFeRD formats require `pdf`. |
| `pdf` | `pdf` | Object | – | – | Only for ZUGFeRD: the readable part, same sources as an attachment. Usually `{ "source": "artifact" }` = the report from the preceding `render_report` — it is replaced by the invoice. Also `resource` or `var` (file envelope). |
| `validation` | `validation` | "auto" \| "required" | – | `auto` | `auto`: without a validation service “not checked”; `required`: abort without a validation service. |
| `allowRules` | `allowRules` | string[] | – | – | Rules whose violation is tolerated (verdict `released`), e.g. `["BR-AE-02"]`. Never `XSD`. |
| `attachments` | `attachments` | Object[] | – | – | Embedded attachments (e.g. bill of quantities) — same sources as for `send_email`: `artifact`, `resource`, `var`. Allowed: PDF, PNG, JPEG, CSV, XLSX, ODS. |
| `filename` | `filename` | string | – | – | File name of the invoice (token-resolved); empty ⇒ `<BT-1>.xml`, for ZUGFeRD `<BT-1>.pdf`. |
| `resultKey` | `resultKey` | string | – | – | Receives `{ status, format, invoiceNumber, totals, issues, file, reportFile?, checkedBy, scenario }`. `file`/`reportFile` are file envelopes for `save_resource` and `send_email`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Create an XRechnung from a query, store it and send it

First the data (`query` with `resultKey: "rechnung"`):

```sql
SELECT json_build_object(
  'BT-1', r.nummer, 'BT-2', r.datum, 'BT-3', '380', 'BT-9', r.faellig,
  'BT-10', coalesce(k.leitweg_id, r.ihr_zeichen),
  'BT-27', 'Dachdeckerei Ziegler GmbH', 'BT-31', 'DE999999999',
  'BT-34', 'rechnung@ziegler.example', 'BT-35', 'Hüttenweg 7', 'BT-37', 'Hannover',
  'BT-38', '30159', 'BT-40', 'DE',
  'BT-41', 'Büro', 'BT-42', '+49 511 000000', 'BT-43', 'buero@ziegler.example',
  'BT-44', k.name, 'BT-48', k.ust_id, 'BT-49', k.email, 'BT-50', k.strasse,
  'BT-52', k.ort, 'BT-53', k.plz, 'BT-55', 'DE', 'BT-72', r.leistungsdatum,
  'BT-81', '58', 'BG-17', json_build_array(json_build_object('BT-84', 'DE02120300000000202051')),
  'BG-25', (SELECT json_agg(json_build_object(
     'BT-126', p.pos, 'BT-153', p.text, 'BT-129', p.menge, 'BT-130', p.einheit,
     'BT-146', p.preis, 'BT-151', 'S', 'BT-152', 19) ORDER BY p.pos)
   FROM position p WHERE p.rechnung_id = r.id)
) AS bt
FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
WHERE r.id = ${params.id}
```

Then the step — the invoice becomes a download artifact, `save_resource` stores it afterward, `send_email` attaches it with `source: "artifact"`:

```json
{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "format": "xrechnung-cii", "resultKey": "erechnung" }
```

### Example 2: ZUGFeRD: invoice report with embedded XML

First render the invoice's report (`render_report`), then the e-invoice is made from it — it replaces the report as the download:

```json
[
  { "type": "render_report", "reportId": 12, "filename": "Rechnung.pdf" },
  { "type": "e_invoice", "sourceKey": "rechnung.0.bt", "format": "zugferd", "pdf": { "source": "artifact" }, "resultKey": "erechnung" }
]
```

### Example 3: Final invoice with bill of quantities

Progress payments as `BG-3` (`BT-25`, `BT-26`) and their gross amount as `BT-113`; the bill of quantities from `render_report` is embedded:

```json
{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "attachments": [{ "source": "artifact", "filename": "Leistungsverzeichnis.pdf" }], "resultKey": "erechnung" }
```

## In depth

<details>
<summary>All keys of the contract</summary>

**Header:** `BT-1` number · `BT-2` date · `BT-3` type · `BT-5` currency (default EUR) · `BT-7` tax date · `BT-9` due date · `BT-10` buyer reference/Leitweg-ID · `BT-11` project · `BT-12` contract · `BT-13` order · `BT-20` payment terms · `BG-1` notes `[{ BT-21?, BT-22 }]` · `BG-3` preceding invoices `[{ BT-25, BT-26? }]`.

**Seller:** `BT-27` name · `BT-28` trade name · `BT-29`/`BT-29-1` identifier · `BT-30`/`BT-30-1` registration number · `BT-31` VAT ID · `BT-32` tax number · `BT-33` legal form · `BT-34`/`BT-34-1` electronic address · `BT-35`, `BT-36`, `BT-162` street · `BT-37` city · `BT-38` postal code · `BT-39` region · `BT-40` country · `BT-41`–`BT-43` contact.

**Buyer:** `BT-44` name · `BT-45` trade name · `BT-46`/`BT-46-1` identifier · `BT-47`/`BT-47-1` registration number · `BT-48` VAT ID · `BT-49`/`BT-49-1` electronic address · `BT-50`, `BT-51`, `BT-163` street · `BT-52` city · `BT-53` postal code · `BT-54` region · `BT-55` country · `BT-56`–`BT-58` contact.

**Delivery:** `BT-70` recipient · `BT-72` date of supply · `BT-73`/`BT-74` billing period · `BT-75`–`BT-80` delivery address.

**Payment:** `BT-81` type (58 bank transfer) · `BT-82` text · `BT-83` payment reference · `BG-17` accounts `[{ BT-84 IBAN, BT-85?, BT-86? BIC }]` · `BT-113` already paid.

**Allowances/charges:** `BG-20` `[{ BT-92 Betrag | BT-93 Grundlage + BT-94 Prozent, BT-95 Kategorie, BT-96 Satz, BT-97 Grund | BT-98 Code }]` · `BG-21` likewise with `BT-99`–`BT-105`.

**Tax exemption:** `BG-23` `[{ BT-118 Kategorie, BT-119? Satz, BT-120 Grund, BT-121? Code }]` — reasons only; the step calculates the amounts.

**Supporting documents:** `BG-24` `[{ BT-122 Kennung, BT-123? Beschreibung, BT-124? Adresse }]` (files via `attachments`).

**Line items `BG-25`:** `BT-126` no. · `BT-127` note · `BT-129` quantity · `BT-130` unit (UN/ECE Rec 20: `H87` piece, `HUR` hour, `MTK` m², `MTR` m, `LS` lump sum — common German spellings such as “Std”, “m”, “m²”, “Stk”, “pauschal” are translated by the step itself and reported as notice `MORFIRA-UNIT`) · `BT-132` order line · `BT-133` cost center · `BT-134`/`BT-135` period · `BT-146` net price · `BT-148` gross price · `BT-149`/`BT-150` price unit · `BT-151` category · `BT-152` rate · `BT-153` name · `BT-154` description · `BT-155`/`BT-156` item numbers · `BG-32` properties `[{ BT-160, BT-161 }]`.

Amounts may be a number or numeric text (`numeric` from PostgreSQL arrives as text). Text fields also accept a number (such as the line number `BT-126` from an integer column); a postal code with a leading zero belongs in a text column, though — as a number it has already lost the zero.

</details>

<details>
<summary>Reading and fixing messages</summary>

Every message in `issues` carries `rule`, `bt` (the affected keys), `message` and `source` (`precheck`, `validator`, `generator`). If the step aborts, the same appears in the error message: `e_invoice: the invoice is incomplete — BR-DE-15 (BT-10): …`. The fix goes into the query that supplies the contract — the key from `bt` is the one that is missing or wrong.

`CONTRACT` means: the JSON does not match the contract (unknown key, wrong type). `MORFIRA-UNIT` as an error means: the unit is neither a UN/ECE code nor a known spelling — map it to the code in the query. `LIBRARY` means: the library rejected the data although the precheck passed — check the named field first, then report it. Notices (`level: "info"`) such as `MORFIRA-CII-BG3` describe transformations made by the step.

For ZUGFeRD: `MORFIRA-PDF-MISSING` (no `pdf` given), `PDFA-6.2.11.4.1` (font not embedded — generate the report with `render_report`), `MORFIRA-PDF-ENCRYPTED`, `MORFIRA-PDF-INVALID`. These four cannot be released. `MORFIRA-PDF-IGNORED` warns when `pdf` is set for an XML format.

</details>

<details>
<summary>An invoicing app: lock, retain, prove</summary>

**An entire invoicing app** is best started with the template **“Invoices (trades)”** from the gallery: customers with format preference and Leitweg-ID, gapless number, locking, sending, cancellation and incoming invoices are already wired up there and can be adapted in your own copy.

**The chain in an existing app:** `query` (contract by BT numbers) → for business customers `render_report` → `e_invoice` with `format: "zugferd"` and `pdf: { "source": "artifact" }` (public-sector clients: `xrechnung-cii` with the Leitweg-ID in `BT-10`; private customers: the report alone) → `save_resource` with `sourceKey: "<resultKey>.file"` and `retainYears: 8` → `send_email` with `attachments: [{ "source": "artifact" }]` and `resultKey` → record the proof of dispatch (`messageId`, `sentAt`, `to`) on the invoice record. If a customer refuses acceptance, the obligation counts as fulfilled when the attempt can be proven.

**Locking:** the invoice table gets `lock` (lock field e.g. `status`, values from “Locked” onward, `editable` only the proof of dispatch and payment date) and `retention: { years: 8 }`, and the line items likewise. The number is the key field with `auto: { kind: "sequence", format: "R-{YYYY}-{0000}", reset: "yearly", gapless: true }`. After that, no path of the platform changes the invoice any more — corrections are made with a **cancellation invoice** (`BT-3` 384, `BG-3` with the number of the original invoice), never by editing. Sample data only as a draft: a locked row cannot be deleted until the retention period ends.

**Validate before locking:** `e_invoice` validates first and aborts with a finding. Whoever locks therefore calls the step before the lock — a separate “Validate” action that can be skipped will be skipped.

The “Problems” panel and `check_app` report a ZUGFeRD invoice without a readable part or without a report before it, and an invoice that is sent but not stored with a retention period.

</details>

<details>
<summary>Public-sector clients: XRechnung, Leitweg-ID, OZG-RE</summary>

**Format:** `xrechnung-cii` (or `xrechnung-ubl`), i.e. plain XML. The portals of the public sector do not accept PDF; the federal OZG-RE also rejects ZUGFeRD as PDF. The **Leitweg-ID** from the order belongs in `BT-10` (`99…` = federal government, `01…`–`16…` = a state or municipality).

**Check digits:** the last two digits secure the whole ID. KoSIT only requires that `BT-10` is set — a mistyped Leitweg-ID would be a valid XRechnung and would only be noticed by the portal, after locking. The step therefore checks it itself and warns with `MORFIRA-LEITWEG-ID`. If a Leitweg-ID appears in a PDF format, `MORFIRA-LEITWEG-FORMAT` recommends `xrechnung-cii`.

**Submitting to the federal government (OZG-RE):** register once, free of charge, and enable the transmission channel. By e-mail, the XRechnung goes to the submission address of your own account — enter it in the app as the customer's e-mail, and `send_email` then sends like for any other customer. Or upload the stored file in the portal. Peppol is also accepted by the OZG-RE, but that requires a Peppol provider; the platform has no access of its own. States and municipalities run their own invoice receipt points — their requirements apply.

**Gross prices:** the standard calculates net (`BT-146` net price, `BT-148` is the price before discount, not including tax). Anyone who calculates gross converts to net in the query.

</details>

## Related elements

- save_resource – store invoice and validation report
- send_email – send the invoice
- render_report – PDF of the invoice (readable part for ZUGFeRD, bill of quantities)
