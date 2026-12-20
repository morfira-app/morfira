import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { useDialogFokus } from '../../shared/use-dialog-fokus.js';
import { moveToCollection, type MoveReport, type NotebookRef } from './notebook-api.js';

/**
 * Move a page into another area (ADR 0506).
 *
 * First the preview: which links point into nothing afterwards — those of the page that do not exist
 * in the target area, and those of other pages to it. Then move. Afterwards the page has disappeared
 * from this notebook (`onMoved`).
 */
export default function NotebookMoveCollection({
  nbRef,
  note,
  targets,
  beforeRun,
  onMoved,
  onClose,
}: {
  nbRef: NotebookRef;
  note: { id: string; title: string };
  targets: readonly string[];
  beforeRun: () => Promise<void>;
  onMoved: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement | null>(null);
  useDialogFokus(dialog, onClose);
  const [ziel, setZiel] = useState(targets[0] ?? '');
  const [ordner, setOrdner] = useState('');
  const [vorschau, setVorschau] = useState<MoveReport | null>(null);
  const [fertig, setFertig] = useState<MoveReport | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const eingabe = () => ({
    collection: ziel,
    ...(ordner.trim() ? { folder: ordner.trim() } : {}),
  });

  // The preview follows the choice — whoever changes the target sees immediately what it costs.
  useEffect(() => {
    if (!ziel) return;
    let aktiv = true;
    setVorschau(null);
    setFehler(null);
    moveToCollection(nbRef, note.id, { ...eingabe(), preview: true })
      .then((r) => aktiv && setVorschau(r))
      .catch(
        (err: unknown) =>
          aktiv &&
          setFehler(
            err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.moveAreaFailed')
          )
      );
    return () => {
      aktiv = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `eingabe` follows from ziel/ordner
  }, [nbRef, note.id, ziel, ordner]);

  const verschieben = async () => {
    setFehler(null);
    setLaeuft(true);
    try {
      await beforeRun();
      setFertig(await moveToCollection(nbRef, note.id, eingabe()));
      onMoved();
    } catch (err) {
      setFehler(
        err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.moveAreaFailed')
      );
    } finally {
      setLaeuft(false);
    }
  };

  const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
  const bericht = fertig ?? vorschau;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('notebook.moveAreaTitle')}
      data-testid="notebook-move-collection"
    >
      <div ref={dialog} className="w-full max-w-lg rounded-xl bg-surface shadow-2xl">
        <div className="border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-content">{t('notebook.moveAreaTitle')}</h3>
        </div>
        <div className="space-y-3 px-4 py-3 text-sm text-content">
          {fehler && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {fehler}
            </p>
          )}
          {fertig ? (
            <p data-testid="notebook-move-done">
              {t('notebook.moveAreaDone', { title: note.title, to: fertig.to })}
            </p>
          ) : (
            <>
              <label className="block">
                <span className="mb-1 block font-medium">{t('notebook.moveAreaTarget')}</span>
                <select
                  autoFocus
                  className={feld}
                  value={ziel}
                  onChange={(e) => setZiel(e.target.value)}
                >
                  {targets.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-medium">{t('notebook.moveAreaFolder')}</span>
                <input
                  className={feld}
                  value={ordner}
                  placeholder={t('notebook.moveAreaFolderSame')}
                  onChange={(e) => setOrdner(e.target.value)}
                />
              </label>
            </>
          )}
          {bericht && (
            <div className="space-y-1 text-content-muted" data-testid="notebook-move-report">
              {bericht.outgoingUnresolved.length > 0 && (
                <p>
                  {t('notebook.moveAreaOutgoing', {
                    count: bericht.outgoingUnresolved.length,
                    titles: bericht.outgoingUnresolved.join(', '),
                  })}
                </p>
              )}
              {bericht.incomingLeft.length > 0 && (
                <p>
                  {t('notebook.moveAreaIncoming', {
                    count: bericht.incomingLeft.length,
                    titles: bericht.incomingLeft.map((n) => n.title).join(', '),
                  })}
                </p>
              )}
              {bericht.incomingElsewhere > 0 && (
                <p>{t('notebook.moveAreaElsewhere', { count: bericht.incomingElsewhere })}</p>
              )}
              {!fertig &&
                bericht.outgoingUnresolved.length === 0 &&
                bericht.incomingLeft.length === 0 &&
                bericht.incomingElsewhere === 0 && <p>{t('notebook.moveAreaClean')}</p>}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-edge px-4 py-3">
          {!fertig && (
            <button
              type="button"
              className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
              disabled={laeuft || !vorschau}
              onClick={() => void verschieben()}
              data-testid="notebook-move-run"
            >
              {t('notebook.moveAreaRun')}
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
