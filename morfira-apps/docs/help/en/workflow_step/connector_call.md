# Connector operation (`connector_call`)

> Calls a named **operation** of an HTTP connector (e.g. “Create issue” for Jira, “Read events” for Microsoft Graph); the result — rows or response — lands under `${vars.resultKey}`.

## Overview

Besides address and sign-in, an HTTP connector can carry **operations**: one call each as data — path, method, typed parameters, body template, where the rows are in the response and where the remote system puts its error message. They are created in the connector's administration (section “Operations”, with a test run). The step names only the connector, the operation and the **values** of the parameters; everything else comes from the operation.

Sending goes through the same path as `http_request`: protection against internal targets, size limit, sign-in (OAuth2 too), `Retry-After`, paging and the scrubbing of secrets apply unchanged. **A response outside 2xx is always an error.** The error message names the connector, the operation and the status — never the remote system's text. Only admins see that: in the run view of Administration, in the test run and in the message to an admin who triggered the run themselves (also for a workflow that a user started). It never ends up in variables.

**Result:** If the operation has a result path (or pages), `${vars.resultKey}` directly holds the list of rows — with paging, all pages together. With “Result from header” (`resultHeader`, e.g. `location` after a `201` without a body), the value of that header — or, with “last segment of the address” (`resultHeaderPart: "lastSegment"`), only the id at the end of the address, decoded (`…/users/4f2a` → `4f2a`). Otherwise the body of the response (an empty text for `204`/`202` without a body). Unlike `http_request`, there is no envelope `{ status, ok, body }` — and no `ok` either.

## Requirements & limits

- Values are token templates (`${vars.id}`, `${params.titel}`). A template that is **exactly one** token yields the value with its type — a list stays a list, a number a number.
- A value that stays empty (even just spaces) or whose token does not resolve counts as **not provided**: if the parameter is optional, its key is dropped (in query, header and body — also a whole sub-object whose values are all missing); if it is required, the step fails with the name of the parameter. A placeholder text never travels to the remote system.
- A value that looks like a placeholder (`${secret:…}` from a form) stays text — it is not resolved.
- Saving and enabling fail if the connector is missing (or not shared with the app), the operation does not exist on the connector, a required parameter has no value, or the step sets a parameter that the operation does not know or fixes — such a value would otherwise be silently lost. A disabled connector is only a warning. On the connector, an operation or a parameter that a step (even a disabled one) still names cannot be removed or renamed, and a new required parameter then needs a default.
- Restoring an older version, undoing a build run and the factory state always succeed — if a connector or an operation is missing afterward, the Problems panel shows the step, and the run fails with a clear message. Only importing a bundle rejects such a thing.
- `connector_call` is not available in a macro step type: a macro belongs to the whole instance, a connector to one app.
- A **reading** operation (`effect: read`) can also be the **data source** of an element: REST source with connector, then choose “Operation” and enter the values (`{ "type": "api", "httpConnectorId": 7, "operation": "termine", "params": { "raum": "${params.raum}" } }`). The data source does not offer writing operations; one that is later changed to “writes” is rejected on saving and on every request. A “reading” `POST` (e.g. a search) is sent by the data source only if a human has confirmed on the operation that it only reads (`readConfirmed`) — a page sends it on every call, without anyone clicking.
- Operations can be taken **from an API description** (OpenAPI/Swagger, JSON or YAML, up to 16 MB): “Take from API description …” in the “Operations” section of the connector — the server reads it, you search with English keywords, pick a match and review the proposal. The effect is derived there from the method and must be confirmed; the proposal does not adopt required body fields and required headers unchecked.
- **When building an operation — templates:** A query or body template with text next to the parameter (`project = ABC AND text ~ ${param.q}`) needs an encoder for text and lists: **JQL or OData string**. “Raw” inserts the value unchanged — a value can then rewrite the query (`… OR project = X`); only for values that never come from users. A JSON parameter never appears in a template together with text, only alone as the whole value of a body field.
- **A template with exactly one optional parameter is dropped entirely when it is empty — along with its fixed text.** From `project = ABC AND text ~ ${param.q}`, a search over everything results without a search term. The editor and the test run show this consequence. If a fixed condition must always apply, make the parameter required (or give it a default) or give the condition its own template. Several parameters in one template must all be filled anyway.
- Without `targetAppId`, the step sees only instance-wide connectors; with a target app, those of the app and those shared with it.
- **Oversight (ADR 0446):** If an assistant or a foreign agent runs the action, it does **not** ask first only if every `connector_call` in it demonstrably only reads: operation with effect “reads”, method `GET` — or `POST` that a human has confirmed on the operation as reading —, without a method override (not even in the connector's default headers), on an enabled connector — decided on the connector as it is at the moment of the call, also through `try`, `for_each` and `invoke_action`. If the operation writes or deletes, reads via an unconfirmed `POST` or cannot be determined, the action needs a human's consent. If an operation was set to “writes” after the assessment, the step sends nothing. Every call appears in the connector call log (without values and responses).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | – | – | App whose connectors and secrets apply. Without: instance-wide only. |
| `httpConnectorId` | `httpConnectorId` | number | yes | – | The HTTP connector. In a bundle, it travels by name. |
| `operation` | `operation` | string | yes | – | Key of the operation on the connector (`vorgang_anlegen`). |
| `params` | `params` | Object<string> | – | – | Values of the parameters: key → token template. Fixed parameters of the operation cannot be overridden. |
| `resultKey` | `resultKey` | string | – | – | Store the rows (with a result path) or the response body here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Read the events of a mailbox (Graph, pages by itself)

```json
{ "type": "connector_call", "targetAppId": 3, "httpConnectorId": 4, "operation": "termine_lesen", "params": { "postfach": "info@firma.de", "von": "${sys.TODAY}", "bis": "${sys.TODAY+7}" }, "resultKey": "termine" }
```

### Example 2: Create an issue (Jira) — labels as a list

```json
{ "type": "connector_call", "targetAppId": 3, "httpConnectorId": 2, "operation": "vorgang_anlegen", "params": { "projekt": "10000", "typ": "10001", "titel": "${params.titel}", "labels": "${vars.labels}" }, "resultKey": "ticket" }
```

Afterward, the new key is available under `${vars.ticket.key}`.

## Tips & pitfalls

- Whether an operation fits is shown by the **test run** in the connector's administration: reading operations are sent, writing and deleting ones only show the built request.
- An error branch in the workflow: `onError: "skip"` skips the step but **does not create a variable** — nothing is under `${vars.<resultKey>}` then (not even an `error`). To continue anyway, use a condition to check whether `${vars.<resultKey>}` is empty; an admin finds the reason on the run. An envelope with an error exists only in the action step.
- Multi-step flows (changing a Jira status by name: read the transitions, then change) are two steps — an operation is exactly one call.
- An operation does not yet support files as parameters (Jira attachment, Graph attachment) — for that, `http_request` with `multipart` or `${vars.datei.base64}` remains.

## Related elements

- http_request – free call without an operation
- for_each – one action per row
- upsert_record – take rows into a table
