import type { ConnectorOperationInput } from '@morfira/zod-schemas';

/**
 * The ten operations from Spike V1 in the final shape of the descriptor (ADR 0439). Written against
 * the public descriptions of Jira Cloud and Microsoft Graph — **not** run against the real
 * services. They are test subjects for the schema and, against a test server that reproduces the
 * shape of the counterparts, for the step `connector_call`.
 *
 * Deviations from the paper draft of the spike:
 *  - J1: JQL from project and date via a query template with `jql-string` (Ä12) instead of free text.
 *  - G2: without attachment — parameter type `file` is not in this cut (ADR 0439); the attachment stays
 *    with `http_request`. J5 and G5 therefore appear below as **rejected** cases.
 *  - G4: `transactionId` as an optional body parameter instead of `${run.id}` — a template only knows
 *    `${param.<key>}`; the step sets the value.
 */

export const J1_VORGAENGE_SUCHEN: ConnectorOperationInput = {
  key: 'vorgaenge_suchen',
  label: 'Vorgänge suchen',
  effect: 'read',
  method: 'GET',
  path: '/rest/api/3/search/jql',
  params: [
    {
      key: 'projekt',
      label: 'Projekt',
      in: 'query',
      type: 'text',
      required: true,
      encode: 'jql-string',
    },
    {
      key: 'seit',
      label: 'Geändert seit',
      in: 'query',
      type: 'date',
      required: true,
      encode: 'jql-string',
    },
    {
      key: 'felder',
      in: 'query',
      name: 'fields',
      type: 'text',
      default: 'summary,status,assignee,updated',
      fixed: true,
    },
    { key: 'seitengroesse', in: 'query', name: 'maxResults', type: 'number', default: 50 },
  ],
  query: { jql: 'project = ${param.projekt} AND updated >= ${param.seit} ORDER BY updated DESC' },
  resultPath: 'issues',
  paginate: {
    mode: 'cursor',
    nextPath: 'nextPageToken',
    cursorParam: 'nextPageToken',
    maxPages: 20,
  },
  errorPaths: ['errorMessages', 'errors'],
  fields: ['key', 'fields.summary', 'fields.status.name', 'fields.assignee.displayName'],
};

export const J2_VORGANG_LESEN: ConnectorOperationInput = {
  key: 'vorgang_lesen',
  label: 'Vorgang lesen',
  effect: 'read',
  method: 'GET',
  path: '/rest/api/3/issue/{schluessel}',
  params: [
    {
      key: 'schluessel',
      label: 'Vorgang (z. B. ABC-123)',
      in: 'path',
      type: 'text',
      required: true,
    },
    {
      key: 'felder',
      in: 'query',
      name: 'fields',
      type: 'text',
      default: 'summary,status,assignee,description,duedate',
    },
  ],
  errorPaths: ['errorMessages', 'errors'],
  fields: ['key', 'fields.summary', 'fields.status.name', 'fields.duedate'],
};

export const J3_VORGANG_ANLEGEN: ConnectorOperationInput = {
  key: 'vorgang_anlegen',
  label: 'Vorgang anlegen',
  effect: 'write',
  method: 'POST',
  path: '/rest/api/3/issue',
  params: [
    { key: 'projekt', label: 'Projekt-ID', in: 'body', type: 'text', required: true },
    { key: 'typ', label: 'Vorgangstyp-ID', in: 'body', type: 'text', required: true },
    { key: 'titel', label: 'Zusammenfassung', in: 'body', type: 'text', required: true },
    { key: 'text', label: 'Beschreibung', in: 'body', type: 'text' },
    { key: 'faellig', label: 'Fällig am', in: 'body', type: 'date', format: 'date' },
    { key: 'labels', label: 'Labels', in: 'body', type: 'list' },
  ],
  body: {
    fields: {
      project: { id: '${param.projekt}' },
      issuetype: { id: '${param.typ}' },
      summary: '${param.titel}',
      description: {
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '${param.text}' }] }],
      },
      duedate: '${param.faellig}',
      labels: '${param.labels}',
    },
  },
  errorPaths: ['errorMessages', 'errors'],
  fields: ['id', 'key', 'self'],
};

export const J4A_VORGANG_AENDERN: ConnectorOperationInput = {
  key: 'vorgang_aendern',
  label: 'Vorgang ändern',
  effect: 'write',
  method: 'PUT',
  path: '/rest/api/3/issue/{schluessel}',
  params: [
    { key: 'schluessel', in: 'path', type: 'text', required: true },
    { key: 'titel', in: 'body', type: 'text' },
    { key: 'faellig', in: 'body', type: 'date' },
    { key: 'benachrichtigen', in: 'query', name: 'notifyUsers', type: 'boolean', default: true },
  ],
  body: { fields: { summary: '${param.titel}', duedate: '${param.faellig}' } },
  errorPaths: ['errorMessages', 'errors'],
};

export const J4B_UEBERGAENGE_LESEN: ConnectorOperationInput = {
  key: 'uebergaenge_lesen',
  label: 'Mögliche Statuswechsel',
  effect: 'read',
  method: 'GET',
  path: '/rest/api/3/issue/{schluessel}/transitions',
  params: [{ key: 'schluessel', in: 'path', type: 'text', required: true }],
  resultPath: 'transitions',
  fields: ['id', 'name', 'to.name'],
};

export const J4B_STATUS_WECHSELN: ConnectorOperationInput = {
  key: 'status_wechseln',
  label: 'Status wechseln',
  effect: 'write',
  method: 'POST',
  path: '/rest/api/3/issue/{schluessel}/transitions',
  params: [
    { key: 'schluessel', in: 'path', type: 'text', required: true },
    { key: 'uebergang', label: 'Übergangs-ID', in: 'body', type: 'text', required: true },
  ],
  body: { transition: { id: '${param.uebergang}' } },
};

export const G1_NACHRICHTEN_LESEN: ConnectorOperationInput = {
  key: 'nachrichten_lesen',
  label: 'Nachrichten lesen',
  effect: 'read',
  method: 'GET',
  path: '/users/{postfach}/messages',
  headers: { Prefer: 'outlook.body-content-type="text"' },
  params: [
    { key: 'postfach', label: 'Postfach (Adresse)', in: 'path', type: 'text', required: true },
    {
      key: 'auswahl',
      in: 'query',
      name: '$select',
      type: 'text',
      default: 'subject,from,receivedDateTime,hasAttachments,bodyPreview',
      fixed: true,
    },
    { key: 'absender', label: 'Absender', in: 'query', type: 'text', encode: 'odata-string' },
    { key: 'anzahl', in: 'query', name: '$top', type: 'number', default: 50 },
  ],
  query: { $filter: 'from/emailAddress/address eq ${param.absender}' },
  resultPath: 'value',
  paginate: { mode: 'nextUrl', nextPath: '@odata.nextLink', maxPages: 20 },
  errorPaths: ['error.message'],
  fields: ['subject', 'from.emailAddress.address', 'receivedDateTime', 'hasAttachments'],
};

export const G2_MAIL_SENDEN: ConnectorOperationInput = {
  key: 'mail_senden',
  label: 'Mail senden',
  effect: 'write',
  method: 'POST',
  path: '/users/{postfach}/sendMail',
  params: [
    { key: 'postfach', label: 'Absender-Postfach', in: 'path', type: 'text', required: true },
    {
      key: 'an',
      label: 'An',
      in: 'body',
      type: 'list',
      required: true,
      itemTemplate: { emailAddress: { address: '${item}' } },
    },
    { key: 'betreff', label: 'Betreff', in: 'body', type: 'text', required: true },
    { key: 'text', label: 'Text', in: 'body', type: 'text', required: true },
  ],
  body: {
    message: {
      subject: '${param.betreff}',
      body: { contentType: 'Text', content: '${param.text}' },
      toRecipients: '${param.an}',
    },
    saveToSentItems: true,
  },
  errorPaths: ['error.message'],
};

export const G3_TERMINE_LESEN: ConnectorOperationInput = {
  key: 'termine_lesen',
  label: 'Termine lesen',
  effect: 'read',
  method: 'GET',
  path: '/users/{postfach}/calendarView',
  headers: { Prefer: 'outlook.timezone="W. Europe Standard Time"' },
  params: [
    { key: 'postfach', in: 'path', type: 'text', required: true },
    {
      key: 'von',
      in: 'query',
      name: 'startDateTime',
      type: 'datetime',
      format: 'iso-offset',
      required: true,
    },
    {
      key: 'bis',
      in: 'query',
      name: 'endDateTime',
      type: 'datetime',
      format: 'iso-offset',
      required: true,
    },
    {
      key: 'auswahl',
      in: 'query',
      name: '$select',
      type: 'text',
      default: 'subject,start,end,location,organizer',
      fixed: true,
    },
  ],
  resultPath: 'value',
  paginate: { mode: 'nextUrl', nextPath: '@odata.nextLink', maxPages: 20 },
  errorPaths: ['error.message'],
  fields: ['subject', 'start.dateTime', 'end.dateTime', 'location.displayName'],
};

export const G4_TERMIN_ANLEGEN: ConnectorOperationInput = {
  key: 'termin_anlegen',
  label: 'Termin anlegen',
  effect: 'write',
  method: 'POST',
  path: '/users/{postfach}/events',
  params: [
    { key: 'postfach', in: 'path', type: 'text', required: true },
    { key: 'titel', in: 'body', type: 'text', required: true },
    { key: 'beginn', in: 'body', type: 'datetime', format: 'local', required: true },
    { key: 'ende', in: 'body', type: 'datetime', format: 'local', required: true },
    { key: 'ort', in: 'body', type: 'text' },
    {
      key: 'teilnehmer',
      in: 'body',
      type: 'list',
      itemTemplate: { emailAddress: { address: '${item}' }, type: 'required' },
    },
    { key: 'transaktion', in: 'body', type: 'text' },
  ],
  body: {
    subject: '${param.titel}',
    start: { dateTime: '${param.beginn}', timeZone: 'W. Europe Standard Time' },
    end: { dateTime: '${param.ende}', timeZone: 'W. Europe Standard Time' },
    location: { displayName: '${param.ort}' },
    attendees: '${param.teilnehmer}',
    transactionId: '${param.transaktion}',
  },
  errorPaths: ['error.message'],
  fields: ['id', 'webLink'],
};

/** The ten that the descriptor must support (Spike V1, § 3.6). */
export const SPIKE_OPERATIONEN = {
  jira: [
    J1_VORGAENGE_SUCHEN,
    J2_VORGANG_LESEN,
    J3_VORGANG_ANLEGEN,
    J4A_VORGANG_AENDERN,
    J4B_UEBERGAENGE_LESEN,
    J4B_STATUS_WECHSELN,
  ],
  graph: [G1_NACHRICHTEN_LESEN, G2_MAIL_SENDEN, G3_TERMINE_LESEN, G4_TERMIN_ANLEGEN],
};

/**
 * Not in this cut (ADR 0439): file as a parameter and `multipart`. The schema rejects them —
 * the way for that remains `http_request` with `multipart.fileSourceKey` or `${vars.datei.base64}`.
 */
export const J5_DATEI_ANHAENGEN_UNGETRAGEN = {
  key: 'datei_anhaengen',
  label: 'Datei anhängen',
  effect: 'write',
  method: 'POST',
  path: '/rest/api/3/issue/{schluessel}/attachments',
  headers: { 'X-Atlassian-Token': 'no-check' },
  params: [
    { key: 'schluessel', in: 'path', type: 'text', required: true },
    { key: 'datei', in: 'body', type: 'file', required: true },
  ],
  bodyType: 'multipart',
};

export const G5_ANHANG_UNGETRAGEN = {
  key: 'anhang_an_nachricht',
  label: 'Datei an Nachricht hängen',
  effect: 'write',
  method: 'POST',
  path: '/users/{postfach}/messages/{nachricht}/attachments',
  params: [
    { key: 'postfach', in: 'path', type: 'text', required: true },
    { key: 'nachricht', in: 'path', type: 'text', required: true },
    { key: 'datei', in: 'body', type: 'file', maxBytes: 3000000, required: true },
  ],
  body: {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: '${param.datei.filename}',
    contentBytes: '${param.datei.base64}',
  },
};

/**
 * G5 without file type (K9, correction round): Graph's attachment is JSON with `contentBytes` (base64) — that
 * does not depend on `multipart`. With three text parameters it can be built; the step inserts
 * `${vars.datei.filename}`, `${vars.datei.mimeType}`, `${vars.datei.base64}`. A maximum size
 * (Graph: under 3 MB) is not checked by the operation — that remains with the builder.
 */
export const G5_ANHANG_ALS_TEXT: ConnectorOperationInput = {
  key: 'anhang_an_nachricht',
  label: 'Datei an Nachricht hängen',
  effect: 'write',
  method: 'POST',
  path: '/users/{postfach}/messages/{nachricht}/attachments',
  params: [
    { key: 'postfach', in: 'path', type: 'text', required: true },
    { key: 'nachricht', in: 'path', type: 'text', required: true },
    { key: 'dateiname', in: 'body', type: 'text', required: true },
    { key: 'dateityp', in: 'body', type: 'text', default: 'application/octet-stream' },
    { key: 'inhalt_base64', in: 'body', type: 'text', required: true },
  ],
  body: {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: '${param.dateiname}',
    contentType: '${param.dateityp}',
    contentBytes: '${param.inhalt_base64}',
  },
  errorPaths: ['error.message'],
};
