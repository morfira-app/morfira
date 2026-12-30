/**
 * Shared dependency and helper hub of the admin sub-routers (`routes/admin/*`). Bundles
 * the schemas/services formerly imported centrally in `routes/admin.ts` and the cross-domain
 * helpers in **one** place, so that every domain router imports only from `./shared.js`. Pure
 * re-exports + a few pure mappers — no change in behavior compared to the former monolith.
 */
import { AppError } from '../../middleware/error-handler.js';

// ── Re-Exports: Middleware / Infrastruktur ───────────────────────────────────
export { requireAuth, requireAdmin, buildContextTree } from '../../middleware/auth.js';
export { aiLimiter } from '../../middleware/rate-limit.js';
export { validateBody } from '../../middleware/validate.js';
export { AppError } from '../../middleware/error-handler.js';
export { pool, queryReadOnly } from '../../db/pool.js';
export { resolveTokens } from '@morfira/token-resolver';

// ── Re-Exports: Zod-Schemas ──────────────────────────────────────────────────
export {
  createApplicationSchema,
  updateApplicationSchema,
  renameApplicationSchema,
  checkActionSqlSchema,
  createActionSchema,
  updateActionSchema,
  createConnectorSchema,
  updateConnectorSchema,
  createHttpConnectorSchema,
  updateHttpConnectorSchema,
  scaffoldHttpConnectorSchema,
  createIntakeSchema,
  updateIntakeSchema,
  createWorkflowSchema,
  updateWorkflowSchema,
  createSubscriptionSchema,
  runWorkflowInputSchema,
  createReportSchema,
  updateReportSchema,
  normalizeActionConfig,
  normalizeWorkflowConfig,
  appBundleSchema,
  createAppVersionSchema,
  restoreAppVersionSchema,
  aiChatSchema,
  setAppVariablesSchema,
  createSecretSchema,
  resolveAccessRequestSchema,
  createTemplateSchema,
  createElementTypeSchema,
  updateElementTypeSchema,
  importRecordsSchema,
  previewImportSchema,
  collectionSchemaSchema,
  createActionStepTypeSchema,
  updateActionStepTypeSchema,
  installSkillSchema,
  updateSkillSchema,
  dbConsoleQuerySchema,
  helpDocUpdateSchema,
  HELP_CATEGORIES,
  createRetentionPolicySchema,
  updateRetentionPolicySchema,
  refineRetentionPolicy,
} from '@morfira/zod-schemas';
export type {
  CreateApplicationInput,
  UpdateApplicationInput,
  RenameApplicationInput,
  CheckActionSqlInput,
  CreateActionInput,
  UpdateActionInput,
  CreateConnectorInput,
  UpdateConnectorInput,
  CreateHttpConnectorInput,
  UpdateHttpConnectorInput,
  ScaffoldHttpConnectorInput,
  CreateIntakeInput,
  UpdateIntakeInput,
  CreateWorkflowInput,
  UpdateWorkflowInput,
  CreateSubscriptionInput,
  RunWorkflowInput,
  CreateReportInput,
  UpdateReportInput,
  CreateElementTypeInput,
  UpdateElementTypeInput,
  ImportRecordsInput,
  PreviewImportInput,
  CollectionSchemaInput,
  CreateActionStepTypeInput,
  UpdateActionStepTypeInput,
  InstallSkillInput,
  UpdateSkillInput,
  DbConsoleQueryInput,
  AppBundle,
  CreateAppVersionInput,
  RestoreAppVersionInput,
  AiChatInput,
  SetAppVariablesInput,
  CreateSecretInput,
  ResolveAccessRequestInput,
  CreateTemplateInput,
  HelpDocUpdateInput,
  HelpCategory,
  CreateRetentionPolicyInput,
  UpdateRetentionPolicyInput,
} from '@morfira/zod-schemas';

// ── Re-Exports: Services ─────────────────────────────────────────────────────
export {
  importRecordsFromFile,
  listFileFormats,
  previewFile,
  FileParseError,
  ImportKeyFieldRequiredError,
} from '../../services/file-parsers/index.js';
export type { ImportOutcome } from '../../services/records/record-store.js';
export { RecordRowError, RecordValidationError } from '../../services/records/record-schema.js';
export {
  listCollectionSchemas,
  listForeignCollectionSchemas,
  saveCollectionSchema,
} from '../../services/records/record-store.js';
export { clearMacroCache } from '../../services/actions/macro-steps.js';
export {
  listSkills,
  getSkill,
  installSkill,
  activateSkill,
  deactivateSkill,
  uninstallSkill,
  approveSkill,
  updateSkill,
  restoreSkillVersion,
  listSkillSeams,
  listCatalog,
  getCatalogEntry,
  verifySkillSignature,
  getTrustedKeys,
} from '../../services/skills/index.js';
export { sendToUser } from '../../services/sse-manager.js';
export {
  getMonitoringOverview,
  getRunDetail,
  parseRange,
} from '../../services/monitoring-service.js';
export {
  buendelFuerAussen,
  exportApp,
  importApp,
  loadGlobalSecretKeys,
} from '../../services/app-transfer.js';
export {
  buildTemplateShare,
  readTemplateFile,
  computeBundleChecksum,
} from '../../services/template-share.js';
export {
  createAppVersion,
  createAppVersionFromSnapshot,
  listAppVersions,
  restoreAppVersion,
} from '../../services/app-versioning.js';
export { runAgent } from '../../services/ai/agent.js';
export { agentBudget } from '../../services/ai/agent-limits.js';
export { diffAppBundles } from '../../services/ai/build-diff.js';
export {
  isAiConfigured,
  listAvailableModels,
  getDefaultModel,
  setDefaultModel,
  getFunctionDefaultModels,
  setFunctionDefaultModel,
  isAiFunctionKey,
  AI_FUNCTION_KEYS,
  AI_FUNCTION_INHERITS,
} from '../../services/ai/llm-client.js';
export type { AiModelOption } from '../../services/ai/llm-client.js';
export { testConnector } from '../../services/connectors/index.js';
export { testHttpConnector, descriptorFromOpenApi } from '../../services/http-connectors/index.js';
export { testIntake } from '../../services/intake/index.js';
export { introspectSchema } from '../../services/schema-introspect.js';
export { runDataSourceQuery } from '../../services/data-source.js';
export { buildSystemContextTree } from '../../services/context.js';
export { applyAppVariables } from '../../services/app-variables.js';
export { assertFeatureEnabled } from '../../services/feature-flags.js';
export { setSecret, listSecrets, deleteSecret } from '../../services/secrets/index.js';
export {
  isAllowedMime,
  resourceUrl,
  safeStoredName,
  resourceSha256,
  writeResource,
  deleteResource,
  deleteAppResources,
  MAX_RESOURCE_BYTES,
} from '../../services/resource-storage.js';
export { startWorkflow, resumeWorkflowRun } from '../../services/workflows/index.js';
export { audit } from '../../services/audit-service.js';
export {
  executePolicy,
  previewPolicy,
  getPolicyById,
  getSystemTarget,
  listRetentionActions,
  SYSTEM_RETENTION_TARGETS,
} from '../../services/retention/index.js';
export {
  getBackupStatus,
  listBackupRuns,
  isBackupConfigured,
  isBackupRunning,
  runBackup,
} from '../../services/backup/index.js';
export { getOpsStatus, readAlertThresholds, checkForUpdate } from '../../services/ops/index.js';
export {
  getInstanceSetting,
  setInstanceSetting,
  deleteInstanceSetting,
} from '../../services/instance-settings.js';
export {
  writeVersionSnapshot,
  listVersions,
  getVersion,
} from '../../services/config-versioning.js';
export type { VersionedObjectType } from '../../services/config-versioning.js';
export type { PageMeta, PageLayout, DataSource, ElementValue } from '@morfira/types';

// ── Cross-domain helpers ─────────────────────────────────────────────────────
export function parseId(param: string | string[] | undefined): number {
  const raw = Array.isArray(param) ? (param[0] ?? '') : (param ?? '');
  const id = parseInt(raw, 10);
  if (isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid ID');
  return id;
}

/**
 * The scope of a connection route: `/apps/:appId/…` yields the app ID, `/global/…` yields `null`
 * (“belongs to no app”, migration 107). Both paths share the same handler — the scope is a
 * parameter, not a second set of routes, so that the app and global levels never drift apart.
 */
export function parseScope(param: string | string[] | undefined): number | null {
  return param === undefined ? null : parseId(param);
}

/**
 * An emptied description is “no description”: empty text or text consisting only of whitespace
 * becomes `null` — on creating as on changing an action, report and workflow. The editors always send
 * the field along; until then they omitted an emptied one, the PUT skipped it as “not
 * named”, and the old text stayed despite “saved”.
 */
export function descriptionOrNull(text: string | undefined): string | null {
  return text === undefined || text.trim() === '' ? null : text;
}

export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

export function configSnapshot(row: Record<string, unknown>): Record<string, unknown> {
  return {
    name: row['name'],
    description: row['description'],
    config: row['config'],
    isActive: row['is_active'],
  };
}

export function workflowSnapshot(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...configSnapshot(row),
    triggerType: row['trigger_type'],
    triggerConfig: row['trigger_config'],
  };
}
