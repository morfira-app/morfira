# HTTP request (`http_request`)

> Outgoing HTTP call (token-resolved, SSRF-protected); response → `${vars.resultKey}`.

## Overview

Calls an external API. URL/headers/body are token-resolved. **Same capabilities as the action step** — both run through the same implementation: structured JSON body, file upload, `${secret:…}` in headers, `expectOk` and the HTTP connector.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `method` | `method` | Dropdown | – | `GET` | `GET` `POST` `PUT` `PATCH` `DELETE`. |
| `url` | `url` | string | yes | – | Target URL (SSRF-checked). |
| `headers` | `headers` | Object<string> | – | – | HTTP headers. |
| `body` | `body` | string | – | – | Request body. |
| `responseAs` | `responseAs` | string | – | `auto` | Form of the response: `auto` · `text` · `json` · `base64` (file envelope). |
| `httpConnectorId` | `httpConnectorId` | number | – | – | HTTP connector; `url` is then the **path** on its base address. |
| `expectOk` | `expectOk` | boolean | – | `false` | Treat a 4xx/5xx response as an error. |
| `bodyJson` | `bodyJson` | object | – | – | Structured JSON body (string leaves token-resolved, safely serialized). Special forms as a value: `{"$fromJson": "…"}` (text as a JSON structure) and `{"$ifSet": "…"}` (text) — both omit the key if the value is empty or missing. |
| `multipart` | `multipart` | object | – | – | `multipart/form-data`: `{ fileField, filename, fileContent, fields? }`. |
| `targetAppId` | `targetAppId` | number | – | – | App for connector and secrets; if omitted, only the instance-wide ones. |
| `paginate` | `paginate` | object | – | – | Paging: `{ mode, itemsPath?, nextPath?, cursorParam?, pageParam?, offsetParam?, limitParam?, limit?, startPage?, maxPages }`. `mode`: `page` · `offset` · `cursor` · `link` (Link header) · `nextUrl` (complete next address in the body under `nextPath`, e.g. `@odata.nextLink`). |
| `resultKey` | `resultKey` | string | – | – | Store the response here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Fetch and read a linked PDF

```json
{ "type": "http_request", "method": "GET", "url": "${vars.belegUrl}", "responseAs": "base64", "resultKey": "antwort" }
```

### Example 2: Report status

```json
{ "type": "http_request", "method": "POST", "url": "https://api.example/status", "body": "ok" }
```

## Tips & pitfalls

- With `paginate`, the step fetches **all** pages and stores the items as one row array. If `maxPages` is reached, it **fails** — a run that silently hands over only the first 2,000 of 5,000 records is worse than one that aborts.
- Microsoft Graph and OData give the next page as an address in the body: `paginate: { "mode": "nextUrl", "itemsPath": "value", "nextPath": "@odata.nextLink", "maxPages": 50 }`. A key containing a dot is found literally. With `link` and `nextUrl`, the remote system dictates the address — it must stay on the **origin of the first request**, otherwise the step aborts so that the credentials do not travel to a foreign host. If the connector signs in with a key as a query parameter (`auth.kind: query`), the step appends it to every follow-up page again; if the remote system already names it itself, it is not duplicated. In the test run and in every message, the key appears as `***`.
- If the remote system responds with **429** (or **503** for GET) and sends `Retry-After`, the step waits and retries — at most three times and at most 60 seconds in total per step. If it asks for more, the response comes back immediately (with `expectOk`, the step fails and names the requested wait time). Without `Retry-After`, there is no retry.
- A connector with **OAuth2 (client credentials)** fetches its access token itself, keeps it on the server and renews it before expiry; the current token applies before every page. If the API rejects a token from the cache with 401, it is discarded and the request is repeated once with a fresh one; if it also rejects a freshly fetched one, the cause is the role or scope — then there is no retry. Nothing needs to be set in the step for this. The same applies to a connector with **OAuth2 with a connected account** (authorization code): it renews via the account that an admin connected in Administration. If none is connected or the provider has ended the connection, the step fails before any request with `no account is connected` or `must be connected again` — only a human can connect, in the browser, never the step.
- With an **HTTP connector**, base address, default headers and sign-in live in **one** place instead of in every step — and its host approval (`allowPrivateHosts`) is the only fine-grained way to an intranet address without flipping the global switch.
- Without `expectOk`, even a `500` response counts as success and the run continues.
- With `responseAs: "base64"`, the response arrives as `{ base64, mimeType, filename }` under `${vars.<resultKey>}.body` — the same shape as with `load_resource`. A following `parse_file`/`ocr_extract`/`ai_vision_extract` reads it directly via the path `<resultKey>.body`.

## Related elements

- send_email – email
- notify – in-app
