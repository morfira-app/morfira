import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiClientError } from '../../../lib/api-client.js';
import { useDialogFokus } from '../../shared/use-dialog-fokus.js';
import { fileMail, type FiledMail, type NotebookRef } from './notebook-api.js';
import type { Sichtbarkeit } from './notebook-model.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

type Ergebnis = { datei: string } & ({ ok: FiledMail } | { fehler: string });

/**
 * Filing mails as notes (ADR 0525): dragged, chosen or dragged into the
 * text. Before filing comes the choice of who sees the note — **“nur für mich” (only for me) is the
 * default**, because a mail carries third-party data. Afterwards the dialog says per mail what
 * became of it: new note, already filed, which attachments did not come along.
 */
export default function NotebookMailDialog({
  nbRef,
  files,
  folder,
  sections,
  fixedVisibility,
  onFiled,
  onOpen,
  onClose,
}: {
  nbRef: NotebookRef;
  files: readonly File[];
  /** The section the mail is filed into — prefilled, changeable. */
  folder: string | null;
  sections: readonly string[];
  /** Visibility fixed on the element — then no choice. */
  fixedVisibility?: Sichtbarkeit;
  /** After filing: the titles of the notes (new and already filed), in order. */
  onFiled: (titles: string[]) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement | null>(null);
  useDialogFokus(dialog, onClose);
  const [sicht, setSicht] = useState<Sichtbarkeit>(fixedVisibility ?? 'private');
  const [ziel, setZiel] = useState<string>(folder ?? '');
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnisse, setErgebnisse] = useState<Ergebnis[] | null>(null);

  const ablegen = async () => {
    setLaeuft(true);
    const out: Ergebnis[] = [];
    // One after another: the second copy of the same mail should already see the first (duplicate).
    for (const datei of files) {
      try {
        out.push({
          datei: datei.name,
          ok: await fileMail(nbRef, datei, { folder: ziel || null, visibility: sicht }),
        });
      } catch (err) {
        out.push({
          datei: datei.name,
          fehler: err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.mailFailed'),
        });
      }
      setErgebnisse([...out]);
    }
    setLaeuft(false);
    onFiled(out.flatMap((e) => ('ok' in e ? [e.ok.note.title] : [])));
  };

  const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm';
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nb-mail-titel"
      data-testid="notebook-mail-dialog"
    >
      <div ref={dialog} className="w-full max-w-lg rounded-xl bg-surface shadow-2xl">
        <div className="border-b border-edge px-4 py-3">
          <h3 id="nb-mail-titel" className="text-sm font-semibold text-content">
            {t('notebook.mailTitle', { count: files.length })}
          </h3>
        </div>
        <div className="space-y-3 px-4 py-3 text-sm text-content">
          <ul className="space-y-1 text-content-muted">
            {files.map((f, i) => {
              const e = ergebnisse?.[i];
              return (
                <li key={`${f.name}-${i}`} data-testid="notebook-mail-row">
                  <span className="font-medium text-content">✉ {f.name}</span>
                  {e && 'ok' in e && (
                    <div className="ml-5">
                      {e.ok.duplicate
                        ? t('notebook.mailDuplicate', { title: e.ok.note.title })
                        : t('notebook.mailDone', {
                            title: e.ok.note.title,
                            count: e.ok.attachments.length,
                          })}{' '}
                      <button
                        type="button"
                        className="text-accent underline"
                        onClick={() => onOpen(e.ok.note.id)}
                      >
                        {t('notebook.mailOpen')}
                      </button>
                      {e.ok.skipped.length > 0 && (
                        <div data-testid="notebook-mail-skipped">
                          {t('notebook.mailSkipped', {
                            names: e.ok.skipped
                              .map((s) => `${s.name} (${t(`notebook.mailReason.${s.reason}`)})`)
                              .join(', '),
                          })}
                        </div>
                      )}
                    </div>
                  )}
                  {e && 'fehler' in e && (
                    <div className="ml-5 text-red-700 dark:text-red-300" role="alert">
                      {e.fehler}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {!ergebnisse && (
            <>
              <label className="block">
                <span className="mb-1 block font-medium">{t('notebook.mailTarget')}</span>
                <select
                  className={feld}
                  value={ziel}
                  onChange={(e) => setZiel(e.target.value)}
                  data-testid="notebook-mail-target"
                >
                  <option value="">{t('notebook.topLevel')}</option>
                  {sections.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              {!fixedVisibility && (
                <fieldset>
                  <legend className="mb-1 font-medium">{t('notebook.mailVisibility')}</legend>
                  <label className="mr-4 inline-flex items-center gap-1">
                    <input
                      type="radio"
                      name="nb-mail-sicht"
                      checked={sicht === 'private'}
                      onChange={() => setSicht('private')}
                    />
                    {t('notebook.filterPrivate')}
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      name="nb-mail-sicht"
                      checked={sicht === 'shared'}
                      onChange={() => setSicht('shared')}
                      data-testid="notebook-mail-shared"
                    />
                    {t('notebook.filterShared')}
                  </label>
                  <p className="mt-1 text-xs text-content-muted">{t('notebook.mailPrivacyHint')}</p>
                </fieldset>
              )}
            </>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-edge px-4 py-3">
          {!ergebnisse && (
            <button
              type="button"
              className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
              disabled={laeuft}
              onClick={() => void ablegen()}
              data-testid="notebook-mail-run"
            >
              {t('notebook.mailRun')}
            </button>
          )}
          <button
            type="button"
            className="rounded border border-edge px-3 py-1.5 text-sm"
            disabled={laeuft}
            onClick={onClose}
          >
            {ergebnisse && !laeuft ? t('common.close') : t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
