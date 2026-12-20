import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConfirm } from './ConfirmProvider.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

/** Records touched by the run (ADR 0252) — only then is there something to roll back. */
export interface DataChanges {
  datensaetze: number;
  tabellen: Array<{ collection: string; datensaetze: number }>;
}

/** One item of the rollback per run (ADR 0251), as the `data-rollback` routes report it. */
export interface RuecknahmePosten {
  collection: string;
  recordKey: string;
  ergebnis:
    | 'loeschen'
    | 'wiederherstellen'
    | 'konflikt'
    | 'bereits'
    | 'unbekannt'
    | 'schema-geaendert'
    | 'fehler';
  grund?: string;
}

/** What a rollback achieves (or would achieve) — counted by outcome. */
export function zaehleRuecknahme(posten: RuecknahmePosten[]) {
  const n = (e: RuecknahmePosten['ergebnis']) => posten.filter((p) => p.ergebnis === e).length;
  const offen = posten.filter(
    (p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis)
  );
  return { restore: n('wiederherstellen'), remove: n('loeschen'), offen };
}

/**
 * Roll back the data changes of an AI run (ADR 0251/0252/0253): first the preview, then the
 * follow-up question with the bill — what is restored, what is deleted, what stays —, then the
 * result as a sentence that stands in place of the button. Admin and user chat share the flow; only
 * the route (`url`) differs.
 */
export function useDataRollback(url: (runId: number) => string, onError: (m: string) => void) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  /** Rolled-back runs — the sentence that stands in place of the button. */
  const [rolledBack, setRolledBack] = useState<Map<number, string>>(new Map());
  const [rollingBack, setRollingBack] = useState<number | null>(null);

  const rollback = async (runId: number) => {
    onError('');
    setRollingBack(runId);
    try {
      const vorschau = zaehleRuecknahme(
        (await api.get<{ data: RuecknahmePosten[] }>(url(runId))).data
      );
      if (vorschau.restore + vorschau.remove === 0) {
        setRolledBack((m) => new Map(m).set(runId, t('ai.build.dataNothing')));
        return;
      }
      const ok = await confirm({
        text: t('ai.build.dataRollbackConfirm', {
          restore: vorschau.restore,
          remove: vorschau.remove,
          open: vorschau.offen.length,
        }),
        confirmLabel: t('ai.build.dataRollback'),
        tone: 'danger',
      });
      if (!ok) return;
      const ergebnis = zaehleRuecknahme(
        (await api.post<{ data: RuecknahmePosten[] }>(url(runId), {})).data
      );
      const offen = ergebnis.offen
        .slice(0, 3)
        .map((p) => `${p.collection}/${p.recordKey}${p.grund ? ` (${p.grund})` : ''}`)
        .join('; ');
      setRolledBack((m) =>
        new Map(m).set(
          runId,
          t('ai.build.dataRolledBack', { count: ergebnis.restore + ergebnis.remove }) +
            (offen ? ` — ${t('ai.build.dataRollbackOpen', { list: offen })}` : '')
        )
      );
      // The panel does not know which page shows which data — have everything reloaded.
      void qc.invalidateQueries();
    } catch (err) {
      onError(apiErrorLine(err, t));
    } finally {
      setRollingBack(null);
    }
  };

  /** On switching the thread: the sentences belong to the runs of the old one. */
  const reset = useCallback(() => setRolledBack(new Map()), []);

  return { rollback, rollingBack, rolledBack, reset };
}
