import { getInstanceSetting } from '../instance-settings.js';
import { alsBetrieb } from '../betrieb-nachweis.js';

/**
 * Shared daily scheduler of the housekeeping services (retention ADR 0045, backup ADR 0046):
 * a minute ticker fires `run()` once a day at the configured hour (instance_setting,
 * changeable at runtime without a restart). Started exclusively by the live server entry (`index.ts`),
 * never from `createApp()` — tests stay timer-free. A failed run does not fire
 * again every minute (the day is marked as done before the run).
 */
export interface DailySchedulerSpec {
  /** instance_setting key of the hour (e.g. `backup.runHour`). */
  hourSettingKey: string;
  /** Hour 0–23 if the setting is missing/invalid. */
  defaultHour: number;
  /** Precondition per run (feature flag, configuration) — `false` silently skips the day. */
  isEnabled: () => Promise<boolean>;
  /** The daily run; errors are logged, never thrown. */
  run: () => Promise<void>;
  /** Name for error logs. */
  label: string;
  /** Under this name the job runs in the proof and as cost bearer: `system:<job>` (ADR 0420). */
  job: string;
}

export interface DailyScheduler {
  init: () => void;
  stop: () => void;
}

/** Parse the hour setting robustly — outside 0–23 (or non-numeric) the default applies. */
export function parseRunHour(raw: string | null, defaultHour: number): number {
  const parsed = raw === null ? NaN : parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 23 ? parsed : defaultHour;
}

export function createDailyScheduler(spec: DailySchedulerSpec): DailyScheduler {
  let ticker: ReturnType<typeof setInterval> | null = null;
  let lastRunDay = '';

  async function tick(now = new Date()): Promise<void> {
    try {
      const day = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
      if (day === lastRunDay) return; // already ran today
      const runHour = parseRunHour(await getInstanceSetting(spec.hourSettingKey), spec.defaultHour);
      if (now.getHours() !== runHour) return;
      // Mark before the run — a failing run should not fire again every minute.
      lastRunDay = day;
      if (!(await spec.isEnabled())) return;
      // In the name of operations (ADR 0420): the operator of the instance vouches for the run.
      await alsBetrieb(spec.job, spec.run);
    } catch (err) {
      console.error(`${spec.label} tick failed:`, err);
    }
  }

  return {
    init(): void {
      if (ticker) return;
      ticker = setInterval(() => void tick(), 60_000);
      ticker.unref?.();
    },
    stop(): void {
      if (ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      lastRunDay = '';
    },
  };
}
