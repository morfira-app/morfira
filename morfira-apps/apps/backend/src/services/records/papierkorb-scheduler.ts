import { createDailyScheduler } from '../scheduling/daily-scheduler.js';
import { papierkorbLeeren } from './papierkorb.js';

/**
 * Empties the recycle bin of deletes older than the period once a day (ADR 0612) — at the hour of
 * retention (`retention.runHour`), but **independent** of its switch: deleted personal data must
 * not outlive the period because retention is switched off. Started only from `index.ts` (tests
 * stay timer-free).
 */
const scheduler = createDailyScheduler({
  hourSettingKey: 'retention.runHour',
  defaultHour: 3,
  isEnabled: async () => true,
  run: async () => {
    await papierkorbLeeren();
  },
  label: 'Papierkorb',
  job: 'papierkorb',
});

export function initPapierkorbScheduler(): void {
  scheduler.init();
}

export function stopPapierkorbScheduler(): void {
  scheduler.stop();
}
