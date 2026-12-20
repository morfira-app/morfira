import { config } from './config.js';
import { createApp } from './app.js';
import { activeAuthProviderTypes, getAuthProvider } from './services/auth/index.js';
import './services/auth/providers/local.js';
import './services/auth/providers/oidc.js';
import './services/auth/providers/ldap.js';
import { loadRevokedTokens, startRevocationCleanup } from './services/auth/revoked-tokens.js';
import { startBetreuungPush } from './services/betreuung/push.js';
import { aktiviereBestandteilSchutz } from './services/bestandteile.js';
import {
  schreibeBestandteilGeheimnisseVorStart,
  starteWerkAbgleich,
} from './services/werk-abgleich.js';
import { loadBuildTimePlugins, parsePluginSpecifiers } from './services/plugins/index.js';
import {
  collectKeyWarnings,
  collectStartupIssues,
  collectStartupWarnings,
} from './services/startup-checks.js';
import { merkeStartWarnungen } from './services/betriebs-check/start-warnungen.js';
import { initWorkflowTriggers } from './services/workflows/index.js';
import { initEventLog } from './services/events/event-log.js';
import { initIntake } from './services/intake/index.js';
import { initRetentionScheduler } from './services/retention/index.js';
import { initSnapshotScheduler } from './services/records/snapshot-scheduler.js';
import { initPapierkorbScheduler } from './services/records/papierkorb-scheduler.js';
import { applyInstallBudget } from './services/ai/install-budget.js';
import { initBackupScheduler } from './services/backup/index.js';
import { initHeuteZustellung } from './services/heute/zustellung.js';
import { unterbrocheneAlsUngewiss } from './services/vorlagen.js';
import { starteWerkzeugAbgleich } from './services/assistent.js';
import { initSolverReaper } from './services/solver/reaper.js';
import { initFristenWaechter } from './services/workflows/fristen.js';
import { initOpsAlerts } from './services/ops/index.js';
import { initCoreKostenAbholung } from './services/ai/core-kosten.js';
import { initCoreEreignisAbholung } from './services/ops/core-ereignisse.js';
import { ensureAllAppSchemas, pruefeDdlRolle } from './services/app-schema.js';
import { ensureAllCollectionTables } from './services/records/ddl.js';
import { logger } from './logger.js';
import { setzeNetzVorgaben } from './services/netz-vorgaben.js';
import { initBauSitzungsWaechter } from './services/mcp-bau.js';

// Before the first call: IPv4 first — otherwise peers with an IPv6 address occasionally fail (ADR 0373).
setzeNetzVorgaben();

const PORT = config.port;

// Startup guard (G3/G8): in production the server starts only with complete
// mandatory configuration (secrets, CORS_ORIGIN, production auth provider) —
// all defects are reported together (configuration matrix: DEPLOYMENT.md).
const startupIssues = collectStartupIssues({
  env: process.env,
  authProviders: activeAuthProviderTypes().map((type) => ({
    type,
    configured: getAuthProvider(type)?.isConfigured() ?? false,
  })),
});
// Visible in every environment: insecure defaults (S-13). An instance that is accidentally not
// recognized as production says so loudly at startup instead of silently working with dev secrets.
for (const warning of collectStartupWarnings(process.env)) {
  console.warn(`⚠  Unsichere Konfiguration: ${warning}`);
}
// The same defects in the UI too (operations check, ADR 0376) — nobody reads a log.
merkeStartWarnungen(collectKeyWarnings(process.env));

if (startupIssues.length > 0) {
  console.error('Refusing to start — production configuration incomplete:');
  for (const issue of startupIssues) console.error(`  - ${issue}`);
  console.error('See DEPLOYMENT.md for the full configuration matrix.');
  process.exit(1);
}

// Build-time plugins (AL7, optional): hook the in-process plugins configured by the operator into
// the existing registries **before** the server serves requests. Fail-fast — a
// faulty plugin is a deployment error and stops startup (like the startup guard).
try {
  const loaded = await loadBuildTimePlugins(parsePluginSpecifiers(config.backendPlugins));
  if (loaded.length > 0) {
    console.warn(`Build-time plugins loaded: ${loaded.map((p) => p.key).join(', ')}`);
  }
} catch (err) {
  console.error('Refusing to start — build-time plugin failed to load:');
  console.error(`  - ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const app = createApp();

// Workflow event-subscriptions + cron scheduler — only in the live server, never in tests.
initWorkflowTriggers();

// Persist every emitted server event to the durable event log (P3.8r) — live server only.
initEventLog();

// Document intake (ADR 0038 + ADR 0040): polls active channels (email/directory/WebDAV), stores
// body+attachments as resources and emits resource:uploaded/<targetEvent> — live server only.
initIntake();

// Deletion concept (ADR 0045): runs active retention rules once a day at the configured
// hour (delete/archive/anonymize, in batches) — live server only.
initRetentionScheduler();
// Safety net (ADR 0232): clear out expired table snapshots daily — live only.
initSnapshotScheduler();
// Recycle bin (ADR 0612): remove the content of deletes older than 30 days daily — live only.
initPapierkorbScheduler();
// AI quota (ADR 0613): apply the daily limit stated at installation to the instance rule — only
// while no person has edited that rule. Best effort: an error goes in the log and does not stop startup.
void applyInstallBudget().catch((err: unknown) =>
  logger.error({ err }, 'Daily limit of the installation could not be applied')
);

// Backup scheduler (ADR 0046): backs up DB + resources once a day to BACKUP_DIR
// (2 a.m., before retention: back up first, then delete) — live server only, silent without BACKUP_DIR.
initBackupScheduler();
// Ripcord against the solver service that never answers (ADR 0151).
initSolverReaper();
// Deadlines at wait points (ADR 0417): escalation via `overdue` or a reminder.
initFristenWaechter();
// Today (ADR 0549): daily summary and urgent items for everyone who has it switched on.
initHeuteZustellung();
// Proposals whose execution the previous process did not finish are uncertain (ADR 0564, E20).
void unterbrocheneAlsUngewiss().then((n) => {
  if (n > 0) logger.warn({ anzahl: n }, 'Vorlagen mit unterbrochener Ausführung: Ausgang ungewiss');
});
// Assistant on behalf (ADR 0562): re-read the new version's tools from Core — without a
// new token, with few attempts, because Core often comes up later after an update.
starteWerkzeugAbgleich();

// Proactive operations alerts (ADR 0047): checks disk/backup age/intake every 15 minutes and reports
// states by email (recipient list ops.alertEmails, ADR 0465) + ops:alert event — the software speaks up before something
// breaks — live server only.
initOpsAlerts();
// AI costs without double counting (ADR 0463): fetch Core's own runs into `ai_usage` every five
// minutes — without Core or with Core unreachable nothing happens. Live server only.
initCoreKostenAbholung();
// Notifications from one hand (ADR 0465): fetch Core's events every minute and deliver them
// (operations alert, message to the instance admins or log only) — without Core nothing happens.
initCoreEreignisAbholung();

// First: is structure created as `app_owner`? Otherwise startup warns (ADR 0497, finding N2).
// Schemas per app (ADR 0210): catch up on missing ones — the row in `application` is the truth.
// Best effort: an error goes in the log and does not stop startup.
// Then the collections' tables (ADR 0211/0212): the schema row is the truth.
// Then the reconciliation of the built-in parts with this version's bundles (ADR 0451): create what is missing,
// upgrade what differs — in the background, only with `BESTANDTEILE_ABGLEICH`, and it never throws.
void pruefeDdlRolle().catch((err: unknown) =>
  logger.error({ err }, 'DDL role could not be checked')
);
void ensureAllAppSchemas()
  .then(() => ensureAllCollectionTables())
  .catch((err: unknown) => logger.error({ err }, 'App schemas could not be ensured at startup'))
  .then(() => starteWerkAbgleich());

// Built-in parts of Morfira (ADR 0450): switch the protection on — it loads the marker `system_key`; until that
// succeeds, every protected request waits or fails (503) instead of passing through unchecked.
aktiviereBestandteilSchutz();
// Restore the JWT-revocation denylist from the DB (best-effort; never blocks startup).
void loadRevokedTokens().catch((err) => console.error('Failed to load revoked tokens:', err));
// … and afterwards tidy up regularly what can no longer match anything (ADR 0171).
startRevocationCleanup();
// Push to caretakers (ADR 0516): the status report every 15 minutes, operations alerts immediately.
startBetreuungPush();
// Close build sessions from outside that are idle or whose approval ended (ADR 0427, E32).
initBauSitzungsWaechter();

// The built-in parts' Core keys are in their apps BEFORE `listen` (ADR 0451): `upgrade.sh`
// revokes old keys after the health gate. Bounded; an error does not stop startup.
await schreibeBestandteilGeheimnisseVorStart();

app.listen(PORT, () => {
  console.warn(`Backend running on http://localhost:${PORT}`);
});
