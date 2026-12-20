import type { BETRIEB } from '../de/betrieb.js';

/** Server texts, group `betrieb` (ADR 0592) — English, the same keys as `de/betrieb.ts`. */
export const BETRIEB_EN: Record<keyof typeof BETRIEB, string> = {
  'betrieb.kontoAufruf':
    'Usage: konto-anlegen.js <login> [--admin] [--superadmin] [--name "display name"]',
  'betrieb.kontoAngelegt':
    'Account “{{login}}” created — the password must be changed at the first sign-in.',
  'betrieb.kontoAngelegtAdmin':
    'Account “{{login}}” created (admin) — the password must be changed at the first sign-in.',
  'betrieb.alarmBetreff': 'Morfira operations alert: {{key}}',
  'betrieb.werkTitel': 'Release {{version}}',
  'betrieb.werkStandVor': 'State before {{titel}}',
  'betrieb.werkAngelegt':
    'Shipped with the version — created by the reconciliation at start (ADR 0451).',
  'betrieb.werkAngewandt':
    'Shipped with the version — applied by the reconciliation at start (ADR 0451). Before: version {{version}}.',
  'betrieb.testAlarmBetreff': 'Morfira: test of the alert notification',
  'betrieb.testAlarmText':
    'This message confirms that operations alerts of your Morfira instance reach you.\nYou do not need to do anything else.',
  'betrieb.unbekannt': 'unknown',
  'betrieb.festplatteVoll':
    'Disk {{prozent}}% full ({{pfad}}) — free up or extend storage, or backups/uploads will fail.',
  'betrieb.backupNieErfolgreich': 'has never succeeded',
  'betrieb.backupSeitStunden': 'has not succeeded for {{stunden}} h',
  'betrieb.backupAlter':
    'Backup {{alter}} — check the log in Admin under Monitoring → Backups (last error: {{fehler}}).',
  'betrieb.backupExtern':
    'Off-site backup disrupted: {{grund}} — check the host job (scripts/backup-db-synology.sh) and the target.',
  'betrieb.loeschkonzept':
    'Retention: policy {{policy}} ({{ziel}}) failed in its last run — due records are not being deleted (error: {{fehler}}). Check the log in Admin under Retention.',
  'betrieb.dokumenteneingang': 'Document intake “{{name}}” (app {{app}}) is disrupted: {{fehler}}.',
  'betrieb.keinErfolgreicherAbruf': 'no successful poll',
  'betrieb.abrufAbgebrochen':
    'Poll on the schedule of workflow “{{name}}”: {{laeufe}} aborted twice by a restart — the item is waiting. Redeliver or discard it in the workflow editor under “Trigger”.',
  'betrieb.abrufRueckstau':
    'Poll on the schedule of workflow “{{name}}”: {{laeufe}} created more than {{tage}} days ago and not started — check the workflow runs.',
  'betrieb.abrufGestoert':
    'Poll on the schedule of workflow “{{name}}” is disrupted ({{art}}{{folge}}) — check its state in the workflow editor under “Trigger”.',
  'betrieb.abrufFolge': ', {{anzahl}}× in a row',
  'betrieb.lauf1': '1 run',
  'betrieb.laeufe': '{{anzahl}} runs',
  'betrieb.coreUnerreichbar':
    'Morfira Core is not reachable ({{verbindung}} · {{grund}}) — knowledge, Core agents and AI calls through the Core will fail. Check the “core-backend” container and the operations check.',
  'betrieb.coreAusfall':
    'Morfira Core reports a failure ({{ausfaelle}}) — check the state under AI & knowledge › AI operations › State.',

  'betrieb.ohneMeldung': 'no message',
  'betrieb.unbekannterAusloeser': 'unknown trigger',
  'betrieb.einAgent': 'An agent',
  'betrieb.coreLaufGescheitert':
    'Morfira Core: run of agent “{{agent}}” failed ({{ausloeser}}): {{fehler}} — check the runs under AI & knowledge › AI operations › Agent runs.',
  'betrieb.coreBudgetWarnung':
    'Budget in Core ({{bereich}}) {{anteil}} used — Whole instance › Operations › Budgets in Core. This is a limit of the Core, not Morfira’s AI quota.',
  'betrieb.coreBudgetErschoepft':
    'Budget in Core ({{bereich}}) is used up — the Core rejects further AI calls in this scope until tomorrow (UTC). Whole instance › Operations › Budgets in Core. This is a limit of the Core, not Morfira’s AI quota.',
  'betrieb.coreAbgleich':
    'Morfira Core: syncing the source “{{quelle}}” fails: {{fehler}} — AI & knowledge › Knowledge base › Sources.',
  'betrieb.corePlugin':
    'Morfira Core: plugin “{{plugin}}” ({{art}}) does not load: {{fehler}} — the capability is missing until it loads. AI & knowledge › Extensions › Plugins.',
  'betrieb.coreUmzug':
    'Morfira Core: moving the collection “{{collection}}” to a new embedder failed: {{fehler}} — it keeps searching with the old one. AI & knowledge › Knowledge base › Collections.',
  'betrieb.genehmigungTitel': 'Approval requested: {{aktion}}',
  'betrieb.genehmigungAdmin':
    '{{agent}} wants to run “{{aktion}}” and is waiting for a decision. Approve or reject under AI & knowledge › AI operations › Autonomy.',
  'betrieb.genehmigungPerson':
    '{{agent}} wants to run “{{aktion}}” and is waiting for your decision — you are responsible for this agent. Approve or reject in Oversight.',
  'betrieb.rueckfrageTitel': '{{agent}} has a question',
  'betrieb.rueckfrageAdmin':
    '{{agent}} cannot continue without an answer and asks its responsible person: “{{frage}}”. The answer continues the run — in Oversight.',
  'betrieb.rueckfragePerson':
    '{{agent}} cannot continue without your answer: “{{frage}}”. You are responsible for this agent. Answer in Oversight; the answer continues its work.',
  'betrieb.ausfuehrungTitel': 'Approved action failed',
  'betrieb.ausfuehrungAdmin':
    'The approved action ({{id}}) ended with “{{status}}”. See the result under AI & knowledge › AI operations › Autonomy.',
  'betrieb.ausfuehrungPerson':
    'An action you approved ({{id}}) ended with “{{status}}”. The result is in Oversight.',

  'betrieb.startFehlt': '{{name}} is missing',
  'betrieb.startSitzungPlatzhalter':
    '{{name}} is a placeholder or dev default — generate your own value (openssl rand -hex 32)',
  'betrieb.startSitzungZuKurz':
    '{{name}} is too short (at least {{laenge}} characters) — with that key any sign-in can be forged',
  'betrieb.startSecretsPlatzhalter':
    'SECRETS_KEY is a placeholder — generate your own value (openssl rand -hex 32)',
  'betrieb.startSecretsZuKurz':
    'SECRETS_KEY is too short (at least {{laenge}} characters) — every value encrypted in the database depends on it',
  'betrieb.startDevLoginGesperrt':
    "Dev login (AUTH_PROVIDER 'local') is blocked — ALLOW_DEV_LOGIN=1 is missing",
  'betrieb.startDevLoginPasswort':
    'Dev login is intended but blocked — DEV_LOGIN_PASSWORD is missing or shorter than {{laenge}} characters',
  'betrieb.startDevLoginAktiv':
    "Dev login is ACTIVE: any user name signs in with the shared password, 'admin' as superadmin — for development and transition only, not for production",
  'betrieb.startCorsFehlt':
    'CORS_ORIGIN is missing (public frontend origin, e.g. https://morfira.example.com)',
  'betrieb.startS3Fehlt': "STORAGE_PROVIDER='s3' is set, but {{name}} is missing",
  'betrieb.startLocalVerboten':
    "AUTH_PROVIDER contains 'local' (dev login) — not allowed in production; set a production provider (e.g. AUTH_PROVIDER=konten, oidc or ldap)",
  'betrieb.startProviderLeer': 'AUTH_PROVIDER is empty — no auth provider is active',
  'betrieb.startProviderUnkonfiguriert':
    'No active auth provider is configured (checked: {{provider}} — check the providers’ env)',

  'betrieb.manifestErstellt': 'created:    {{wann}}',
  'betrieb.manifestQuelle':
    'source:     software scheduler (ADR 0046) — layout-compatible with scripts/backup.sh',
  'betrieb.manifestDb': 'db:         schemas app + core',
  'betrieb.manifestPgDump':
    'pg_dump:    custom format (-Fc), restore via pg_restore or scripts/restore.sh ({{bytes}} bytes)',
  'betrieb.manifestRessourcenKeine': 'resources:  none present — skipped',
  'betrieb.manifestRessourcen': 'resources:  apps_resources.tgz ({{bytes}} bytes)',
  'betrieb.manifestHinweis':
    'NOTE: env.backup is NOT included (the .env is not in the container).\nBack up the .env separately once — without it, encrypted secrets\ncannot be decrypted after a restore (docs/BACKUP-UPGRADE.md).',
  'betrieb.hostMeldungUnlesbar': 'Report unreadable: {{fehler}}',
  'betrieb.hostMeldungGescheitert': 'failed on {{am}}',
  'betrieb.hostMeldungZuAlt': 'last success report {{stunden}} h ago ({{am}})',
  'betrieb.mailKiVermerk': 'This message was written with the help of AI.',
};
