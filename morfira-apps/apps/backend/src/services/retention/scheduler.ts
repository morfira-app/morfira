import { isFeatureEnabled } from '../feature-flags.js';
import { createDailyScheduler } from '../scheduling/daily-scheduler.js';
import { runActivePolicies } from './runner.js';

/**
 * Housekeeping scheduler of the deletion concept (ADR 0045): runs the active policies once a day
 * at the configured hour (`instance_setting` `retention.runHour`, default 3 a.m. — after the
 * backup at 2 a.m.: back up first, then delete). Ticker mechanics in the shared
 * `scheduling/daily-scheduler.ts`; started only from `index.ts` (tests stay timer-free).
 */
export const DEFAULT_RUN_HOUR = 3;

const scheduler = createDailyScheduler({
  hourSettingKey: 'retention.runHour',
  defaultHour: DEFAULT_RUN_HOUR,
  isEnabled: () => isFeatureEnabled('retention'),
  run: () => runActivePolicies(),
  label: 'Retention',
  job: 'retention',
});

export function initRetentionScheduler(): void {
  scheduler.init();
}

export function stopRetentionScheduler(): void {
  scheduler.stop();
}
