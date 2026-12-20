import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { ApiClientError } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { useDialogFokus } from '../../shared/use-dialog-fokus.js';
import {
  createImport,
  listImports,
  readImport,
  stepImport,
  uploadImportPart,
  type ImportProfile,
  type NotebookImport as Run,
  type NotebookRef,
} from './notebook-api.js';
import {
  canUndo,
  defaultImportFolder,
  isActive,
  percent,
  uploadInParts,
  vaultName,
} from './notebook-import-model.js';
import type { Sichtbarkeit } from './notebook-model.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

/**
 * Import a vault (ADR 0503, Core ADR-077).
 *
 * One dialog, four steps: choose file → upload (in chunks) → check preview → import in the
 * background with progress. Afterwards the report stands there, and “Import rückgängig” (undo import) puts exactly the
 * notes of this run into the trash. Earlier runs stand in the list below — with the same
 * undo, even days later.
 */
export default function NotebookImport({
  nbRef,
  fixedVisibility,
  onClose,
  onImported,
  onSuggestStructure,
}: {
  nbRef: NotebookRef;
  /** Visibility fixed on the element; `undefined` = choice in the dialog. */
  fixedVisibility?: Sichtbarkeit;
  onClose: () => void;
  /** After a run (finished, canceled, undone): reload the list, show the folder. */
  onImported: (folder: string | null) => void;
  /** After the import, have the AI organize (ADR 0507) — only if the notebook has AI help. */
  onSuggestStructure?: (folder: string | null) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const dialog = useRef<HTMLDivElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [visibility, setVisibility] = useState<Sichtbarkeit>(fixedVisibility ?? 'shared');
  const [profile, setProfile] = useState<ImportProfile>('auto');
  const [runId, setRunId] = useState<string | null>(null);
  const [sent, setSent] = useState<{ sent: number; total: number } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const abbruch = useRef(false);

  const hochladenLaeuft = sent !== null && sent.sent < sent.total;
  /** Closing during the upload asks first — and then stops the upload. */
  const darfSchliessen = async () => {
    if (!hochladenLaeuft) return true;
    const ok = await confirm({ text: t('notebook.importLeaveUpload') });
    if (ok) abbruch.current = true;
    return ok;
  };
  const schliessen = () =>
    void darfSchliessen().then((ok) => {
      if (ok) onClose();
    });
  useDialogFokus(dialog, onClose, { vorDemSchliessen: darfSchliessen });

  const runQuery = useQuery({
    queryKey: ['notebook-import', nbRef.appId, nbRef.elementId, runId],
    queryFn: () => readImport(nbRef, runId!),
    enabled: runId !== null && !hochladenLaeuft,
    refetchInterval: (query) =>
      query.state.data && isActive(query.state.data.status) ? 1500 : false,
  });
  const run = runQuery.data ?? null;

  const verlauf = useQuery({
    queryKey: ['notebook-imports', nbRef.appId, nbRef.elementId],
    queryFn: () => listImports(nbRef),
    enabled: runId === null,
  });

  // A run that ends makes the list of pages reload — once per end.
  const gemeldet = useRef<string | null>(null);
  useEffect(() => {
    if (!run || isActive(run.status) || run.status === 'ready' || run.status === 'uploading')
      return;
    const schluessel = `${run.id}:${run.status}`;
    if (gemeldet.current === schluessel) return;
    gemeldet.current = schluessel;
    onImported(run.status === 'undone' ? null : run.folder);
  }, [run, onImported]);

  const versuche = async (f: () => Promise<void>) => {
    setFehler(null);
    try {
      await f();
    } catch (err) {
      setFehler(err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.importFailed'));
    }
  };

  const waehle = (f: File | null) => {
    setFile(f);
    if (f) {
      const n = vaultName(f.name);
      setName(n);
      setFolder(defaultImportFolder(n));
    }
  };

  const hochladen = () =>
    versuche(async () => {
      if (!file) return;
      abbruch.current = false;
      const neu = await createImport(nbRef, { name, folder, visibility, profile });
      if (neu.maxBytes > 0 && file.size > neu.maxBytes) {
        await stepImport(nbRef, neu.id, 'cancel');
        throw new ApiClientError(
          {
            code: 'TOO_LARGE',
            message: t('notebook.importTooLarge', { mb: Math.floor(neu.maxBytes / 1048576) }),
          },
          413
        );
      }
      setRunId(neu.id);
      setSent({ sent: 0, total: file.size });
      let ende: 'done' | 'aborted';
      try {
        ende = await uploadInParts(file, neu.partMaxBytes, {
          send: (index, part) => uploadImportPart(nbRef, neu.id, index, part),
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          onProgress: (s, total) => setSent({ sent: s, total }),
          aborted: () => abbruch.current,
        });
      } catch (err) {
        setSent(null); // the run stays “hochladen” (uploading) — the state shows that and offers discarding
        throw err;
      }
      if (ende === 'aborted') {
        await stepImport(nbRef, neu.id, 'cancel');
        setRunId(null);
        setSent(null);
        return;
      }
      setSent(null);
      qc.setQueryData(
        ['notebook-import', nbRef.appId, nbRef.elementId, neu.id],
        await stepImport(nbRef, neu.id, 'prepare')
      );
    });

  const schritt = (step: 'start' | 'cancel' | 'undo') =>
    versuche(async () => {
      if (!run) return;
      if (step === 'undo') {
        const ok = await confirm({
          title: t('notebook.importUndoTitle'),
          text: t('notebook.importUndoText', { name: run.name }),
          confirmLabel: t('notebook.importUndo'),
          fokus: 'lesen',
        });
        if (!ok) return;
      }
      const neu = await stepImport(nbRef, run.id, step);
      qc.setQueryData(['notebook-import', nbRef.appId, nbRef.elementId, run.id], neu);
      if (step === 'cancel' && neu.status === 'discarded') setRunId(null);
    });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('notebook.importTitle')}
      data-testid="notebook-import"
    >
      <div
        ref={dialog}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-surface shadow-2xl"
      >
        <div className="flex items-center border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-content">{t('notebook.importTitle')}</h3>
          <button
            type="button"
            className="ml-auto text-sm text-content-muted hover:text-content"
            onClick={schliessen}
            aria-label={t('common.close')}
          >
            ✕
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm text-content">
          {fehler && (
            <p
              role="alert"
              className="rounded bg-red-50 px-3 py-2 text-red-700 dark:bg-red-950 dark:text-red-300"
            >
              {fehler}
            </p>
          )}

          {runId === null && (
            <Auswahl
              file={file}
              name={name}
              folder={folder}
              visibility={visibility}
              profile={profile}
              onProfile={setProfile}
              visibilityFixed={fixedVisibility !== undefined}
              onFile={waehle}
              onName={setName}
              onFolder={setFolder}
              onVisibility={setVisibility}
            />
          )}

          {sent !== null && (
            <Balken
              label={t('notebook.importUploading')}
              value={percent(sent.sent, sent.total)}
              detail={`${(sent.sent / 1048576).toFixed(1)} / ${(sent.total / 1048576).toFixed(1)} MB`}
            />
          )}

          {sent === null && run && <Stand run={run} />}

          {runId === null && (verlauf.data?.length ?? 0) > 0 && (
            <Verlauf runs={verlauf.data ?? []} onOpen={(id) => setRunId(id)} />
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-edge px-4 py-3">
          {runId === null && (
            <button
              type="button"
              className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
              disabled={!file || !name.trim()}
              onClick={() => void hochladen()}
              data-testid="notebook-import-upload"
            >
              {t('notebook.importUploadAndCheck')}
            </button>
          )}
          {hochladenLaeuft && (
            <button
              type="button"
              className="rounded border border-edge px-3 py-1.5 text-sm"
              onClick={() => {
                abbruch.current = true;
              }}
            >
              {t('notebook.importStop')}
            </button>
          )}
          {sent === null && run?.status === 'uploading' && (
            <button
              type="button"
              className="rounded border border-edge px-3 py-1.5 text-sm"
              onClick={() => void schritt('cancel')}
            >
              {t('notebook.importDiscard')}
            </button>
          )}
          {sent === null && run?.status === 'ready' && (
            <>
              <button
                type="button"
                className="rounded border border-edge px-3 py-1.5 text-sm"
                onClick={() => void schritt('cancel')}
              >
                {t('notebook.importDiscard')}
              </button>
              <button
                type="button"
                className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
                disabled={(run.preview?.notes ?? 0) === 0}
                onClick={() => void schritt('start')}
                data-testid="notebook-import-start"
              >
                {t('notebook.importStart', { count: run.preview?.notes ?? 0 })}
              </button>
            </>
          )}
          {sent === null && run?.status === 'running' && (
            <button
              type="button"
              className="rounded border border-edge px-3 py-1.5 text-sm"
              onClick={() => void schritt('cancel')}
            >
              {t('notebook.importStop')}
            </button>
          )}
          {sent === null && run?.status === 'done' && onSuggestStructure && (
            <button
              type="button"
              className="rounded border border-edge px-3 py-1.5 text-sm"
              onClick={() => onSuggestStructure(run.folder)}
              data-testid="notebook-import-structure"
            >
              ✨ {t('notebook.structureAfterImport')}
            </button>
          )}
          {sent === null && run && canUndo(run) && (
            <button
              type="button"
              className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
              onClick={() => void schritt('undo')}
              data-testid="notebook-import-undo"
            >
              {t('notebook.importUndo')}
            </button>
          )}
          <button
            type="button"
            className="rounded border border-edge px-3 py-1.5 text-sm"
            onClick={schliessen}
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Auswahl(p: {
  file: File | null;
  name: string;
  folder: string;
  visibility: Sichtbarkeit;
  profile: ImportProfile;
  onProfile: (v: ImportProfile) => void;
  visibilityFixed: boolean;
  onFile: (f: File | null) => void;
  onName: (v: string) => void;
  onFolder: (v: string) => void;
  onVisibility: (v: Sichtbarkeit) => void;
}) {
  const { t } = useTranslation();
  const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
  return (
    <div className="space-y-3">
      <p className="text-content-muted">{t('notebook.importIntro')}</p>
      <label className="block">
        <span className="mb-1 block font-medium">{t('notebook.importFile')}</span>
        <input
          type="file"
          accept=".zip,.jex,.enex,application/zip"
          autoFocus
          data-testid="notebook-import-file"
          onChange={(e) => p.onFile(e.target.files?.[0] ?? null)}
          className="text-sm"
        />
      </label>
      {p.file && (
        <>
          <label className="block">
            <span className="mb-1 block font-medium">{t('notebook.importName')}</span>
            <input className={feld} value={p.name} onChange={(e) => p.onName(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium">{t('notebook.importFolder')}</span>
            <input className={feld} value={p.folder} onChange={(e) => p.onFolder(e.target.value)} />
            <span className="mt-1 block text-xs text-content-muted">
              {t('notebook.importFolderHint')}
            </span>
          </label>
          <label className="block">
            <span className="mb-1 block font-medium">{t('notebook.importProfile')}</span>
            <select
              className={feld}
              value={p.profile}
              data-testid="notebook-import-profile"
              onChange={(e) => p.onProfile(e.target.value as ImportProfile)}
            >
              {(['auto', 'obsidian', 'notion', 'logseq', 'joplin', 'evernote'] as const).map(
                (v) => (
                  <option key={v} value={v}>
                    {t(`notebook.importProfile_${v}`)}
                  </option>
                )
              )}
            </select>
          </label>
          {!p.visibilityFixed && (
            <label className="block">
              <span className="mb-1 block font-medium">{t('notebook.importVisibility')}</span>
              <select
                className={feld}
                value={p.visibility}
                onChange={(e) => p.onVisibility(e.target.value as Sichtbarkeit)}
              >
                <option value="shared">{t('notebook.filterShared')}</option>
                <option value="private">{t('notebook.filterPrivate')}</option>
              </select>
            </label>
          )}
        </>
      )}
    </div>
  );
}

function Balken({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return (
    <div>
      <div className="mb-1 flex text-xs text-content-muted">
        <span>{label}</span>
        <span className="ml-auto">{detail ?? `${value} %`}</span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded bg-edge"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full bg-accent transition-all" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function Liste({
  titel,
  eintraege,
  anzahl,
}: {
  titel: string;
  eintraege: string[];
  anzahl: number;
}) {
  const { t } = useTranslation();
  if (anzahl === 0) return null;
  return (
    <details className="rounded border border-edge px-3 py-2">
      <summary className="cursor-pointer">
        {titel} ({anzahl})
      </summary>
      <ul className="mt-2 max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-content-muted">
        {eintraege.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
      {anzahl > eintraege.length && (
        <p className="mt-1 text-xs text-content-muted">
          {t('notebook.importMore', { count: anzahl - eintraege.length })}
        </p>
      )}
    </details>
  );
}

function Stand({ run }: { run: Run }) {
  const { t } = useTranslation();
  const ziel = run.folder ?? t('notebook.topLevel');
  if (run.status === 'uploading') {
    return <p className="text-content-muted">{t('notebook.importUploadIncomplete')}</p>;
  }
  if (run.status === 'preparing') {
    return <p className="text-content-muted">{t('notebook.importPreparing')}</p>;
  }
  if (run.status === 'ready' && run.preview) {
    const p = run.preview;
    return (
      <div className="space-y-2" data-testid="notebook-import-preview">
        <p>
          {t('notebook.importPreviewSummary', {
            count: p.notes,
            attachments: p.attachments,
            folder: ziel,
          })}
        </p>
        <p className="text-xs text-content-muted">
          {t('notebook.importDetected', { profile: t(`notebook.importProfile_${p.profile}`) })}
        </p>
        <p className="text-xs text-content-muted">{t('notebook.importNeverOverwrites')}</p>
        <Liste
          titel={t('notebook.importProfileNotices')}
          eintraege={p.profileNotices}
          anzahl={p.profileNotices.length}
        />
        <Liste
          titel={t('notebook.importRenamed')}
          eintraege={p.renamed}
          anzahl={p.counts.renamed}
        />
        <Liste
          titel={t('notebook.importRetitled')}
          eintraege={p.retitled}
          anzahl={p.counts.retitled}
        />
        <Liste
          titel={t('notebook.importSkipped')}
          eintraege={p.skipped}
          anzahl={p.counts.skipped}
        />
        <Liste
          titel={t('notebook.importNotImported')}
          eintraege={p.notImported}
          anzahl={p.counts.notImported}
        />
        <Liste
          titel={t('notebook.importNotices')}
          eintraege={p.notices}
          anzahl={p.counts.notices}
        />
      </div>
    );
  }
  if (run.status === 'running') {
    return (
      <Balken
        label={t('notebook.importRunning', { folder: ziel })}
        value={percent(run.done, run.total)}
        detail={`${run.done} / ${run.total}`}
      />
    );
  }
  const r = run.report;
  return (
    <div className="space-y-2" data-testid="notebook-import-report">
      <p className="font-medium">{t(`notebook.importStatus_${run.status}`)}</p>
      {run.error && <p className="text-red-700 dark:text-red-300">{run.error}</p>}
      {r && (
        <p>
          {t('notebook.importReportSummary', {
            count: r.imported,
            attachments: r.attachments,
            folder: ziel,
          })}
        </p>
      )}
      {r?.undo && (
        <p>
          {t('notebook.importUndone', { count: r.undo.trashed })}
          {r.undo.kept.length > 0 &&
            ` ${t('notebook.importUndoKept', { titles: r.undo.kept.join(', ') })}`}
        </p>
      )}
      {r && (
        <>
          <Liste
            titel={t('notebook.importFailedNotes')}
            eintraege={r.failed}
            anzahl={r.failed.length}
          />
          <Liste
            titel={t('notebook.importRenamed')}
            eintraege={r.renamed}
            anzahl={r.renamed.length}
          />
          <Liste
            titel={t('notebook.importSkipped')}
            eintraege={r.skipped}
            anzahl={r.skipped.length}
          />
          <Liste
            titel={t('notebook.importNotImported')}
            eintraege={r.notImported}
            anzahl={r.notImported.length}
          />
          <Liste
            titel={t('notebook.importNotices')}
            eintraege={r.notices}
            anzahl={r.notices.length}
          />
        </>
      )}
    </div>
  );
}

function Verlauf({ runs, onOpen }: { runs: Run[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  return (
    <div className="border-t border-edge pt-3">
      <h4 className="mb-2 text-xs font-semibold uppercase text-content-muted">
        {t('notebook.importHistory')}
      </h4>
      <ul className="space-y-1">
        {runs.map((r) => (
          <li key={r.id} className="flex items-center gap-2">
            <span className="flex-1 truncate">
              {r.name}{' '}
              <span className="text-xs text-content-muted">
                · {t(`notebook.importStatus_${r.status}`)}
                {r.createdAt ? ` · ${new Date(r.createdAt).toLocaleString(locale)}` : ''}
              </span>
            </span>
            <button type="button" className="text-xs text-accent" onClick={() => onOpen(r.id)}>
              {t('notebook.importOpen')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
