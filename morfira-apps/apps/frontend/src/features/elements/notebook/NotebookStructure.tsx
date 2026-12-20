import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { useDialogFokus } from '../../shared/use-dialog-fokus.js';
import {
  decideStructure,
  listStructure,
  proposeStructure,
  type NotebookRef,
  type StructureItem,
  type StructureProposal,
} from './notebook-api.js';

/**
 * Have a structure proposed (ADR 0507, Core ADR-081).
 *
 * For a section: if an open proposal already exists, it stands there; otherwise the notebook's
 * model works one out. Each item — move, tag, overview — is accepted or rejected
 * individually. A model changes nothing; acceptance goes through the normal routes.
 */
export default function NotebookStructure({
  nbRef,
  section,
  onChanged,
  onOpen,
  onClose,
}: {
  nbRef: NotebookRef;
  /** Section relative to the area; `null` = top level. */
  section: string | null;
  onChanged: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement | null>(null);
  useDialogFokus(dialog, onClose);
  const [vorschlag, setVorschlag] = useState<StructureProposal | null>(null);
  const [laedt, setLaedt] = useState(true);
  const [denkt, setDenkt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [postenFehler, setPostenFehler] = useState<Record<number, string>>({});

  useEffect(() => {
    let aktiv = true;
    listStructure(nbRef)
      .then((alle) => {
        if (!aktiv) return;
        setVorschlag(alle.find((p) => p.folder === section && p.status === 'open') ?? null);
      })
      .catch(() => undefined)
      .finally(() => aktiv && setLaedt(false));
    return () => {
      aktiv = false;
    };
  }, [nbRef, section]);

  const meldung = (err: unknown) =>
    err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.structureFailed');

  const vorschlagen = async () => {
    setFehler(null);
    setDenkt(true);
    try {
      setVorschlag(await proposeStructure(nbRef, section));
      setPostenFehler({});
    } catch (err) {
      setFehler(meldung(err));
    } finally {
      setDenkt(false);
    }
  };

  const entscheiden = async (item: StructureItem, accept: boolean) => {
    if (!vorschlag) return;
    try {
      setVorschlag(await decideStructure(nbRef, vorschlag.id, item.index, accept));
      setPostenFehler((f) => {
        const rest = { ...f };
        delete rest[item.index];
        return rest;
      });
      if (accept) onChanged();
    } catch (err) {
      setPostenFehler((f) => ({ ...f, [item.index]: meldung(err) }));
    }
  };

  const alleUebernehmen = async () => {
    for (const item of vorschlag?.items ?? []) {
      if (item.status === 'open') await entscheiden(item, true);
    }
  };

  const offen = (vorschlag?.items ?? []).filter((i) => i.status === 'open').length;
  const ort = section ?? t('notebook.topLevel');
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('notebook.structureTitle')}
      data-testid="notebook-structure"
    >
      <div
        ref={dialog}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-surface shadow-2xl"
      >
        <div className="border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-content">
            {t('notebook.structureTitle')} · {ort}
          </h3>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm text-content">
          {fehler && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {fehler}
            </p>
          )}
          {laedt && <p className="text-content-muted">…</p>}
          {!laedt && !vorschlag && !denkt && (
            <p className="text-content-muted">{t('notebook.structureIntro')}</p>
          )}
          {denkt && <p className="text-content-muted">{t('notebook.structureThinking')}</p>}
          {vorschlag && (
            <>
              {vorschlag.dropped.length > 0 && (
                <p className="text-xs text-content-muted">
                  {t('notebook.structureDropped', { count: vorschlag.dropped.length })}
                </p>
              )}
              <ul className="space-y-2" data-testid="notebook-structure-items">
                {vorschlag.items.map((item) => (
                  <Posten
                    key={item.index}
                    item={item}
                    fehler={postenFehler[item.index]}
                    onAccept={() => void entscheiden(item, true)}
                    onReject={() => void entscheiden(item, false)}
                    onOpen={onOpen}
                  />
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-edge px-4 py-3">
          {!laedt && (!vorschlag || offen === 0) && (
            <button
              type="button"
              className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
              disabled={denkt}
              onClick={() => void vorschlagen()}
              data-testid="notebook-structure-propose"
            >
              {vorschlag ? t('notebook.structureAgain') : t('notebook.structurePropose')}
            </button>
          )}
          {offen > 1 && (
            <button
              type="button"
              className="rounded border border-edge px-3 py-1.5 text-sm"
              onClick={() => void alleUebernehmen()}
            >
              {t('notebook.structureAcceptAll', { count: offen })}
            </button>
          )}
          <button
            type="button"
            className="rounded border border-edge px-3 py-1.5 text-sm"
            onClick={onClose}
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Posten({
  item,
  fehler,
  onAccept,
  onReject,
  onOpen,
}: {
  item: StructureItem;
  fehler: string | undefined;
  onAccept: () => void;
  onReject: () => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const titel =
    item.kind === 'move'
      ? t('notebook.structureMove', { folder: item.folder ?? t('notebook.topLevel') })
      : item.kind === 'tag'
        ? t('notebook.structureTag', { tag: item.tag ?? '' })
        : t('notebook.structureOverview', { title: item.title ?? '' });
  const gescheitert = item.result?.failed?.length ?? 0;
  return (
    <li
      className="rounded border border-edge px-3 py-2"
      data-testid={`structure-item-${item.index}`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{titel}</p>
          {item.reason && <p className="text-xs text-content-muted">{item.reason}</p>}
          {item.kind === 'overview' && item.intro && (
            <p className="mt-1 text-xs italic text-content-muted">{item.intro}</p>
          )}
          <p className="mt-1 text-xs text-content-muted">
            {item.notes.map((n) => n.title).join(' · ')}
            {item.hidden > 0 && ` · ${t('notebook.structureHidden', { count: item.hidden })}`}
          </p>
          {fehler && (
            <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
              {fehler}
            </p>
          )}
          {gescheitert > 0 && (
            <p className="mt-1 text-xs text-content-muted">
              {t('notebook.structurePartly', { count: gescheitert })}
            </p>
          )}
        </div>
        {item.status === 'open' ? (
          <div className="flex shrink-0 gap-1">
            <button
              type="button"
              className="rounded px-2 py-0.5 text-xs text-accent hover:bg-surface-muted"
              onClick={onAccept}
            >
              {t('notebook.structureAccept')}
            </button>
            <button
              type="button"
              className="rounded px-2 py-0.5 text-xs text-content-muted hover:bg-surface-muted"
              onClick={onReject}
            >
              {t('notebook.structureReject')}
            </button>
          </div>
        ) : (
          <span className="shrink-0 text-xs text-content-muted">
            {t(`notebook.structureStatus_${item.status}`)}
            {item.result?.noteId && (
              <>
                {' · '}
                <button
                  type="button"
                  className="text-accent"
                  onClick={() => onOpen(item.result!.noteId!)}
                >
                  {t('notebook.structureOpenOverview')}
                </button>
              </>
            )}
          </span>
        )}
      </div>
    </li>
  );
}
