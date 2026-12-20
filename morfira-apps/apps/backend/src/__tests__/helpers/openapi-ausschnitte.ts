/**
 * Small, **self-written** excerpts in the shape of Jira and Graph descriptions (ADR 0444)
 * — not a copy of the real files (they do not belong in the repository; Spike V5 measured them). They
 * carry exactly the quirks on which the scaffolder and the index used to go wrong.
 */

/** Jira shape: two authentication types (OAuth2 Authorization Code only first, then Basic), placeholder host. */
export const JIRA_AUSSCHNITT = {
  openapi: '3.0.1',
  info: { title: 'Jira-ähnliche Schnittstelle', version: '1.0' },
  servers: [{ url: 'https://your-domain.atlassian.net' }],
  components: {
    securitySchemes: {
      OAuth2: {
        type: 'oauth2',
        flows: {
          authorizationCode: {
            authorizationUrl: 'https://auth.atlassian.com/authorize',
            tokenUrl: 'https://auth.atlassian.com/oauth/token',
            scopes: { 'read:jira-work': 'lesen' },
          },
        },
      },
      basicAuth: { type: 'http', scheme: 'basic' },
    },
    schemas: {
      ErrorCollection: {
        type: 'object',
        properties: {
          errorMessages: { type: 'array', items: { type: 'string' } },
          errors: { type: 'object' },
        },
      },
      IssueBean: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          key: { type: 'string' },
          fields: { type: 'object' },
          transitions: { type: 'array', items: { type: 'object' } },
        },
      },
      SearchResults: {
        type: 'object',
        properties: {
          issues: { type: 'array', items: { $ref: '#/components/schemas/IssueBean' } },
          nextPageToken: { type: 'string' },
          isLast: { type: 'boolean' },
        },
      },
      IssueUpdate: {
        type: 'object',
        required: ['fields'],
        properties: {
          fields: { type: 'object', description: 'Die Felder des Vorgangs.' },
          historyMetadata: { allOf: [{ $ref: '#/components/schemas/HistoryMetadata' }] },
          labels: { type: 'array', items: { type: 'string' } },
          prioritaet: { type: 'string', enum: ['hoch', 'mittel', 'niedrig'], default: 'mittel' },
        },
      },
      HistoryMetadata: { type: 'object', properties: { type: { type: 'string' } } },
    },
  },
  paths: {
    '/rest/api/3/announcementBanner': {
      get: { operationId: 'getBanner', summary: 'Get announcement banner configuration' },
    },
    '/rest/api/3/myself': { get: { operationId: 'getCurrentUser', summary: 'Get current user' } },
    '/rest/api/3/issue/{issueIdOrKey}': {
      get: {
        operationId: 'getIssue',
        summary: 'Get issue',
        tags: ['Issues'],
        parameters: [
          { name: 'issueIdOrKey', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'fieldsByKeys', in: 'query', schema: { type: 'boolean', default: false } },
          { name: 'expand', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'ok',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/IssueBean' } } },
          },
          '404': {
            description: 'nicht da',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorCollection' } },
            },
          },
        },
      },
      put: {
        operationId: 'editIssue',
        summary: 'Edit issue',
        tags: ['Issues'],
        parameters: [
          { name: 'issueIdOrKey', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'Authorization', in: 'header', schema: { type: 'string' } },
          { name: 'session', in: 'cookie', schema: { type: 'string' } },
        ],
        requestBody: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/IssueUpdate' } } },
        },
        responses: { '204': { description: 'ok' } },
      },
    },
    '/rest/api/3/issue': {
      post: {
        operationId: 'createIssue',
        summary: 'Create issue',
        tags: ['Issues'],
        requestBody: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/IssueUpdate' } } },
        },
        responses: { '201': { description: 'angelegt' } },
      },
    },
    '/rest/api/3/search/jql': {
      get: {
        operationId: 'searchIssuesUsingJql',
        summary: 'Search for issues using JQL',
        tags: ['Issue search'],
        parameters: [
          { name: 'jql', in: 'query', schema: { type: 'string' } },
          { name: 'nextPageToken', in: 'query', schema: { type: 'string' } },
          { name: 'maxResults', in: 'query', schema: { type: 'integer', default: 50 } },
        ],
        responses: {
          '200': {
            description: 'ok',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SearchResults' } },
            },
          },
        },
      },
    },
    '/rest/api/3/issue/{issueIdOrKey}/attachments': {
      post: {
        operationId: 'addAttachment',
        summary: 'Add attachment',
        tags: ['Issue attachments'],
        parameters: [{ name: 'issueIdOrKey', in: 'path', required: true }],
        requestBody: { content: { 'multipart/form-data': { schema: { type: 'object' } } } },
        responses: { '200': { description: 'ok' } },
      },
    },
    '/rest/api/2/search': {
      get: { operationId: 'searchOld', summary: 'Search (old)', deprecated: true },
    },
  },
};

/** Graph shape as YAML: no authentication types, `x-ms-pageable`, `@odata.nextLink`, mirror image `/me`. */
export const GRAPH_AUSSCHNITT_YAML = `openapi: 3.0.4
info:
  title: OData Service for namespace microsoft.graph
  version: v1.0
servers:
  - url: https://graph.microsoft.com/v1.0
paths:
  /admin:
    get:
      operationId: admin.GetAdmin
      summary: Get admin
  /me/messages:
    get:
      operationId: me.ListMessages
      summary: List messages
      tags: [me.message]
      x-ms-pageable:
        nextLinkName: '@odata.nextLink'
  /users/{user-id}/messages:
    get:
      operationId: users.ListMessages
      summary: List messages
      tags: [users.message]
      parameters:
        - name: user-id
          in: path
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/top'
        - name: $select
          in: query
          explode: false
          schema:
            type: array
            items: { type: string }
      responses:
        2XX:
          $ref: '#/components/responses/MessageCollection'
        4XX:
          $ref: '#/components/responses/error'
      x-ms-pageable:
        nextLinkName: '@odata.nextLink'
        operationName: listMore
  /users/{user-id}/sendMail:
    post:
      operationId: users.user.sendMail
      summary: Invoke action sendMail
      tags: [users.user.Actions]
      parameters:
        - name: user-id
          in: path
          required: true
          schema: { type: string }
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                Message:
                  $ref: '#/components/schemas/microsoft.graph.message'
                SaveToSentItems:
                  type: boolean
                  default: false
      responses:
        '204': { description: Success }
components:
  parameters:
    top:
      name: $top
      in: query
      schema: { type: integer, minimum: 0 }
  responses:
    MessageCollection:
      description: Retrieved collection
      content:
        application/json:
          schema:
            type: object
            properties:
              value:
                type: array
                items:
                  $ref: '#/components/schemas/microsoft.graph.message'
              '@odata.nextLink':
                type: string
    error:
      description: error
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/microsoft.graph.ODataErrors.ODataError'
  schemas:
    microsoft.graph.message:
      type: object
      required: ['@odata.type']
      properties:
        subject: { type: string }
        receivedDateTime: { type: string, format: date-time }
        '@odata.type': { type: string }
    microsoft.graph.ODataErrors.ODataError:
      type: object
      properties:
        error:
          type: object
          properties:
            code: { type: string }
            message: { type: string }
`;

/** A `$ref` cycle and an external reference — both must never hang and never query the network. */
export const BOESE_REFS = {
  openapi: '3.0.0',
  info: { title: 'Zyklen', version: '1' },
  paths: {
    '/a': {
      post: {
        operationId: 'zyklus',
        requestBody: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } },
        },
        responses: {
          '200': {
            content: { 'application/json': { schema: { $ref: 'https://evil.example/x.json' } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      A: { $ref: '#/components/schemas/B' },
      B: { $ref: '#/components/schemas/A' },
    },
  },
};

/**
 * A YAML bomb (Billion Laughs): Each level refers nine times to the previous one — written out it would be
 * 9^9 ≈ 387 million nodes. Parsed as a graph there are few; any traversal without a budget would be exponential.
 */
export function yamlBombe(): string {
  const zeilen = ['openapi: 3.0.0', 'info: { title: bombe, version: "1" }', 'x-l0: &l0 ["lol"]'];
  for (let i = 1; i <= 9; i++) {
    const vorige = Array.from({ length: 9 }, () => `*l${i - 1}`).join(', ');
    zeilen.push(`x-l${i}: &l${i} [${vorige}]`);
  }
  zeilen.push(
    'components:',
    '  securitySchemes: { anker: { type: apiKey, in: header, name: X-Key, x-bombe: *l9 } }',
    'paths:',
    '  /bombe:',
    '    post:',
    '      operationId: bombe',
    '      requestBody:',
    '        content:',
    '          application/json:',
    '            schema:',
    '              type: object',
    '              properties:',
    '                last: { type: array, items: *l9 }',
    '      responses:',
    "        '200': { description: ok, x-bombe: *l9 }"
  );
  return zeilen.join('\n');
}

/** A description with `n` operations (for the limit on the count). */
export function vieleOperationen(n: number): Record<string, unknown> {
  const paths: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) paths[`/ding/${i}`] = { get: { operationId: `ding${i}` } };
  return { openapi: '3.0.0', info: { title: 'viele', version: '1' }, paths };
}
