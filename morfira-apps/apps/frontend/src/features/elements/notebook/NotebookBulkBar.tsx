import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { bulkNotes, type BulkAction, type NotebookRef, type TidyFailure } from './notebook-api.js';
import { bulkInChunks } from './notebook-tidy-model.js';

type Aktion = Exclude<BulkAction, 'delete'>;

/**
 * Bar for several selected pages (ADR 0504): move,
 * set or remove a tag, responsibility, trash. The server checks each page individually;
 * what did not work stands below the bar afterwards.
 */
export default function NotebookBulkBar({
  nbRef,
  selected,
  total,
  sections,
  onSelectAll,
  onClear,
  onDone,
}: {
  nbRef: NotebookRef;
  selected: string[];
  total: number;
  /** Targets for moving, relative to the area; `''` = top level. */
  sections: string[];
  onSelectAll: () => void;
  onClear: () => void;
  onDone: (done: string[]) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [aktion, setAktion] = useState<Aktion | null>(null);
  const [wert, setWert] = useState('');
  const [laeuft, setLaeuft] = useState<{ done: number; total: number } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [nichtGegangen, setNichtGegangen] = useState<TidyFailure[]>([]);

  const ausfuehren = async (action: BulkAction, extra: Record<string, string>) => {
    setFehler(null);
    setNichtGegangen([]);
    setLaeuft({ done: 0, total: selected.length });
    try {
      const r = await bulkInChunks(
        selected,
        (ids) => bulkNotes(nbRef, { ids, action, ...extra }),
        (done, all) => setLaeuft({ done, total: all })
      );
      setNichtGegangen(r.failed);
      setAktion(null);
      setWert('');
      onDone(r.done);
    } catch (err) {
      setFehler(err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.bulkFailed'));
    } finally {
      setLaeuft(null);
    }
  };

  const bestaetigen = () => {
    if (aktion === 'move') return void ausfuehren('move', { folder: wert });
    if (aktion === 'steward') return void ausfuehren('steward', { stewardUser: wert.trim() });
    if (aktion && wert.trim()) void ausfuehren(aktion, { tag: wert.trim().replace(/^#/, '') });
  };

  const loeschen = async () => {
    const ok = await confirm({
      title: t('notebook.bulkDeleteTitle', { count: selected.length }),
      text: t('notebook.bulkDeleteText'),
      confirmLabel: t('notebook.bulkDelete'),
    });
    if (ok) await ausfuehren('delete', {});
  };

  const knopf = 'rounded px-2 py-0.5 text-xs hover:bg-surface-muted';
  const leer = selected.length === 0;
  return (
    <div
      className="space-y-1 border-b border-edge bg-surface-muted/40 p-2 text-sm"
      data-testid="notebook-bulk-bar"
    >
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 font-medium">
          {t('notebook.bulkSelected', { count: selected.length })}
        </span>
        <button
          type="button"
          className={knopf}
          onClick={selected.length < total ? onSelectAll : onClear}
        >
          {selected.length < total ? t('notebook.bulkAll') : t('notebook.bulkNone')}
        </button>
      </div>
      {laeuft ? (
        <p className="text-xs text-content-muted">
          {t('notebook.bulkRunning', { done: laeuft.done, total: laeuft.total })}
        </p>
      ) : aktion === null ? (
        <div className="flex flex-wrap gap-1">
          <button type="button" className={knopf} disabled={leer} onClick={() => setAktion('move')}>
            {t('notebook.bulkMove')}
          </button>
          <button
            type="button"
            className={knopf}
            disabled={leer}
            onClick={() => setAktion('tag_add')}
          >
            {t('notebook.bulkTagAdd')}
          </button>
          <button
            type="button"
            className={knopf}
            disabled={leer}
            onClick={() => setAktion('tag_remove')}
          >
            {t('notebook.bulkTagRemove')}
          </button>
          <button
            type="button"
            className={knopf}
            disabled={leer}
            onClick={() => setAktion('steward')}
          >
            {t('notebook.bulkSteward')}
          </button>
          <button
            type="button"
            className={`${knopf} text-red-700 dark:text-red-300`}
            disabled={leer}
            onClick={() => void loeschen()}
            data-testid="notebook-bulk-delete"
          >
            {t('notebook.bulkDelete')}
          </button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            bestaetigen();
          }}
        >
          {aktion === 'move' ? (
            <select
              autoFocus
              value={wert}
              aria-label={t('notebook.bulkMoveTarget')}
              onChange={(e) => setWert(e.target.value)}
              className="min-w-0 flex-1 rounded border border-edge bg-surface px-1 py-0.5 text-xs"
            >
              <option value="">{t('notebook.topLevel')}</option>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          ) : (
            <input
              autoFocus
              value={wert}
              aria-label={t(aktion === 'steward' ? 'notebook.bulkStewardUser' : 'notebook.bulkTag')}
              placeholder={t(
                aktion === 'steward' ? 'notebook.bulkStewardUser' : 'notebook.bulkTag'
              )}
              onChange={(e) => setWert(e.target.value)}
              className="min-w-0 flex-1 rounded border border-edge bg-surface px-1 py-0.5 text-xs"
            />
          )}
          <button type="submit" className={`${knopf} text-accent`}>
            {t('notebook.bulkApply')}
          </button>
          <button
            type="button"
            className={knopf}
            onClick={() => {
              setAktion(null);
              setWert('');
            }}
          >
            {t('common.cancel')}
          </button>
        </form>
      )}
      {fehler && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {fehler}
        </p>
      )}
      {nichtGegangen.length > 0 && (
        <details className="text-xs">
          <summary>{t('notebook.bulkNotDone', { count: nichtGegangen.length })}</summary>
          <ul className="mt-1 list-disc pl-4">
            {nichtGegangen.map((f) => (
              <li key={f.id}>
                {f.title ?? f.id}: {f.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
