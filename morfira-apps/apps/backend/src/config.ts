import { z } from 'zod';

/**
 * Central, Zod-validated core configuration (env seam).
 *
 * Single source of truth for the non-secret core configuration: instead of scattered
 * `process.env['…'] ?? 'default'` accesses across the services, the env is typed
 * **once** here and given defaults. Analogous to the secrets seam (`resolveSecret`,
 * G1) for secrets, `config` is the permitted read point for core env.
 *
 * Deliberate exceptions that must read **live** from `process.env['NODE_ENV']` (not the
 * snapshot): the `local` auth provider guard (`services/auth/providers/local.ts`), the
 * login path and the dev logging in `app.ts` — their behavior depends on the *current*
 * NODE_ENV and is switched live in tests. The mandatory production check
 * (insecure defaults, auth provider) remains the startup guard (`startup-checks.ts`),
 * which reads the raw env — `config` deliberately does not throw here.
 */

const DEV_JWT_SECRET = 'dev-secret-change-in-production';
const DEV_COOKIE_SECRET = 'dev-cookie-secret';
const DEV_CORS_ORIGIN = 'http://localhost:5173';
const DEV_DATABASE_URL = 'postgresql://morfira:morfira_dev@localhost:5432/morfira';

const configSchema = z.object({
  nodeEnv: z.string().default('development'),
  port: z.coerce.number().int().positive().default(3001),
  // How many proxy hops in front of the backend add to `X-Forwarded-For` (ADR 0177). The number must
  // match the deployment form: base Compose = 1 (nginx), TLS overlay = 2 (Caddy → nginx). Too small ⇒
  // `req.ip` is a proxy's address and all clients share ONE rate limit; too large ⇒
  // a client can choose its own address via header. Only a hop **count** 0–10: Express
  // would also accept `true` — that would mean "trust everyone" and be a forgeable limit. An
  // invalid value aborts startup instead of silently taking a default.
  trustProxyHops: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(0).max(10).default(1)
  ),
  // Verbosity of the structured log (ADR 0140). Empty = the logger's default
  // (`info`, `silent` in tests) — a set level wins, so that an instance can see more when in doubt
  // without being rebuilt.
  logLevel: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  databaseUrl: z.string().min(1).default(DEV_DATABASE_URL),
  // Separate logins (ADR 0207): authored SQL reads as its own role
  // (`app_reader`, without secrets), the backup as `morfira_backup` (both schemas, read only).
  // Empty ⇒ the same connection as `databaseUrl` — an installation from before the separation.
  readDatabaseUrl: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  backupDatabaseUrl: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // Structure changes at runtime (ADR 0210): create and remove schemas per app — as the
  // owner role `app_owner`, because the runtime role may not change structure.
  ddlDatabaseUrl: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // Per-app roles (ADR 0216): from this secret the backend derives the passwords of the login
  // roles `<schema>__lesen/__schreiben` (HMAC). Empty ⇒ no per-app roles — authored SQL runs
  // as before as `app_reader` or on the run connection (installation before the changeover).
  appDbRoleSecret: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
  // At most this many connections of the app roles at once, across all apps (ADR 0216). Budget with
  // `max_connections = 100`: Core ≤ 30, apps pools 20 + 10 + 2, 3 reserved — leaving 35.
  appDbRoleConnections: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(2).max(500).default(20)
  ),
  jwtSecret: z.string().min(1).default(DEV_JWT_SECRET),
  cookieSecret: z.string().min(1).default(DEV_COOKIE_SECRET),
  corsOrigin: z.string().min(1).default(DEV_CORS_ORIGIN),
  // Lifetime of the session JWT in hours (ADR 0171). Default 24 hours (ADR 0179; seven days until
  // then): an unnoticed stolen token is valid for one day at most; whoever wants longer sets it — how
  // long a login lasts remains an operator decision. Upper bound one year, so that a
  // typo does not create an "eternal" session. Empty = default (an empty `SESSION_TTL_HOURS=` in the
  // .env must never prevent startup).
  sessionTtlHours: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().positive().max(8760).default(24)
  ),
  frontendUrl: z.string().min(1).optional(),
  // Default language of the instance (ADR 0589), ISO 639-1. Applies where nothing more specific is
  // known: a user without a stored choice whose browser speaks no supported language, background
  // work for such a user, and the fallback of `$i18n` content. The installer writes it
  // (`MORFIRA_DEFAULT_LOCALE` → `DEFAULT_LOCALE`); missing or empty = `de`, so that an existing
  // instance keeps its language after an upgrade. Only the format is checked — the set of
  // languages lives in the frontend locale manifest (ADR 0026, G6).
  defaultLocale: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[a-z]{2}$/, 'DEFAULT_LOCALE must be a two-letter language code (ISO 639-1)')
      .default('de')
  ),
  // Region of the instance (ADR 0590), ISO 3166-1 alpha-2: how dates, numbers and the first day of
  // the week look. Combined with the interface language (`en` + `DE` → `en-DE`): English words,
  // German date order and decimal comma. Missing or empty = `DE`.
  defaultRegion: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[A-Z]{2}$/, 'DEFAULT_REGION must be a two-letter country code (ISO 3166-1), e.g. DE')
      .default('DE')
  ),
  // Currency of amounts without a currency of their own (ADR 0590), ISO 4217. Missing or empty = EUR.
  defaultCurrency: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(
        /^[A-Z]{3}$/,
        'DEFAULT_CURRENCY must be a three-letter currency code (ISO 4217), e.g. EUR'
      )
      .default('EUR')
  ),
  // Skill provenance (stage B / AL4): trusted publisher keys as
  // `<id>:<base64-SPKI-DER>`, comma-separated. Optional — if absent, every skill counts as "not
  // verified" (allowed, marked in the UI). Public keys are not secret ⇒ core env, not a secret.
  skillTrustedKeys: z.string().optional(),
  // Governance gate (stage B / AL4): when active, a **second** admin must approve a skill
  // before it can be activated (two-person rule).
  skillRequireApproval: z.preprocess((v) => v === 'true' || v === '1', z.boolean()).default(false),
  // Build-time plugins (stage C / AL7, optional): comma-separated module specifiers that are hooked
  // into the build-time registries at startup (full in-process code, redeploy price). Empty =
  // no plugins. The actual trust decision is made by the operator (single-tenant).
  backendPlugins: z.string().optional(),
  // Target directory of the backup scheduler (ADR 0046). Deployment-fixed (volume/mount) ⇒ env instead of
  // instance_setting; if absent, the scheduler stays inactive ("not configured", no error run).
  backupDir: z.string().optional(),
  // Suite-internal MCP access (P6): the token with which Core's agent uses Apps as a tool.
  // Foreign projects get an account from `app.mcp_client` (mig. 106) instead — this
  // token remains the one, deliberately set house key. If absent, the internal path is closed.
  mcpToken: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // Validation service for e-invoices (KoSIT validator, ADR 0316). Part of the deployment like the
  // backup target, hence env instead of instance_setting: the overlay `docker-compose.morfira.einvoice.yml`
  // sets the address, whoever switches it on has to enter nothing. Empty ⇒ "not validated", never "valid".
  einvoiceValidatorUrl: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().url().optional()
  ),
  // Service "Blick" (look; ADR 0396): the overlay `docker-compose.morfira.blick.yml` sets the address.
  // Empty ⇒ `look_at_page` reports "not available".
  blickUrl: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  // Dictation (ADR 0522): the overlay `docker-compose.morfira.diktat.yml` sets the address and model of
  // the local transcription service. Empty ⇒ no dictation, the notebook lacks the button. The model is
  // the same one that `scripts/enable-diktat.sh` fetched.
  transkriptionUrl: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  transkriptionModel: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(1).max(200).default('Systran/faster-whisper-small')
  ),
  // Update visibility in admin (ADR 0048): installed suite version (set by upgrade.sh/Compose)
  // and the release feed that is checked against (GitHub releases form). Empty values fall back to
  // the defaults (an empty SUITE_VERSION= in the .env must never prevent startup).
  suiteVersion: z.preprocess((v) => (v === '' ? undefined : v), z.string().default('dev')),
  // Outbound proxy (ADR 0516): applies only if Node also uses it — `NODE_USE_ENV_PROXY=1` plus
  // `HTTPS_PROXY`/`HTTP_PROXY` (Compose sets both from `MORFIRA_HTTPS_PROXY`). Then the SSRF protection may
  // let a name that only the proxy can resolve go through the proxy.
  outboundProxy: z.boolean().default(false),
  updateFeedUrl: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().default('https://api.github.com/repos/morfira-app/morfira/releases/latest')
  ),
  // Built-in parts of Morfira with the version (ADR 0451): at startup the backend reconciles the
  // Core administration and Knowledge with the bundles in the image — create what is missing, upgrade what differs.
  // A switch of its own, because `NODE_ENV` will not do (the bundle runs as `development` out of the box):
  // Compose switches it on, development and tests leave it off — otherwise every start would put
  // a console into the development database. Only an explicit `true`/`1` switches it on.
  bestandteileAbgleich: z.preprocess((v) => v === 'true' || v === '1', z.boolean()).default(false),
  // Where the bundles are. The image sets it itself (`apps/backend/Dockerfile`, `/app/bundles`);
  // it is read at runtime, never imported (`check:imports`). Empty ⇒ the reconciliation reports it as
  // an error in the operations check instead of guessing.
  bestandteileDir: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // How the apps backend reaches Core in the Compose network. The bundles carry the development host
  // `http://localhost:8000`; the reconciliation rewrites it to this address (previously the seed,
  // `suite_bundle_mit_internem_host`). Default: the service name in the bundle.
  coreInternalUrl: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().url().default('http://core-backend:8000')
  ),
  // How Core reaches the apps backend in the Compose network — for an agent's MCP toolbox
  // (ADR 0510): Core calls `<this address>/mcp`. Default: the service name in the bundle.
  appsInternalUrl: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().url().default('http://apps-backend:3001')
  ),
  // A foreign AI provider instead of Core (`APPS_AI_BACKEND_BASE_URL` of the .env). Set means: the
  // key `APPS_AI_BACKEND_KEY` belongs to this provider and is never passed to the built-in parts as a
  // Core key — the same precedence rule as before in the seed (ADR 0451, Core ADR-018).
  aiBackendFremdeBasis: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  // Load limits of the main process (ADR 0176). Both protect the one Node process that all
  // users share; empty = default.
  // Concurrently running sandbox workers (JS functions, function columns, WASM) — process-wide.
  sandboxMaxWorkers: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(64).default(4)
  ),
  // Open SSE connections (`/api/stream`) per user; beyond that the oldest is closed.
  sseMaxConnectionsPerUser: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(100).default(10)
  ),
});

export type AppConfig = z.infer<typeof configSchema>;

/** Pure, testable validation — `index.ts`/tests can pass their own env. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse({
    nodeEnv: env['NODE_ENV'],
    port: env['PORT'],
    trustProxyHops: env['TRUST_PROXY_HOPS'],
    logLevel: env['LOG_LEVEL'],
    databaseUrl: env['DATABASE_URL'],
    readDatabaseUrl: env['READ_DATABASE_URL'],
    backupDatabaseUrl: env['BACKUP_DATABASE_URL'],
    ddlDatabaseUrl: env['DDL_DATABASE_URL'],
    appDbRoleSecret: env['APP_DB_ROLE_SECRET'],
    appDbRoleConnections: env['APP_DB_ROLE_CONNECTIONS'],
    jwtSecret: env['JWT_SECRET'],
    cookieSecret: env['COOKIE_SECRET'],
    corsOrigin: env['CORS_ORIGIN'],
    sessionTtlHours: env['SESSION_TTL_HOURS'],
    frontendUrl: env['FRONTEND_URL'],
    defaultLocale: env['DEFAULT_LOCALE'],
    defaultRegion: env['DEFAULT_REGION'],
    defaultCurrency: env['DEFAULT_CURRENCY'],
    skillTrustedKeys: env['SKILL_TRUSTED_PUBLIC_KEYS'],
    skillRequireApproval: env['SKILL_REQUIRE_APPROVAL'],
    backendPlugins: env['BACKEND_PLUGINS'],
    backupDir: env['BACKUP_DIR'],
    mcpToken: env['APPS_MCP_TOKEN'],
    einvoiceValidatorUrl: env['EINVOICE_VALIDATOR_URL'],
    blickUrl: env['BLICK_URL'],
    transkriptionUrl: env['TRANSKRIPTION_URL'],
    transkriptionModel: env['TRANSKRIPTION_MODEL'],
    suiteVersion: env['SUITE_VERSION'],
    outboundProxy:
      env['NODE_USE_ENV_PROXY'] === '1' &&
      Boolean(env['HTTPS_PROXY'] || env['https_proxy'] || env['HTTP_PROXY'] || env['http_proxy']),
    updateFeedUrl: env['UPDATE_FEED_URL'],
    bestandteileAbgleich: env['BESTANDTEILE_ABGLEICH'],
    bestandteileDir: env['BESTANDTEILE_DIR'],
    coreInternalUrl: env['CORE_INTERNAL_URL'],
    appsInternalUrl: env['APPS_INTERNAL_URL'],
    aiBackendFremdeBasis: env['APPS_AI_BACKEND_BASE_URL'],
    sandboxMaxWorkers: env['SANDBOX_MAX_WORKERS'],
    sseMaxConnectionsPerUser: env['SSE_MAX_CONNECTIONS_PER_USER'],
  });
}

/** Snapshot of the core configuration at process start. */
export const config = loadConfig();

/**
 * The **old**, env-bound AI configuration (before mig. 108/ADR 0065). It remains only as
 * grandfathering: an existing deployment has its credentials in the `.env` and has not yet created a
 * connection — without this bridge it would lose its AI on update. `llm-connections.ts`
 * builds the implicit connection `env` from it.
 *
 * Read **live** (not from the start snapshot): it is a migration aid, and tests switch
 * it at runtime — like the documented `NODE_ENV` exceptions above.
 */
const legacyAiEnvSchema = z.object({
  provider: z.string().default('anthropic'),
  openAiBaseUrl: z.string().optional(),
  anthropicApiKey: z.string().optional(),
  model: z.string().optional(),
  requestTimeoutSeconds: z.coerce.number().nonnegative().default(0),
  agentMaxTokens: z.coerce.number().nonnegative().default(0),
  chatMaxTokens: z.coerce.number().nonnegative().default(0),
});
export type LegacyAiEnv = z.infer<typeof legacyAiEnvSchema>;

export function readLegacyAiEnv(env: NodeJS.ProcessEnv = process.env): LegacyAiEnv {
  return legacyAiEnvSchema.parse({
    provider: env['AI_PROVIDER'],
    openAiBaseUrl: env['AI_OPENAI_BASE_URL'],
    anthropicApiKey: env['ANTHROPIC_API_KEY'],
    model: env['AI_MODEL'],
    requestTimeoutSeconds: env['AI_REQUEST_TIMEOUT_S'],
    agentMaxTokens: env['AI_AGENT_MAX_TOKENS'],
    chatMaxTokens: env['AI_MAX_TOKENS'],
  });
}

/**
 * The daily token limit stated at installation (`AI_DAILY_TOKEN_LIMIT`, ADR 0613) — raw, as it stands
 * in the environment. `services/ai/install-budget.ts` reads and interprets it once at startup; an
 * unreadable value means "no statement" there and never aborts startup.
 */
export function readInstallBudgetEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env['AI_DAILY_TOKEN_LIMIT'];
}

/**
 * The instance's mail sending (`SMTP_*`, ADR 0047/0377/0438) — **one** account for `send_email`,
 * operational alerts and the test mail. Not secret; the password (`SMTP_PASS`) and the client secret
 * (`SMTP_OAUTH2_CLIENT_SECRET`) are read by `email.ts` via the secrets seam.
 *
 * Login: without `SMTP_OAUTH2_TOKEN_URL` with user and password as before; with it via SASL
 * `XOAUTH2` with an access token from OAuth2 client credentials (ADR 0438). `SMTP_USER` is then the
 * mailbox address of the login.
 *
 * Read **live** (not from the start snapshot), as before ADR 0438 directly in `email.ts`: tests
 * switch sending at runtime, and the transport is built only once anyway. An empty
 * value counts as not set (Compose passes unset `APPS_SMTP_*` through as `''`) — only the port
 * deliberately stays as before: unset 587, otherwise the number as it is (`''` becomes 0, and nodemailer
 * then chooses 465 or 587 itself according to `secure`). No value aborts startup here; what is missing or
 * does not fit is reported by sending (`smtpKonfigBefund` in `email.ts`).
 */
export interface SmtpEnv {
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  from?: string;
  oauth2TokenUrl?: string;
  oauth2ClientId?: string;
  oauth2Scope?: string;
  /** Raw, as set — `email.ts` checks against `client_secret_post`/`client_secret_basic`. */

  oauth2ClientAuth?: string;
}

export function readSmtpEnv(env: NodeJS.ProcessEnv = process.env): SmtpEnv {
  const out: SmtpEnv = {
    port: env['SMTP_PORT'] === undefined ? 587 : Number(env['SMTP_PORT']),
    secure: env['SMTP_SECURE'] === 'true',
  };
  const namen = {
    host: 'SMTP_HOST',
    user: 'SMTP_USER',
    from: 'SMTP_FROM',
    oauth2TokenUrl: 'SMTP_OAUTH2_TOKEN_URL',
    oauth2ClientId: 'SMTP_OAUTH2_CLIENT_ID',
    oauth2Scope: 'SMTP_OAUTH2_SCOPE',
    oauth2ClientAuth: 'SMTP_OAUTH2_CLIENT_AUTH',
  } as const;
  for (const [feld, name] of Object.entries(namen) as [keyof typeof namen, string][]) {
    const v = env[name]?.trim();
    if (v) out[feld] = v;
  }
  return out;
}
