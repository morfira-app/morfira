import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { useDialogFokus } from '../../shared/use-dialog-fokus.js';
import {
  extractSection,
  mergeNotes,
  type ExtractResult,
  type MergeResult,
  type NotebookRef,
} from './notebook-api.js';
import { headingsOf } from './notebook-restructure-model.js';

/**
 * Restructuring a page (ADR 0505, Core ADR-079):
 * merge another page into this one or split a section out as a page of its own.
 *
 * The dialog says beforehand what will happen, and afterwards what did not come along (attachments of the same
 * name, differing properties). Before the rebuild the open page is saved (`beforeRun`), so that
 * Core rebuilds the state the human sees.
 */
export default function NotebookRestructure({
  mode,
  nbRef,
  note,
  pages,
  beforeRun,
  onChanged,
  onOpen,
  onClose,
}: {
  mode: 'merge' | 'extract';
  nbRef: NotebookRef;
  note: { id: string; title: string; bodyMd: string };
  /** The other pages of the notebook — candidates for merging. */
  pages: readonly { id: string; title: string }[];
  beforeRun: () => Promise<void>;
  onChanged: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement | null>(null);
  useDialogFokus(dialog, onClose);
  const headings = useMemo(() => headingsOf(note.bodyMd), [note.bodyMd]);
  const kandidaten = useMemo(() => pages.filter((p) => p.id !== note.id), [pages, note.id]);
  const [quelle, setQuelle] = useState('');
  const [abschnitt, setAbschnitt] = useState(0);
  const [titel, setTitel] = useState(headings[0]?.text ?? '');
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [zusammen, setZusammen] = useState<MergeResult | null>(null);
  const [ausgelagert, setAusgelagert] = useState<ExtractResult | null>(null);

  const quellTitel = kandidaten.find((k) => k.id === quelle)?.title ?? '';
  const fertig = zusammen !== null || ausgelagert !== null;

  const ausfuehren = async () => {
    setFehler(null);
    setLaeuft(true);
    try {
      await beforeRun();
      if (mode === 'merge') {
        setZusammen(await mergeNotes(nbRef, note.id, quelle));
      } else {
        const h = headings[abschnitt]!;
        setAusgelagert(
          await extractSection(nbRef, note.id, {
            heading: h.text,
            occurrence: h.occurrence,
            ...(titel.trim() && titel.trim() !== h.text ? { title: titel.trim() } : {}),
          })
        );
      }
      onChanged();
    } catch (err) {
      setFehler(
        err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.restructureFailed')
      );
    } finally {
      setLaeuft(false);
    }
  };

  const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
  const titelText = mode === 'merge' ? t('notebook.mergeTitle') : t('notebook.extractTitle');
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={titelText}
      data-testid={`notebook-${mode}`}
    >
      <div ref={dialog} className="w-full max-w-lg rounded-xl bg-surface shadow-2xl">
        <div className="border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-content">{titelText}</h3>
        </div>
        <div className="space-y-3 px-4 py-3 text-sm text-content">
          {fehler && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {fehler}
            </p>
          )}

          {mode === 'merge' && !zusammen && (
            <>
              <label className="block">
                <span className="mb-1 block font-medium">
                  {t('notebook.mergeSource', { title: note.title })}
                </span>
                <select
                  autoFocus
                  className={feld}
                  value={quelle}
                  onChange={(e) => setQuelle(e.target.value)}
                >
                  <option value="">{t('notebook.mergeChoose')}</option>
                  {kandidaten.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.title}
                    </option>
                  ))}
                </select>
              </label>
              {quelle && (
                <p className="text-content-muted">
                  {t('notebook.mergeExplain', { source: quellTitel, target: note.title })}
                </p>
              )}
            </>
          )}
          {zusammen && (
            <div className="space-y-1" data-testid="notebook-merge-result">
              <p>{t('notebook.mergeDone', { trash: zusammen.sourceInTrash })}</p>
              {zusammen.keptAttachments.length > 0 && (
                <p className="text-content-muted">
                  {t('notebook.mergeKept', { files: zusammen.keptAttachments.join(', ') })}
                </p>
              )}
              {zusammen.droppedProperties.length > 0 && (
                <p className="text-content-muted">
                  {t('notebook.mergeDropped', { keys: zusammen.droppedProperties.join(', ') })}
                </p>
              )}
            </div>
          )}

          {mode === 'extract' && !ausgelagert && (
            <>
              {headings.length === 0 ? (
                <p className="text-content-muted">{t('notebook.extractNoHeadings')}</p>
              ) : (
                <>
                  <label className="block">
                    <span className="mb-1 block font-medium">{t('notebook.extractHeading')}</span>
                    <select
                      autoFocus
                      className={feld}
                      value={abschnitt}
                      onChange={(e) => {
                        const i = Number(e.target.value);
                        setAbschnitt(i);
                        setTitel(headings[i]?.text ?? '');
                      }}
                    >
                      {headings.map((h, i) => (
                        <option key={`${h.text}-${h.occurrence}`} value={i}>
                          {'  '.repeat(Math.max(0, h.level - 1))}
                          {h.text}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium">{t('notebook.extractNewTitle')}</span>
                    <input
                      className={feld}
                      value={titel}
                      onChange={(e) => setTitel(e.target.value)}
                    />
                  </label>
                  <p className="text-content-muted">{t('notebook.extractExplain')}</p>
                </>
              )}
            </>
          )}
          {ausgelagert && (
            <p data-testid="notebook-extract-result">
              {t('notebook.extractDone', { title: ausgelagert.title })}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-edge px-4 py-3">
          {ausgelagert && (
            <button
              type="button"
              className="rounded border border-edge px-3 py-1.5 text-sm"
              onClick={() => {
                onOpen(ausgelagert.noteId);
                onClose();
              }}
            >
              {t('notebook.extractOpen')}
            </button>
          )}
          {!fertig && (
            <button
              type="button"
              className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
              disabled={
                laeuft || (mode === 'merge' ? !quelle : headings.length === 0 || !titel.trim())
              }
              onClick={() => void ausfuehren()}
              data-testid="notebook-restructure-run"
            >
              {mode === 'merge' ? t('notebook.merge') : t('notebook.extract')}
            </button>
          )}
          <button
            type="button"
            className="rounded border border-edge px-3 py-1.5 text-sm"
            onClick={onClose}
          >
            {fertig ? t('common.close') : t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
