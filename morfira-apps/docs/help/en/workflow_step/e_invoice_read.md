# Read e-invoice (`e_invoice_read`)

> Reads an incoming e-invoice — XRechnung/EN 16931 as XML (CII or UBL) or a PDF with an embedded invoice (ZUGFeRD/Factur-X) — by BT numbers, validates it with the validation service and optionally generates a readable view.

## Overview

**Before OCR and vision:** an e-invoice is already structured — guessing it would be worse than reading it. The step detects for itself what it has: plain XML, a PDF with `factur-x.xml`/`xrechnung.xml`/`zugferd-invoice.xml`, or **no** e-invoice. In the last case it does not abort but returns `kind: "none"` with a reason — `ai_vision_extract` follows behind it (condition on `${vars.eingang.kind}`).

**The data** is under `invoice` with the same BT keys as when generating (`BT-1` number, `BT-27` seller, `BG-25` line items), plus what only a third-party invoice carries: totals (`BT-106` … `BT-115`), the full tax breakdown (`BG-23`), allowances per line (`BG-27`/`BG-28`). Amounts are numbers. The most important values are also available up front: `invoiceNumber`, `seller`, `payable`, `currency`, `dueDate`.

**What the invoice says is what gets read** — totals are not recalculated. If they do not match the line items, a warning with the checker's rule appears in `issues` (`BR-CO-10/13/14/15/16`). Elements the standard does not know (extensions, Factur-X EXTENDED) appear with their path in `unread` — nothing disappears silently.

**The verdict** (`status`): `valid` (validation service accepts), `invalid` (rejects — **no abort**: whoever rejects an invoice needs its content) or `not_checked`. `validation: "off"` does not ask a validation service, `"required"` aborts without one.

**The original** stays unchanged. `sha256` is its checksum; if the file comes from a stored resource, the step compares it with the one stored when it was saved (error notice `MORFIRA-READ-CHECKSUM` if it differs).

## Requirements & limits

- UBL 2.1 (Invoice, CreditNote) and CII D16B according to EN 16931 are read, i.e. XRechnung and Factur-X/ZUGFeRD 2.x. The step recognizes ZUGFeRD 1.0 and reports it as `none`.
- Third-party XML with a DOCTYPE or entities is not read (`none`) — an e-invoice never needs either.
- Embedded attachments (`BT-125`) are not in `invoice` but in `attachments` as file envelopes — `save_resource` with `sourceKey: "eingang.attachments.0"` stores one.
- The view (`render: true`) sets every value of the invoice as text; placeholders like `${…}` from a third-party invoice are never evaluated.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | – | – | The app the stored file comes from (with `file.source: "resource"`, the normal case after an inbound channel). |
| `file` | `file` | Object | yes | – | The incoming invoice: `{ "source": "resource", "resourceId": "${vars.resourceId}" }` (with `targetAppId`) or `{ "source": "var", "sourceKey": "datei" }`. |
| `validation` | `validation` | "auto" \| "required" \| "off" | – | `auto` | `auto`: validate if a validation service is available; `required`: abort without a validation service; `off`: do not validate. |
| `render` | `render` | boolean | – | `false` | Readable view as a PDF under `resultKey.view` (file envelope for `save_resource`/`send_email`). |
| `resultKey` | `resultKey` | string | yes | – | Receives `{ kind, invoiceNumber, seller, payable, currency, dueDate, status, invoice, attachments, issues, unread, sha256, … }`; if there is no e-invoice, `{ kind: "none", reason, sha256 }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Invoice received by email: read first, otherwise OCR

Workflow on `resource:uploaded` (inbound channel), first step:

```json
{ "type": "e_invoice_read", "targetAppId": 3, "file": { "source": "resource", "resourceId": "${vars.resourceId}" }, "resultKey": "eingang" }
```

Then a condition on `${vars.eingang.kind}` — for `e-invoice`, take over the details; for `none`, continue with `ai_vision_extract`.

## In depth

<details>
<summary>Additional keys of a read invoice</summary>

**Totals (BG-22):** `BT-106` line items · `BT-107` allowances · `BT-108` charges · `BT-109` net · `BT-110` tax · `BT-111` tax in tax currency · `BT-112` gross · `BT-113` paid · `BT-114` rounding · `BT-115` payable amount.

**Tax (BG-23):** `[{ BT-116 Basis, BT-117 Betrag, BT-118 Kategorie, BT-119 Satz, BT-120/121 Befreiungsgrund }]`. Categories besides S/Z/E/AE: `K` intra-community, `G` export, `O` not subject to tax, `L`/`M` Canary Islands/Ceuta.

**Per line item:** `BT-131` net amount · `BT-147` price discount · `BG-27`/`BG-28` allowances/charges · `BT-157` item identifier · `BT-158` classification · `BT-159` country of origin · `BT-128` object identifier.

**Further:** `BT-6` tax currency · `BT-7`/`BT-8` tax date · `BT-14`–`BT-18` references (order, delivery note, tender, object) · `BT-19` accounting reference · `BG-10` payee (`BT-59`–`BT-61`) · `BG-11` tax representative (`BT-62`–`BT-69`) · card (`BT-87`/`BT-88`) · direct debit (`BT-89`–`BT-91`).

If a BT may occur multiple times but only once in the contract (seller identifier `BT-29`, classification `BT-158`), the first value is under the key and every further one in `BT-29*` as a list.

</details>

<details>
<summary>Messages when reading</summary>

`BR-CO-*` (warning): totals do not match the line items. `MORFIRA-READ-UNREAD` (notice): elements outside the standard, see `unread`. `MORFIRA-READ-CHECKSUM` (error): the stored file has changed since it was saved. `MORFIRA-NO-SCENARIO` (warning): the validation service has no rules for this specification (`BT-24`). Plus the validation service's messages with their rule numbers.

</details>

## Related elements

- ai_vision_extract – if it is not an e-invoice
- save_resource – store the view, attachments or validation report
- e_invoice – create an e-invoice
