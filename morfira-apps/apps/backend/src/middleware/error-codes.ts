/**
 * Central error code catalog (single source of truth).
 *
 * `AppError(status, code, message)` is the only error type (see error-handler.ts);
 * this union types its `code` field so that error codes stay consistent across all
 * routes/services instead of sprawling into scattered ad-hoc strings.
 *
 * **Rule:** a new error code = a new entry in this union — no free-text string literal at
 * the throw site. Prefer reusing an existing code over creating a synonym (e.g. NOT_FOUND
 * instead of yet another *_NOT_FOUND where the resource type is clear from the message).
 * The specific *_NOT_FOUND codes stay where clients tell them apart today.
 */
export type ErrorCode =
  // Generisch / HTTP-nah
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  // A template that no longer exists in the (current version of the) source — skill removed,
  // switched off, or the template was dropped in an update (ADR 0449, K4).
  | 'CONNECTOR_TEMPLATE_GONE'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'UNAUTHORIZED'
  | 'NOT_IMPLEMENTED'
  | 'TOO_LARGE'
  // Encoding/charset of the body unknown (415) — a statement by the sender (ADR 0441).
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'FEATURE_DISABLED'
  | 'INTERNAL_ERROR'
  // Validierung
  | 'VALIDATION_ERROR'
  // DDL translator (ADR 0237): statement not translatable — details name number, text and reason.
  | 'DDL_REJECTED'
  // The released stylesheet (ADR 0095): rejected because it violates a rule — feedback to the
  // person operating it, not a server error.
  | 'STYLESHEET_INVALID'
  // A view was released for the user assistant although its data source does not meet the
  // conditions (not readable, tokens without a value, no purpose, no field limit).
  // Like STYLESHEET_INVALID feedback to the person operating it, not a server error.
  | 'ASSISTANT_VIEW_INVALID'
  | 'VALIDATION_FAILED'
  // Auth / Token (G3)
  | 'INVALID_CREDENTIALS'
  | 'INVALID_TOKEN'
  | 'TOKEN_REVOKED'
  | 'AUTH_NOT_CONFIGURED'
  | 'OIDC_NOT_CONFIGURED'
  | 'OIDC_DISCOVERY_FAILED'
  | 'OIDC_INVALID_TOKEN'
  | 'OIDC_LOGIN_FAILED'
  // Local accounts (ADR 0280): locked (named only after the correct password — otherwise the
  // message would reveal that the name exists), change of the initial password pending, policy violated.
  | 'ACCOUNT_LOCKED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'PASSWORD_POLICY'
  // Second factor of a local account (ADR 0616): the session has passed only the password; the code
  // was wrong, already used, or the account is braked — one answer for all of them.
  | 'TOTP_REQUIRED'
  | 'INVALID_TOTP'
  // Shared device (ADR 0328): wrong PIN (with remaining attempts in `details`), PIN locked on this
  // device (grant with password), no PIN yet, PIN too easy, device session outside the person
  // selection.
  | 'INVALID_PIN'
  | 'PIN_BLOCKED'
  | 'PIN_NOT_SET'
  | 'PIN_POLICY'
  | 'DEVICE_SESSION'
  // Roles (ADR 0329): base roles can be neither deleted nor changed in level.
  | 'BUILTIN_ROLE'
  // Resource-specific (clients tell these apart)
  | 'APP_NOT_FOUND'
  | 'PAGE_NOT_FOUND'
  | 'PAGE_FORBIDDEN'
  // Permissions per element (ADR 0336): the element is not released for this person
  | 'ELEMENT_FORBIDDEN'
  // “Ansehen als Rolle” (view as role) (ADR 0334): preview does not write, managers only, real roles only
  | 'VORSCHAU_NUR_LESEN'
  | 'VORSCHAU_VERBOTEN'
  | 'VORSCHAU_ROLLE_UNBEKANNT'
  | 'VORSCHAU_PERSON_UNBEKANNT'
  | 'ACTION_NOT_FOUND'
  | 'WORKFLOW_NOT_FOUND'
  | 'CONNECTOR_NOT_FOUND'
  /** The connector is switched off (final round R4) — previously this read “not found”. */
  | 'CONNECTOR_INACTIVE'
  | 'CONNECTOR_ERROR'
  // Connecting an account to a connector (oauth2_user, ADR 0442) failed — `details.grund`
  // says why (state expired/foreign/used up, provider refused, code exchange failed …).
  | 'CONNECTOR_OAUTH_FAILED'
  | 'UNKNOWN_CONNECTOR_TYPE'
  | 'RECORD_NOT_FOUND'
  | 'RESOURCE_NOT_FOUND'
  | 'RUN_NOT_FOUND'
  | 'TEMPLATE_NOT_FOUND'
  | 'HOOK_NOT_FOUND'
  | 'SKILL_NOT_FOUND'
  // Datei-Upload / Import
  | 'BAD_MIME'
  | 'EMPTY_UPLOAD'
  | 'IMPORT_FAILED'
  /** A change to the operations of a connector would break steps that name them (ADR 0440) —
   *  `details.operationUsages` names the places. Not `CONFLICT`: that would mean “changed at the
   *  same time”, and the UI would show the wrong cause. */
  | 'OPERATION_IN_USE'
  /** A data source points to an operation that does not only read (`effect` ≠ `read`) — rejected on
   *  save and on every call (ADR 0443): a data source runs without confirmation on every page
   *  view, so a writing operation must never run through it. */
  | 'OPERATION_NOT_READ'
  /** An API description (OpenAPI) exceeds a limit of the index (size, time, number of operations)
   *  or cannot be read (ADR 0444) — `details.grund` names the kind. */
  | 'API_DESCRIPTION_REJECTED'
  /** Saving changed what the state of a query trigger refers to (ADR 0445, M2) — it needs the
   *  explicit `resetPollState`; the UI asks beforehand. */
  | 'POLL_STATE_RESET_REQUIRED'
  /** File read, but a record does not fit the data model — turning the file settings does not
   *  help here, hence a code of its own next to IMPORT_FAILED. */
  | 'RECORD_INVALID'
  /** Locked or to be retained (ADR 0320) — the protection trigger rejected it. */
  | 'RECORD_PROTECTED'
  /** The app is a built-in part of Morfira (ADR 0450): it ships with the software and can be
   *  neither deleted, switched off, renamed nor rebuilt. `details.systemKey` names the part. */
  | 'SYSTEM_APP_PROTECTED'
  /** Add/update without a key field: neither the file nor the settings are to blame — what is
   *  missing is the information by which a known record could be recognized (ADR 0077). */
  | 'IMPORT_KEY_FIELD_REQUIRED'
  // Query / Records
  | 'QUERY_ERROR'
  /** The data source of an element failed — the foreign interface refused (401/429/422) or
   *  reported an error with `200`. Deliberately next to QUERY_ERROR: there a query is off, here a
   *  **foreign** party answers, and the remedy is a different one (key, quota, parameter — not
   *  the query). ADR 0112. */
  | 'DATA_SOURCE_ERROR'
  | 'READ_ONLY'
  // Action-/Workflow-Engine
  | 'UNKNOWN_STEP'
  | 'UNKNOWN_WF_STEP'
  // Workflow-Approval/Waiting
  | 'NOT_WAITING'
  | 'ALREADY_RESOLVED'
  /** The return at a human wait point does not fit the step — read-only row foreign, row
   *  added/deleted without permission, cell value invalid.
   *  `details.issues` names each place. */
  | 'INTERACTION_INVALID'
  /** The step requires a justification for this decision (`requireComment`, ADR 0416). */
  | 'COMMENT_REQUIRED'
  /** A group task has been taken over by someone else (ADR 0417); `details.claimedBy`. */
  | 'CLAIMED'
  // Wait point missing in the current version / saving would hit waiting runs (ADR 0309)
  | 'WAIT_POINT_GONE'
  | 'WAITING_RUNS_AFFECTED'
  // Secrets (G1)
  | 'SECRET_DECRYPT_FAILED'
  | 'SECRETS_NOT_CONFIGURED'
  | 'UNKNOWN_SECRET_PROVIDER'
  // A configuration reference to an environment variable that is not released (ADR 0164).
  | 'SECRET_ENV_NOT_ALLOWED'
  // KI (Phase 16 / G2)
  | 'AI_NOT_CONFIGURED'
  | 'AI_TIMEOUT'
  /** The chosen model delivered no council result (ADR 0090) — it is not a setup with
   *  `mode: council`. Deliberately a code of its own next to AI_NOT_CONFIGURED: the AI is set up,
   *  just not as a panel; the two cases call for very different remedies. */
  | 'AI_NO_COUNCIL_RESULT'
  /** The model's answer is unreadable — usually cut off at the length limit (ADR 0247).
   *  Deliberately next to AI_TIMEOUT: the model did answer, just not in the requested form; an
   *  empty result in its place would look like “nothing to suggest". */
  | 'AI_REPLY_UNREADABLE'
  /** The AI provider answered with an error or was unreachable (ADR 0248, 502).
   *  The message is **sanitized** — classification plus a short version without links, keys and
   *  identifiers; the body as it arrived is seen only by the server log. */
  | 'AI_PROVIDER_ERROR'
  /** An enforcing AI quota is exhausted for today (ADR 0181, 429). Deliberately next to
   *  RATE_LIMITED: the request limit frees up again after a minute, the quota only the next
   *  day or through the operator — so the UI says something different. */
  | 'AI_BUDGET_EXHAUSTED'
  /** The budget **in Core** is exhausted (ADR 0460, 429): Core answered with `BUDGET_EXCEEDED`.
   *  Deliberately next to AI_BUDGET_EXHAUSTED: the limit sits in a different place (Operations ›
   *  Budgets in Core, ADR 0462) and counts by UTC — and next to AI_PROVIDER_ERROR, because it is
   *  no throttling by the provider that passes after a minute. */
  | 'AI_CORE_BUDGET_EXHAUSTED'
  /** Agents of Core (ADR 0510): no connection to Core, Core not reachable, Core too old for the
   *  agent bridge (Core ADR-086), or Core refused — its code is then in
   *  `details.coreCode` (e.g. `PARAM_NOT_ALLOWED`, `AGENT_PAUSED`, `RUN_CANCELLED`). */
  | 'CORE_NOT_CONNECTED'
  | 'CORE_UNREACHABLE'
  | 'CORE_OUTDATED'
  | 'CORE_AGENT_ERROR'
  /** The PII protection of an external AI connection (ADR 0255): `BLOCKED` — the connection does not
   *  let calls with personal data out (422); `UNRESOLVED` — the answer contains a placeholder that
   *  is mapped to no value and is not used (502); `FAILED` — the filter failed or the content is
   *  too large, and the call does not go out unchecked. */
  | 'AI_PII_BLOCKED'
  | 'AI_PII_UNRESOLVED'
  | 'AI_PII_FAILED'
  /** An image or PDF is to go to an external AI connection that accepts no files (ADR 0256,
   *  422) — a scan cannot be filtered; enable it on the connection. */
  | 'AI_FILES_BLOCKED'
  /** The app wants to use a model of a global AI connection without a grant (ADR 0223, 403).
   *  Deliberately next to FORBIDDEN: the remedy is a specific one — the grant in the
   *  “Datenzugriff” (data access) tab —, not a role for the user. */
  | 'LLM_NOT_GRANTED'
  /** The solver service is not reachable, did not accept the job or answered with an error
   *  (ADR 0151). Deliberately a code of its own next to CONNECTOR_ERROR: the service is a part of
   *  the deployment, not a connector created by the user — the remedy lies with operations
   *  (container running? address in the instance settings correct?), not in an app. */
  | 'SOLVER_SERVICE_ERROR'
  /** The “Blick” (view) service (ADR 0396) did not answer or reported an error — operations, not an app. */
  | 'BLICK_SERVICE_ERROR'
  /** The “Blick” (view) service was unreachable, too slow (first view after a cold start) or
   *  busy (ADR 0500) — a state of the service that `look_at_page` reports as `available: false`,
   *  not as an error of the assistant. */
  | 'BLICK_UNAVAILABLE';
