export { registerIntakeProvider, getIntakeProvider } from './registry.js';
export { initIntake, stopIntake } from './poller.js';
export { pollIntake, testIntake } from './service.js';
export type { IntakeRow, PollResult, IntakeTestResult } from './service.js';
export { intakeToResources } from './mapping.js';
export type {
  IntakeMapping,
  IntakeResource,
  IntakeToResourcesOptions,
  SkippedAttachment,
} from './mapping.js';
export type {
  IntakeProvider,
  IntakeMessage,
  IntakeAttachment,
  IntakeSyncState,
  IntakeFetchInput,
  IntakeFetchResult,
} from './types.js';
