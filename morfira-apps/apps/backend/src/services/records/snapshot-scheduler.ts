import { createDailyScheduler } from '../scheduling/daily-scheduler.js';
import { purgeExpiredSnapshots } from './snapshots.js';

/**
 * Clears expired table snapshots once a day (ADR 0232) — at the hour of
 * retention (`retention.runHour`), but **independent** of its switch: a snapshot is
 * not a retention rule that you switch off, but a safety net with an expiry date. Started
 * only from `index.ts` (tests stay timer-free); listing also cleans up along the way.
 */
const scheduler = createDailyScheduler({
  hourSettingKey: 'retention.runHour',
  defaultHour: 3,
  isEnabled: async () => true,
  run: async () => {
    await purgeExpiredSnapshots();
  },
  label: 'Snapshots',
  job: 'snapshot',
});

export function initSnapshotScheduler(): void {
  scheduler.init();
}
