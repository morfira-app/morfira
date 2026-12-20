import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';
import { deriveDbSchemaName } from '@morfira/zod-schemas';
import { api } from '../../lib/api-client.js';
import { IconPicker } from '../icons/index.js';
import { safeLogoSrc } from '../shell/theme-vars.js';
import { slugify } from './CreatePageModal.js';
import { flattenTree } from '../page-editor/page-tree.js';
import type { AdminPage } from '../page-editor/PageManagerBar.js';
import { mergeAppMeta } from '../shell/start-page.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { usePageText } from '../../lib/page-text.js';

/** What the rename pulls along (ADR 0269) — the response of `POST …/rename` with `dryRun`. */
interface RenamePlan {
  slug: { from: string; to: string } | null;
  dbSchema: { from: string; to: string } | null;
  usages: Array<{ objectType: string; objectId: number; name: string; appName?: string }>;
  blocked: Array<{ objectType: string; objectId: number; name: string; appName?: string }>;
  stylesheets: number;
}

/** Max header-image upload size before base64 encoding (kept within the theme field length limit). */
const MAX_HEADER_IMAGE_BYTES = 500_000;

interface Props {
  // When provided the modal edits an existing app, otherwise it creates a new one.
  app?: Application;
  onSaved: (app: Application) => void;
  onClose: () => void;
}

export function AppFormModal({ app, onSaved, onClose }: Props) {
  const { t } = useTranslation();
  const text = usePageText();
  const isEdit = app !== undefined;

  const [name, setName] = useState(app?.name ?? '');
  const [slug, setSlug] = useState(app?.slug ?? '');
  // Database schema (ADR 0210): on creation it follows the short name as long as nobody changes it by hand.
  // When editing, short name and schema rename the app (ADR 0269) — with a preview of what moves along.
  const [dbSchema, setDbSchema] = useState(app?.dbSchema ?? '');
  const [renamePlan, setRenamePlan] = useState<RenamePlan | null>(null);
  const renaming = isEdit && (slug !== app.slug || dbSchema !== (app.dbSchema ?? ''));
  const renameBody = () => ({
    ...(isEdit && slug !== app.slug ? { slug } : {}),
    ...(isEdit && dbSchema !== (app.dbSchema ?? '') ? { dbSchema } : {}),
  });
  const [color, setColor] = useState(app?.meta.color ?? '#6366f1');
  const [icon, setIcon] = useState(app?.meta.icon ?? '');
  const [description, setDescription] = useState(app?.meta.description ?? '');
  // Per-app theming (G5): empty = platform default (no theme object in meta).
  const [logoUrl, setLogoUrl] = useState(app?.meta.theme?.logoUrl ?? '');
  const [headerImageUrl, setHeaderImageUrl] = useState(app?.meta.theme?.headerImageUrl ?? '');
  const [isPublic, setIsPublic] = useState(app?.isPublic ?? false);
  const [alwaysConfirm, setAlwaysConfirm] = useState(app?.assistantAlwaysConfirm ?? false);
  // Empty = the first page of the menu (ADR 0190).
  const [startPage, setStartPage] = useState(app?.meta.startPage ?? '');
  const { data: pages } = useQuery({
    queryKey: ['admin-pages', app?.id],
    queryFn: () => api.get<{ data: AdminPage[] }>(`/api/admin/apps/${app!.id}/pages`),
    select: (r) => flattenTree(r.data.filter((p) => p.is_active)),
    enabled: isEdit,
  });
  // People of the app (ADR 0393): table + login field → `${user.RECORD}`. Empty = no assignment.
  const [personsCollection, setPersonsCollection] = useState(app?.meta.persons?.collection ?? '');
  const [personsField, setPersonsField] = useState(app?.meta.persons?.loginField ?? '');
  const { data: tabellen } = useQuery({
    queryKey: ['admin-record-schemas', app?.id],
    queryFn: () =>
      api.get<{
        data: Array<{ collection: string; fields: Array<{ name: string; type: string }> }>;
      }>(`/api/admin/apps/${app!.id}/records/schemas`),
    select: (r) => r.data,
    enabled: isEdit,
  });
  const loginFelder = (tabellen ?? [])
    .find((s) => s.collection === personsCollection)
    ?.fields.filter((f) => f.type === 'text');
  const [error, setError] = useState('');
  const headerFileInput = useRef<HTMLInputElement>(null);

  const onHeaderFile = (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(t('manageApps.headerImageNotImage'));
      return;
    }
    if (file.size > MAX_HEADER_IMAGE_BYTES) {
      setError(t('manageApps.headerImageTooLarge'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setHeaderImageUrl(String(reader.result));
    reader.onerror = () => setError(t('manageApps.headerImageReadError'));
    reader.readAsDataURL(file);
  };

  const mutation = useMutation({
    mutationFn: async () => {
      // The design values come from the appearance editor; this window must
      // not lose them, so they travel along unchanged (ADR 0093).
      const theme = {
        ...(app?.meta.theme ?? {}),
        ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}),
        ...(headerImageUrl.trim() ? { headerImageUrl: headerImageUrl.trim() } : {}),
      };
      // What this window does not maintain is kept (`mergeAppMeta`) — otherwise a field that a bundle
      // set would vanish on the next save.
      const meta = mergeAppMeta(app?.meta, {
        color,
        ...(icon ? { icon } : {}),
        ...(description ? { description } : {}),
        theme,
        ...(startPage ? { startPage } : {}),
        ...(personsCollection && personsField
          ? { persons: { collection: personsCollection, loginField: personsField } }
          : {}),
      });
      if (isEdit) {
        // Rename first (the plan is confirmed), then the remaining fields — the response then
        // already carries short name and schema in their new form.
        if (renaming) await api.post(`/api/admin/apps/${app.id}/rename`, renameBody());
        return api.put<{ data: Application }>(`/api/admin/apps/${app.id}`, {
          name,
          meta,
          isPublic,
          assistantAlwaysConfirm: alwaysConfirm,
        });
      }
      return api.post<{ data: Application }>('/api/admin/apps', {
        slug,
        name,
        meta,
        isPublic,
        ...(dbSchema ? { dbSchema } : {}),
      });
    },
    onSuccess: (res) => onSaved(res.data),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  // Preview of the rename: what moves along, what blocks? Only afterward is it saved.
  const preview = useMutation({
    mutationFn: () =>
      api.post<{ data: RenamePlan }>(`/api/admin/apps/${app!.id}/rename`, {
        ...renameBody(),
        dryRun: true,
      }),
    onSuccess: (res) => setRenamePlan(res.data),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const save = () => {
    setError('');
    if (renaming && !renamePlan) preview.mutate();
    else mutation.mutate();
  };

  const handleSlugChange = (next: string) => {
    setRenamePlan(null);
    if (!isEdit && (!dbSchema || dbSchema === deriveDbSchemaName(slug))) {
      setDbSchema(next ? deriveDbSchemaName(next) : '');
    }
    setSlug(next);
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!isEdit && (!slug || slug === slugify(name))) {
      handleSlugChange(slugify(val));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-surface rounded-xl shadow-2xl p-6 max-w-sm w-full mx-4 max-h-[90vh] overflow-y-auto">
        <h3 className="text-base font-semibold text-content mb-4">
          {isEdit ? t('manageApps.editTitle') : t('manageApps.createTitle')}
        </h3>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="app-name"
              className="block text-sm font-medium text-content-strong mb-1"
            >
              {t('manageApps.nameLabel')}
            </label>
            <input
              id="app-name"
              data-testid="app-name"
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              autoFocus
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="app-slug"
              className="block text-sm font-medium text-content-strong mb-1"
            >
              {t('manageApps.slugLabel')}
            </label>
            <input
              id="app-slug"
              data-testid="app-slug"
              type="text"
              value={slug}
              onChange={(e) => handleSlugChange(slugify(e.target.value))}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {isEdit && (
              <p className="mt-1 text-xs text-content-faint">{t('manageApps.slugHintEdit')}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="app-db-schema"
              className="block text-sm font-medium text-content-strong mb-1"
            >
              {t('manageApps.dbSchemaLabel')}
            </label>
            <input
              id="app-db-schema"
              data-testid="app-db-schema"
              type="text"
              value={dbSchema}
              onChange={(e) => {
                setRenamePlan(null);
                setDbSchema(
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9_]/g, '_')
                    .slice(0, 48)
                );
              }}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="mt-1 text-xs text-content-faint">
              {isEdit ? t('manageApps.dbSchemaHintEdit') : t('manageApps.dbSchemaHint')}
            </p>
          </div>

          <div className="flex gap-3">
            <div>
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('manageApps.colorLabel')}
              </label>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-12 border border-edge-strong rounded-lg cursor-pointer"
              />
            </div>
            <div className="flex-1">
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('manageApps.iconLabel')}
              </label>
              <IconPicker value={icon} onChange={setIcon} />
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('manageApps.logoUrlLabel')}
              </label>
              <input
                type="text"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://…"
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-content-strong mb-1">
              {t('manageApps.headerImageLabel')}
            </label>
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-20 shrink-0 items-center justify-center overflow-hidden rounded border border-dashed border-edge-strong bg-surface-sunken">
                {safeLogoSrc(headerImageUrl) ? (
                  <img
                    src={safeLogoSrc(headerImageUrl) as string}
                    alt=""
                    className="max-h-7 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[10px] text-content-faint">—</span>
                )}
              </div>
              <input
                type="text"
                value={headerImageUrl.startsWith('data:') ? '' : headerImageUrl}
                onChange={(e) => setHeaderImageUrl(e.target.value)}
                placeholder={
                  headerImageUrl.startsWith('data:')
                    ? t('manageApps.headerImageUploaded')
                    : 'https://…'
                }
                className="min-w-0 flex-1 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => headerFileInput.current?.click()}
                className="shrink-0 rounded-lg border border-edge-strong px-2 py-2 text-xs text-content-strong hover:bg-surface-muted"
              >
                {t('manageApps.headerImageUpload')}
              </button>
              {headerImageUrl && (
                <button
                  type="button"
                  onClick={() => setHeaderImageUrl('')}
                  title={t('manageApps.headerImageRemove')}
                  className="shrink-0 px-1 text-xs text-content-faint hover:text-red-500"
                >
                  ✕
                </button>
              )}
            </div>
            <input
              ref={headerFileInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                onHeaderFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <p className="mt-1 text-xs text-content-faint">{t('manageApps.headerImageHint')}</p>
          </div>
          {/* The design controls have lived in the appearance editor since ADR 0093: a 384 px
              wide window is no place for a design editor, and without a live preview
              nobody chooses a color. What remains here is what **identifies** the app — icon,
              tile color and the two images. */}
          <p className="rounded-lg border border-edge bg-surface-sunken px-3 py-2 text-xs text-content-subtle">
            {t('manageApps.appearanceMoved')}
          </p>

          <div>
            <label className="block text-sm font-medium text-content-strong mb-1">
              {t('manageApps.descriptionLabel')}
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
          </div>

          {isEdit && (
            <div>
              <label
                htmlFor="app-start-page"
                className="block text-sm font-medium text-content-strong mb-1"
              >
                {t('manageApps.startPageLabel')}
              </label>
              <select
                id="app-start-page"
                data-testid="app-start-page"
                value={startPage}
                onChange={(e) => setStartPage(e.target.value)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{t('manageApps.startPageFirst')}</option>
                {(pages ?? []).map((p) => (
                  <option key={p.id} value={p.slug}>
                    {'\u00a0\u00a0'.repeat(p.depth)}
                    {text(p.meta.title) || p.slug}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-content-faint">{t('manageApps.startPageHelp')}</p>
            </div>
          )}

          {isEdit && (
            <div>
              <span className="block text-sm font-medium text-content-strong mb-1">
                {t('manageApps.personsLabel')}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label={t('manageApps.personsTable')}
                  data-testid="app-persons-table"
                  value={personsCollection}
                  onChange={(e) => {
                    setPersonsCollection(e.target.value);
                    setPersonsField('');
                  }}
                  className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">{t('manageApps.personsNone')}</option>
                  {(tabellen ?? []).map((s) => (
                    <option key={s.collection} value={s.collection}>
                      {s.collection}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('manageApps.personsField')}
                  data-testid="app-persons-field"
                  value={personsField}
                  disabled={!personsCollection}
                  onChange={(e) => setPersonsField(e.target.value)}
                  className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                >
                  <option value="">{t('manageApps.personsFieldPick')}</option>
                  {(loginFelder ?? []).map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-1 text-xs text-content-faint">{t('manageApps.personsHelp')}</p>
            </div>
          )}

          <div className="pt-1 border-t border-edge">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="mt-0.5 rounded border-edge-strong"
              />
              <span>
                <span className="block text-sm font-medium text-content-strong">
                  {t('manageApps.publicLabel')}
                </span>
                <span className="block text-xs text-content-faint">
                  {t('manageApps.publicHelp')}
                </span>
              </span>
            </label>
          </div>

          {/* Only on an existing app: the switch belongs to the running app, not to its creation. */}
          {app && (
            <div className="pt-1 border-t border-edge">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="app-assistant-always-confirm"
                  checked={alwaysConfirm}
                  onChange={(e) => setAlwaysConfirm(e.target.checked)}
                  className="mt-0.5 rounded border-edge-strong"
                />
                <span>
                  <span className="block text-sm font-medium text-content-strong">
                    {t('manageApps.assistantConfirmLabel')}
                  </span>
                  <span className="block text-xs text-content-faint">
                    {t('manageApps.assistantConfirmHelp')}
                  </span>
                </span>
              </label>
            </div>
          )}
        </div>

        {renamePlan && <RenamePlanView plan={renamePlan} />}

        {error && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-3 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            data-testid="app-save"
            onClick={save}
            disabled={
              !name ||
              !slug ||
              (isEdit && !dbSchema) ||
              mutation.isPending ||
              preview.isPending ||
              (renamePlan !== null && renamePlan.blocked.length > 0)
            }
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {mutation.isPending || preview.isPending
              ? t('common.saving')
              : renaming
                ? renamePlan
                  ? t('manageApps.renameConfirm')
                  : t('manageApps.renameCheck')
                : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** What the rename pulls along — before confirmation (ADR 0269). */
function RenamePlanView({ plan }: { plan: RenamePlan }) {
  const { t } = useTranslation();
  // The preview sits below the long form — bring it into view, otherwise it goes unnoticed.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), [plan]);
  const key = (u: { objectType: string; objectId: number }) => `${u.objectType}:${u.objectId}`;
  const blocked = new Set(plan.blocked.map(key));
  const shown = plan.usages.filter((u) => !blocked.has(key(u)));
  return (
    <div
      ref={ref}
      data-testid="app-rename-plan"
      className="mt-4 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p className="font-semibold">{t('manageApps.renamePlanTitle')}</p>
      {plan.slug && (
        <p>
          {t('manageApps.renameSlug', { from: plan.slug.from, to: plan.slug.to })}{' '}
          {t('manageApps.renameSlugNote')}
        </p>
      )}
      {plan.dbSchema && (
        <p>
          {t('manageApps.renameSchema', { from: plan.dbSchema.from, to: plan.dbSchema.to })}{' '}
          {t('manageApps.renameSchemaNote')}
        </p>
      )}
      <p>
        {shown.length === 0
          ? t('manageApps.renameNoUsages')
          : t('manageApps.renameUsages', { count: shown.length })}
        {plan.stylesheets > 0 &&
          ` ${t('manageApps.renameStylesheets', { count: plan.stylesheets })}`}
      </p>
      {shown.length > 0 && (
        <ul className="max-h-28 list-disc overflow-y-auto pl-4">
          {shown.map((u) => (
            <li key={key(u)}>
              {t(`manageApps.usageType.${u.objectType}`, { defaultValue: u.objectType })}{' '}
              <span className="font-mono">{u.name}</span>
              {u.appName ? ` (${u.appName})` : ''}
            </li>
          ))}
        </ul>
      )}
      {plan.blocked.length > 0 && (
        <div className="text-red-700 dark:text-red-300">
          <p className="font-semibold">{t('manageApps.renameBlocked')}</p>
          <ul className="list-disc pl-4">
            {plan.blocked.map((u) => (
              <li key={key(u)}>
                {t(`manageApps.usageType.${u.objectType}`, { defaultValue: u.objectType })}{' '}
                <span className="font-mono">{u.name}</span>
                {u.appName ? ` (${u.appName})` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
