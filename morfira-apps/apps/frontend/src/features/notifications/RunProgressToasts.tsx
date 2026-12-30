import { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { Loader2, CheckCircle2, XCircle, AlertTriangle, Info } from 'lucide-react';
import { useAuthStore } from '../../stores/auth-store.js';
import { useNotificationsStore } from './notifications-store.js';
import { stehtFest, toastTon } from './toast-ton.js';
import { schrittFehlerSatz } from '../shared/schritt-fehler-satz.js';

const TOAST_CLS =
  'flex max-w-sm items-start gap-2 rounded-lg border border-gray-100 bg-white px-4 py-2.5 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-800';

/**
 * Live action-run feedback driven by SSE `action:progress`/`action:completed`/`action:failed`.
 * Running toasts persist; finished ones auto-dismiss shortly after.
 *
 * **A failure says what went wrong and where to read about it** (B8, ADR 0140). Before: four
 * seconds of "Aktion fehlgeschlagen" (action failed), without text, without run number, without a
 * way on. The run itself knows everything — step, output, error —, but from here one could not
 * get there. That is why a failed toast **stays** until it is clicked away: an error that
 * disappears by itself is an error that nobody read.
 *
 * The same place shows what failed **without** a run (ADR 0641): a request the server refused, or one
 * without an answer. There is no run to look at — only the reason.
 */
export function RunProgressToasts({
  onBelegt,
}: {
  /**
   * How tall the **standing** messages at the bottom right are (px, including spacing; 0 = none).
   * The shell keeps that much room free below the page: on the page "Bücher" (books) the red
   * message "Buch nicht gefunden" (book not found) lay across the "Buch speichern" (save book)
   * button in full width and swallowed the click.
   */
  onBelegt?: (px: number) => void;
} = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const runs = useNotificationsStore((s) => s.runs);
  const dismissRun = useNotificationsStore((s) => s.dismissRun);
  const failures = useNotificationsStore((s) => s.failures);
  const dismissFailure = useNotificationsStore((s) => s.dismissFailure);
  // The run is in the instance's monitoring — for admins only (`/api/admin/*`). A non-admin
  // landed via the button in an endless "Laden…" (loading) with a 403 in the background; there is
  // no way to the run that he may see. The message itself (what went wrong) he still gets.
  const darfLaufSehen = useAuthStore((s) => s.user?.isAdmin ?? false);

  useEffect(() => {
    const timers = Object.values(runs)
      .filter((r) => r.status === 'success' && !toastTon(r).bleibt)
      .map((r) => setTimeout(() => dismissRun(r.runId), 4000));
    return () => timers.forEach(clearTimeout);
  }, [runs, dismissRun]);

  const entries = Object.values(runs);
  const stapel = useRef<HTMLDivElement>(null);
  const stehend = entries.some(stehtFest) || failures.length > 0;
  // Measure after drawing: the height depends on the text of the message.
  useLayoutEffect(() => {
    const hoehe = stehend && stapel.current ? stapel.current.getBoundingClientRect().height : 0;
    onBelegt?.(hoehe > 0 ? Math.ceil(hoehe) + 16 : 0);
  }, [runs, failures, stehend, onBelegt]);
  useEffect(() => () => onBelegt?.(0), [onBelegt]);

  if (entries.length === 0 && failures.length === 0) return null;

  // The monitoring lives outside any app (ADR 0434) — the button now leads there also outside an
  // app; before, it silently did nothing there.
  const openRun = (runId: number) => {
    void navigate({
      to: '/admin-global/operations',
      search: { tab: 'monitoring', run: `action:${runId}` },
    });
  };

  return (
    <div
      ref={stapel}
      data-testid="lauf-meldungen"
      className="fixed bottom-4 right-4 z-50 space-y-2"
    >
      {entries.map((r) => {
        const { ton, bleibt } = toastTon(r);
        return (
          <div key={r.runId} className={TOAST_CLS}>
            {ton === 'laeuft' && (
              <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-blue-500" />
            )}
            {ton === 'ok' && <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-500" />}
            {ton === 'info' && <Info size={16} className="mt-0.5 shrink-0 text-blue-500" />}
            {ton === 'warnung' && (
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" />
            )}
            {ton === 'fehler' && (
              <XCircle size={16} className="mt-0.5 shrink-0 text-red-500 dark:text-red-400" />
            )}
            <div className="min-w-0 text-gray-700 dark:text-gray-200">
              <span>
                {r.status === 'running' && t('notifications.runRunning', { step: r.stepIndex + 1 })}
                {r.status === 'success' && (r.notice?.title ?? t('notifications.runSuccess'))}
                {r.status === 'error' && t('notifications.runFailed')}
                {r.status === 'rejected' && (r.error ?? t('notifications.runRejected'))}
              </span>
              {r.status === 'success' && r.notice?.body && (
                <span className="mt-0.5 block break-words text-xs text-gray-500 dark:text-gray-400">
                  {r.notice.body}
                </span>
              )}
              {r.status === 'error' && r.error && (
                <span className="mt-0.5 block break-words text-xs text-red-600 dark:text-red-400">
                  {schrittFehlerSatz(r.error, r.errorInfo, t)}
                </span>
              )}
              {r.status !== 'running' && bleibt && (
                <span className="mt-1 flex items-center gap-2 text-xs">
                  {darfLaufSehen && (
                    <button
                      type="button"
                      onClick={() => openRun(r.runId)}
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {t('notifications.runOpen', { runId: r.runId })}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissRun(r.runId)}
                    className="text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
                  >
                    {t('common.close')}
                  </button>
                </span>
              )}
            </div>
          </div>
        );
      })}
      {failures.map((f) => (
        <div key={`${f.title}\u0000${f.detail ?? ''}`} role="alert" className={TOAST_CLS}>
          <XCircle size={16} className="mt-0.5 shrink-0 text-red-500 dark:text-red-400" />
          <div className="min-w-0 text-gray-700 dark:text-gray-200">
            <span>{f.title}</span>
            {f.detail && (
              <span className="mt-0.5 block break-words text-xs text-red-600 dark:text-red-400">
                {f.detail}
              </span>
            )}
            <button
              type="button"
              onClick={() => dismissFailure(f)}
              className="mt-1 block text-xs text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
