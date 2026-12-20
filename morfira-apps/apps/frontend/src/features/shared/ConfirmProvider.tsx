import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog, { type ConfirmTone } from './ConfirmDialog.js';

export interface ConfirmOptions {
  /** Without it, the general follow-up question `common.confirmTitle`. */
  title?: string;
  text: string;
  confirmLabel?: string;
  tone?: ConfirmTone;
  /** See `ConfirmDialog.fokus` — `lesen` (read) for follow-up questions whose content must be read. */
  fokus?: 'bestaetigen' | 'lesen';
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/**
 * Provides the platform's one safety prompt (rule 19d) — mounted once at the root, reachable from
 * anywhere via `useConfirm()`.
 *
 * The prompt is a Promise because `window.confirm` was synchronous: `if (confirm(…))` becomes
 * `if (await confirm({…}))` and the caller keeps its flow.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolveRef = useRef<((answer: boolean) => void) | null>(null);

  const settle = useCallback((answer: boolean) => {
    resolveRef.current?.(answer);
    resolveRef.current = null;
    setRequest(null);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    // A second prompt while the first is still open: the waiting caller gets `false`. A promise that
    // is never fulfilled would otherwise hold it forever — along with everything behind the `await`.
    resolveRef.current?.(false);
    setRequest(options);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <ConfirmDialog
          title={request.title ?? t('common.confirmTitle')}
          text={request.text}
          confirmLabel={request.confirmLabel ?? t('common.confirm')}
          tone={request.tone ?? 'danger'}
          fokus={request.fokus ?? 'bestaetigen'}
          onConfirm={() => settle(true)}
          onCancel={() => settle(false)}
        />
      )}
    </ConfirmContext.Provider>
  );
}

/**
 * Request the safety prompt. Throws without an enclosing `ConfirmProvider` — a silent fallback to
 * “confirmed” would skip exactly the follow-up question that matters here.
 */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm braucht einen <ConfirmProvider> (siehe main.tsx)');
  return confirm;
}

/**
 * Like `useConfirm`, but returns `null` instead of an error without a provider — for dialogs that
 * are also rendered on their own (tests of the connector forms). Whoever asks with it treats `null`
 * as “not confirmed”: a changed form then stays open on Escape (ADR 0449, M1). In the app the
 * provider is always there (`main.tsx`).
 */
export function useConfirmOptional(): ConfirmFn | null {
  return useContext(ConfirmContext);
}
