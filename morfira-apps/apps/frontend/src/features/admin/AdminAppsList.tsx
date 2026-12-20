import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';
import {
  BESTANDTEIL_EINTRAEGE,
  bestandteilEintragPfad,
  inAnwenderListe,
  type AppBundle,
} from '@morfira/zod-schemas';
import { api } from '../../lib/api-client.js';
import { appAnzeigeName } from '../shared/app-name.js';
import { saveBlob } from '../../lib/save-blob.js';
import { isPackageFile, readPackageHead } from './app-package.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { AppFormModal } from './AppFormModal.js';
import { TemplateLibraryModal, SaveTemplateModal } from './TemplateLibrary.js';
import AdminPageShell from './AdminPageShell.js';
import {
  foreignQueriesOf,
  foreignUsagesOf,
  formatAppDeleteConfirm,
  type ForeignQuery,
  type ForeignUsage,
} from './app-delete.js';
import { useManageApps } from './manage-apps-context.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import {
  formatImportPreview,
  formatImportResult,
  type ImportDeactivation,
  type ImportPreview,
  type ImportSchemaRewrite,
} from './import-preview.js';
import { befundOderMeldung } from '../../lib/api-error-text.js';

/** “Apps” tab of the “Apps verwalten” (manage apps) page: create, import, export, deactivate, delete. */
export default function AdminAppsList() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { apps, isLoading, setSelectedAppId, invalidate } = useManageApps();

  const [showCreate, setShowCreate] = useState(false);
  const [editApp, setEditApp] = useState<Application | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [saveTemplateApp, setSaveTemplateApp] = useState<Application | null>(null);
  const [transferMsg, setTransferMsg] = useState('');
  /** Notice after an import that created objects deactivated (ADR 0174) — not an error. */
  const [importNotice, setImportNotice] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const deactivateMutation = useMutation({
    mutationFn: (appId: number) =>
      api.put<{ data: Application }>(`/api/admin/apps/${appId}`, { isActive: false }),
    onSuccess: invalidate,
  });

  const reactivateMutation = useMutation({
    mutationFn: (appId: number) =>
      api.put<{ data: Application }>(`/api/admin/apps/${appId}`, { isActive: true }),
    onSuccess: invalidate,
  });

  // Hard delete: removes the app and all of its objects (DB cascade + on-disk resources).
  // `orphan` confirms that queries of other apps lose their view (ADR 0224) and references from
  // other apps to its tables point to nothing (ADR 0236).
  const deleteMutation = useMutation({
    mutationFn: ({ app, orphan }: { app: Application; orphan: boolean }) =>
      api.delete(`/api/admin/apps/${app.id}${orphan ? '?foreignQueries=orphan' : ''}`),
    onSuccess: invalidate,
    onError: (err, { app }) => {
      // A query was added between the confirmation and the delete: ask again, with the new list.
      const found = foreignQueriesOf(err);
      if (found) {
        void confirmDelete(app, found, foreignUsagesOf(err), t('manageApps.deleteForeignChanged'));
        return;
      }
      setTransferMsg(befundOderMeldung(err, t));
    },
  });

  const askDeactivate = async (app: Application) => {
    const ok = await confirm({
      text: t('manageApps.deactivateConfirm', { name: app.name }),
      confirmLabel: t('manageApps.deactivate'),
      tone: 'neutral', // can be reactivated — no loss
    });
    if (ok) deactivateMutation.mutate(app.id);
  };

  const confirmDelete = async (
    app: Application,
    foreign: ForeignQuery[],
    usages: ForeignUsage[],
    note?: string
  ) => {
    const text = formatAppDeleteConfirm(app.name, foreign, t, usages);
    const ok = await confirm({
      text: note ? `${note}\n\n${text}` : text,
      confirmLabel: t('manageApps.delete'),
    });
    if (ok) deleteMutation.mutate({ app, orphan: foreign.length > 0 || usages.length > 0 });
  };

  // First ask what deleting affects outside the app (ADR 0224) — then ask with that list.
  const askDelete = async (app: Application) => {
    setTransferMsg('');
    try {
      const preview = await api.get<{
        data: { foreignQueries: ForeignQuery[]; foreignUsages?: ForeignUsage[] };
      }>(`/api/admin/apps/${app.id}/delete-preview`);
      await confirmDelete(app, preview.data.foreignQueries, preview.data.foreignUsages ?? []);
    } catch (err) {
      setTransferMsg(befundOderMeldung(err, t));
    }
  };

  // Export: fetch the bundle and trigger a JSON download (no secrets travel — server strips them).
  const exportApp = async (app: Application) => {
    setTransferMsg('');
    try {
      const res = await api.get<{ data: AppBundle }>(`/api/admin/apps/${app.id}/export`);
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `morfira-${app.slug}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setTransferMsg(befundOderMeldung(err, t));
    }
  };

  // With data (ADR 0241): a ZIP with the bundle and JSON Lines per table — the server streams it.
  const exportPackage = async (app: Application) => {
    setTransferMsg('');
    try {
      const { blob, filename } = await api.postDownload(
        `/api/admin/apps/${app.id}/export/package`,
        {}
      );
      saveBlob(blob, filename ?? `morfira-${app.slug}-mit-daten.zip`);
    } catch (err) {
      setTransferMsg(befundOderMeldung(err, t));
    }
  };

  const packageMutation = useMutation({
    mutationFn: (file: File) =>
      api.postFile<{
        data: {
          appId: number;
          slug: string;
          deactivated?: ImportDeactivation[];
          schemaRewrite?: ImportSchemaRewrite;
          rows: Array<{ collection: string; rows: number }>;
        };
      }>('/api/admin/apps/import/package', file),
    onSuccess: (res) => {
      setTransferMsg('');
      invalidate();
      const notice = formatImportResult(res.data.deactivated ?? [], t, res.data.schemaRewrite);
      if (notice) {
        setImportNotice(notice);
        return;
      }
      void navigate({ to: '/$appSlug', params: { appSlug: res.data.slug } });
    },
    onError: (err) => setTransferMsg(befundOderMeldung(err, t)),
  });

  const importMutation = useMutation({
    mutationFn: (bundle: AppBundle) =>
      api.post<{
        data: {
          appId: number;
          slug: string;
          deactivated?: ImportDeactivation[];
          schemaRewrite?: ImportSchemaRewrite;
        };
      }>('/api/admin/apps/import', bundle),
    onSuccess: (res) => {
      setTransferMsg('');
      invalidate();
      // If something arrived deactivated, the list stays and says what — otherwise the notice would
      // be lost on the page change, and the switched-off part would only be noticed at the first failure.
      const notice = formatImportResult(res.data.deactivated ?? [], t, res.data.schemaRewrite);
      if (notice) {
        setImportNotice(notice);
        return;
      }
      void navigate({ to: '/$appSlug', params: { appSlug: res.data.slug } });
    },
    onError: (err) => setTransferMsg(befundOderMeldung(err, t)),
  });

  const onImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file
    if (!file) return;
    setImportNotice('');
    if (isPackageFile(file)) {
      await onImportPackage(file);
      return;
    }
    let bundle: AppBundle;
    try {
      bundle = JSON.parse(await file.text()) as AppBundle;
    } catch {
      setTransferMsg(t('manageApps.importInvalid'));
      return;
    }
    // First show what the file brings, then import (ADR 0174): pages, actions with external
    // effect, connectors including their target, code — and which of it arrives deactivated.
    try {
      const preview = await api.post<{ data: ImportPreview }>(
        '/api/admin/apps/import/preview',
        bundle
      );
      const ok = await confirm({
        title: t('importPreview.title', { name: preview.data.application.name }),
        text: formatImportPreview(preview.data, t),
        confirmLabel: t('importPreview.confirm'),
        tone: 'neutral',
        // What a bundle brings along must have been read (second round N1/N3).
        fokus: 'lesen',
      });
      if (ok) importMutation.mutate(bundle);
    } catch (err) {
      setTransferMsg(befundOderMeldung(err, t));
    }
  };

  // Package with data: read the header, same preview as for the bundle plus the tables and
  // row counts, then upload the whole package (accepted as a stream, ADR 0241).
  const onImportPackage = async (file: File) => {
    let head: Awaited<ReturnType<typeof readPackageHead>>;
    try {
      head = await readPackageHead(file);
    } catch {
      setTransferMsg(t('manageApps.packageInvalid'));
      return;
    }
    try {
      const preview = await api.post<{ data: ImportPreview }>(
        '/api/admin/apps/import/preview',
        head.bundle
      );
      const tables = head.manifest.tables
        .map((x) => t('manageApps.packageTable', { table: x.collection, count: x.rows }))
        .join('\n');
      const ok = await confirm({
        title: t('importPreview.title', { name: preview.data.application.name }),
        text: [formatImportPreview(preview.data, t), '', t('manageApps.packageData'), tables].join(
          '\n'
        ),
        confirmLabel: t('importPreview.confirm'),
        tone: 'neutral',
        // What a bundle brings along must have been read (second round N1/N3).
        fokus: 'lesen',
      });
      if (ok) packageMutation.mutate(file);
    } catch (err) {
      setTransferMsg(befundOderMeldung(err, t));
    }
  };

  /** Row action “Versionen” (versions): remember the app and switch to the tab (now an address, ADR 0098). */
  const openVersions = (app: Application) => {
    setSelectedAppId(app.id);
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => ({ ...prev, tab: 'versions' }),
      replace: true,
      resetScroll: false,
    });
  };

  const [exportMenuFor, setExportMenuFor] = useState<number | null>(null);
  const btn = 'px-2 py-1 text-xs rounded-lg transition-colors whitespace-nowrap';
  const rowBtn = `${btn} text-content-muted hover:bg-surface-muted`;
  const columns = useMemo<DataTableColumn<Application>[]>(
    () => [
      {
        id: 'app',
        header: t('manageApps.colApp'),
        accessor: (app) => appAnzeigeName(app, t),
        sortable: true,
        filterable: true,
        cell: (app) => (
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white"
              style={{ backgroundColor: app.meta.color ?? '#6366f1' }}
            >
              {appAnzeigeName(app, t).charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-content">{appAnzeigeName(app, t)}</p>
              <p className="truncate text-xs text-content-faint">/{app.slug}</p>
            </div>
            {app.systemKey && (
              // Built-in part of Morfira (ADR 0450): ships with the software, cannot be rebuilt.
              <span
                className="shrink-0 rounded-full border border-edge px-2 py-0.5 text-xs text-content-muted"
                title={t('bestandteil.badgeHinweis')}
                data-testid={`app-bestandteil-${app.slug}`}
              >
                {t('bestandteil.badge')}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'status',
        header: t('manageApps.colStatus'),
        accessor: (app) => (app.isActive ? 'active' : 'inactive'),
        sortable: true,
        cell: (app) => (
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${app.isActive ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' : 'bg-surface-muted text-content-subtle'}`}
          >
            {app.isActive ? t('common.active') : t('common.inactive')}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        // Fixed width: measured, the table caps a column at 420 px, and the seven buttons ran
        // right-aligned to the left over name and status. The German bar needs 520 px.
        width: 560,
        cell: (app) => (
          <div className="flex justify-end gap-1" data-testid="app-row-actions">
            {/* The Core administration lives in the Administration (ADR 0452): “Öffnen” (open) leads
                into its first entry; Knowledge opens like an app (ADR 0453). “Pflegen” (maintain)
                leads, for every built-in part, into the administration of the app — roles, secrets,
                variable values, MCP access and grants stay there (ADR 0450). */}
            <button
              onClick={() =>
                void navigate(
                  inAnwenderListe(app.systemKey)
                    ? { to: '/$appSlug', params: { appSlug: app.slug } }
                    : { to: bestandteilEinstieg(app.systemKey) }
                )
              }
              className={rowBtn}
              data-testid={`app-open-${app.slug}`}
            >
              {t('manageApps.open')}
            </button>
            {app.systemKey && (
              <button
                onClick={() =>
                  void navigate({
                    to: '/$appSlug/admin/overview',
                    params: { appSlug: app.slug },
                  })
                }
                className={rowBtn}
                title={t('bestandteil.pflegenHinweis')}
                data-testid={`app-pflegen-${app.slug}`}
              >
                {t('bestandteil.pflegen')}
              </button>
            )}
            <button onClick={() => openVersions(app)} className={rowBtn}>
              {t('manageApps.versionsRowAction')}
            </button>
            <div className="relative flex items-center">
              <button
                onClick={() => setExportMenuFor(exportMenuFor === app.id ? null : app.id)}
                className={`${rowBtn} whitespace-nowrap`}
                data-testid={`app-export-${app.slug}`}
                aria-expanded={exportMenuFor === app.id}
              >
                {t('manageApps.export')} ▾
              </button>
              {exportMenuFor === app.id && (
                <div className="absolute right-0 top-full z-20 mt-1 w-56 rounded border border-edge bg-surface py-1 text-left shadow-lg">
                  <button
                    onClick={() => {
                      setExportMenuFor(null);
                      void exportApp(app);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
                  >
                    {t('manageApps.exportBundle')}
                  </button>
                  <button
                    onClick={() => {
                      setExportMenuFor(null);
                      void exportPackage(app);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
                    data-testid={`app-export-package-${app.slug}`}
                    title={t('manageApps.exportPackageHint')}
                  >
                    {t('manageApps.exportPackage')}
                  </button>
                </div>
              )}
            </div>
            {/* A built-in part (ADR 0450) offers only what the server allows and what suits it:
                open, versions, export — and switching back on, in case it was switched off before the
                flag existed. Edit, switch off and delete would fail on the server; “Als Vorlage” (as
                template) the server would allow, but a template made from a built-in part would be a
                second Core administration or a second Knowledge under a foreign name — the template
                list does not show it anyway (ADR 0452/0453/0455). */}
            {!app.systemKey && (
              <button
                onClick={() => setSaveTemplateApp(app)}
                className={`${rowBtn} whitespace-nowrap`}
                data-testid={`app-vorlage-${app.slug}`}
              >
                {t('templates.saveAction')}
              </button>
            )}
            {!app.systemKey && (
              <button
                onClick={() => setEditApp(app)}
                className={`${btn} text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40`}
              >
                {t('common.edit')}
              </button>
            )}
            {app.systemKey && app.isActive ? null : app.isActive ? (
              <button
                onClick={() => void askDeactivate(app)}
                className={`${btn} text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40`}
              >
                {t('manageApps.deactivate')}
              </button>
            ) : (
              <button
                onClick={() => reactivateMutation.mutate(app.id)}
                className={`${btn} text-green-600 hover:bg-green-50 dark:text-green-400 dark:hover:bg-green-950/40`}
              >
                {t('manageApps.reactivate')}
              </button>
            )}
            {!app.systemKey && (
              <button
                onClick={() => void askDelete(app)}
                className={`${btn} font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40`}
              >
                {t('manageApps.delete')}
              </button>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, navigate, exportMenuFor]
  );

  return (
    <AdminPageShell
      scope="instance"
      intro={t('manageApps.intro')}
      width="wide"
      actions={
        <>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json,application/zip,.zip"
            onChange={onImportFile}
            className="hidden"
          />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={importMutation.isPending || packageMutation.isPending}
            className="rounded-lg border border-edge-strong px-4 py-2 text-sm text-content-strong transition-colors hover:bg-surface-muted disabled:opacity-50"
          >
            {importMutation.isPending || packageMutation.isPending
              ? t('common.loading')
              : t('manageApps.import')}
          </button>
          <button
            onClick={() => setShowTemplates(true)}
            className="rounded-lg border border-edge-strong px-4 py-2 text-sm text-content-strong transition-colors hover:bg-surface-muted"
          >
            {t('templates.title')}
          </button>
          <button
            onClick={() => setShowCreate(true)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700"
          >
            {t('manageApps.newApp')}
          </button>
        </>
      }
    >
      {transferMsg && <p className="mb-4 text-xs text-red-500 dark:text-red-400">{transferMsg}</p>}
      {importNotice && (
        <div className="mb-4 rounded border border-amber-400 bg-amber-50 p-3 text-xs text-content dark:border-amber-600 dark:bg-amber-950">
          <p className="whitespace-pre-line">{importNotice}</p>
          <button
            type="button"
            className="mt-2 text-content-muted hover:underline"
            onClick={() => setImportNotice('')}
          >
            {t('importPreview.dismiss')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-surface-muted" />
          ))}
        </div>
      ) : (
        <DataTable
          data={apps}
          columns={columns}
          getRowId={(app) => String(app.id)}
          emptyText={t('manageApps.empty')}
          className="h-auto"
        />
      )}

      {showCreate && (
        <AppFormModal
          onSaved={() => {
            setShowCreate(false);
            invalidate();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editApp && (
        <AppFormModal
          app={editApp}
          onSaved={() => {
            setEditApp(null);
            invalidate();
          }}
          onClose={() => setEditApp(null)}
        />
      )}

      {showTemplates && <TemplateLibraryModal onClose={() => setShowTemplates(false)} />}

      {saveTemplateApp && (
        <SaveTemplateModal
          app={saveTemplateApp}
          onClose={() => setSaveTemplateApp(null)}
          onSaved={() => setSaveTemplateApp(null)}
        />
      )}
    </AdminPageShell>
  );
}

/** The first entry of a built-in part in the Administration (ADR 0452) — otherwise the instance overview. */
function bestandteilEinstieg(systemKey: string | undefined): string {
  const eintrag = BESTANDTEIL_EINTRAEGE.find((e) => e.bestandteil === systemKey);
  return eintrag ? bestandteilEintragPfad(eintrag.key) : '/admin-global/overview';
}
