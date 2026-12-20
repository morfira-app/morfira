import { isFeatureEnabled } from '../feature-flags.js';
import { createDailyScheduler } from '../scheduling/daily-scheduler.js';
import { isBackupConfigured, isBackupRunning, runBackup } from './service.js';

/**
 * Daily backup run (ADR 0046): `instance_setting` `backup.runHour`, default 2 a.m. —
 * deliberately BEFORE retention (3 a.m.): first back up, then delete. Without a configured
 * `BACKUP_DIR` the scheduler stays silent (no nightly failing run in dev).
 * Ticker mechanics in the shared `scheduling/daily-scheduler.ts`; started only from `index.ts`.
 */
export const DEFAULT_BACKUP_HOUR = 2;

const scheduler = createDailyScheduler({
  hourSettingKey: 'backup.runHour',
  defaultHour: DEFAULT_BACKUP_HOUR,
  isEnabled: async () =>
    isBackupConfigured() && !isBackupRunning() && (await isFeatureEnabled('backups')),
  run: async () => {
    await runBackup('system:backup');
  },
  label: 'Backup',
  job: 'backup',
});

export function initBackupScheduler(): void {
  scheduler.init();
}

export function stopBackupScheduler(): void {
  scheduler.stop();
}
