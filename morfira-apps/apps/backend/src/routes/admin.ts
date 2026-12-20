import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { adminAuditTrail } from '../middleware/admin-audit.js';
import { bestandteilSchutz } from '../middleware/bestandteil-schutz.js';
import { appsRouter } from './admin/apps.js';
import { pagesRouter } from './admin/pages.js';
import { actionsRouter } from './admin/actions.js';
import { reportsRouter } from './admin/reports.js';
import { connectorsRouter } from './admin/connectors.js';
import { connectorVorlagenRouter } from './admin/connector-vorlagen.js';
import { connectorOAuthRouter } from './admin/connector-oauth.js';
import { intakeRouter } from './admin/intake.js';
import { dataRouter } from './admin/data.js';
import { workflowsRouter } from './admin/workflows.js';
import { versionsRouter } from './admin/versions.js';
import { buildingBlocksRouter } from './admin/building-blocks.js';
import { jsFunctionsRouter } from './admin/js-functions.js';
import { solverModelsRouter } from './admin/solver-models.js';
import { accessRouter } from './admin/access.js';
import { kontenRouter } from './admin/konten.js';
import { assistantRouter } from './admin/assistant.js';
import { opsRouter } from './admin/ops.js';
import { dbConsoleRouter } from './admin/db-console.js';
import { dbExportRouter } from './admin/db-export.js';
import { dbDdlRouter } from './admin/db-ddl.js';
import { dbWriteRouter } from './admin/db-write.js';
import { dbHealthRouter } from './admin/db-health.js';
import { dbBackupRestoreRouter } from './admin/db-backup-restore.js';
import { dbTransferRouter } from './admin/db-transfer.js';
import { helpAdminRouter } from './admin/help.js';
import { retentionRouter } from './admin/retention.js';
import { backupsRouter } from './admin/backups.js';
import { operationsRouter } from './admin/operations.js';
import { navStatusRouter } from './admin/nav-status.js';
import { stylesheetsRouter } from './admin/stylesheets.js';
import { mcpClientsRouter } from './admin/mcp-clients.js';
import { betreuungAdminRouter } from './admin/betreuung.js';
import { leitstandAdminRouter } from './admin/leitstand.js';
import { schemaGrantsRouter } from './admin/schema-grants.js';
import { connectorGrantsRouter } from './admin/connector-grants.js';
import { llmGrantsRouter } from './admin/llm-grants.js';
import { appKiStandardsRouter } from './admin/app-ki-standards.js';
import { llmRouter } from './admin/llm.js';
import { diagnosticsRouter } from './admin/diagnostics.js';
import { pruefstandRouter } from './admin/pruefstand.js';

/**
 * Editor/admin API, mounted under `/api/admin` (see `app.ts`). Formerly a 2806-line monolith;
 * now a **composition** of domain-specific sub-routers (`routes/admin/*`) — a pure split,
 * no change in behavior. All sub-routers share the same path space (`/api/admin`) and their
 * shared dependencies/helpers via `routes/admin/shared.ts`. The paths are disjoint, so the
 * mount order carries no meaning; it follows the historical order.
 */
export const adminRouter = Router();

// All admin routes require authentication + admin role.
adminRouter.use(requireAuth, requireAdmin);
// Every mutating admin request leaves an audit entry, unless the route writes one itself
// (ADR 0174). In front of all sub-routers — a router in front of it would bypass the trail
// (guard: admin-audit-trail.test.ts).
adminRouter.use(adminAuditTrail);
// Built-in parts of Morfira (ADR 0450): what a writing route does to an app is stated in ONE
// place (`BESTANDTEIL_ROUTEN`); in front of all sub-routers, otherwise one would bypass the lock
// (guard: bestandteil-schutz.test.ts).
adminRouter.use(bestandteilSchutz);

adminRouter.use(mcpClientsRouter);
adminRouter.use(betreuungAdminRouter); // Caretakers of the instance (ADR 0514)
adminRouter.use(leitstandAdminRouter); // Leitstand of the cared-for instances (ADR 0517)
adminRouter.use(appsRouter);
adminRouter.use(schemaGrantsRouter);
adminRouter.use(connectorGrantsRouter);
adminRouter.use(llmGrantsRouter);
adminRouter.use(appKiStandardsRouter);
adminRouter.use(pagesRouter);
adminRouter.use(actionsRouter);
adminRouter.use(reportsRouter);
adminRouter.use(connectorsRouter);
adminRouter.use(connectorVorlagenRouter);
adminRouter.use(connectorOAuthRouter);
adminRouter.use(llmRouter);
adminRouter.use(intakeRouter);
adminRouter.use(dataRouter);
adminRouter.use(workflowsRouter);
adminRouter.use(versionsRouter);
adminRouter.use(buildingBlocksRouter);
adminRouter.use(jsFunctionsRouter);
adminRouter.use(solverModelsRouter);
adminRouter.use(accessRouter);
adminRouter.use(kontenRouter);
adminRouter.use(assistantRouter);
adminRouter.use(opsRouter);
adminRouter.use(dbConsoleRouter);
adminRouter.use(dbExportRouter);
adminRouter.use(dbDdlRouter);
adminRouter.use(dbWriteRouter);
adminRouter.use(dbHealthRouter);
adminRouter.use(dbBackupRestoreRouter);
adminRouter.use(dbTransferRouter);
adminRouter.use(helpAdminRouter);
adminRouter.use(retentionRouter);
adminRouter.use(backupsRouter);
adminRouter.use(operationsRouter);
adminRouter.use(navStatusRouter);
adminRouter.use(diagnosticsRouter);
// Image verdicts of the test bench (ADR 0481) — writes nothing except the usage row.
adminRouter.use(pruefstandRouter);
// The pro door lies under a path of its own **and** behind a barrier of its own (ADR 0095).
adminRouter.use('/stylesheets', stylesheetsRouter);
