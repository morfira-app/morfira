import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { anwenderApps } from '../shared/anwender-apps.js';
import AdminPageShell from './AdminPageShell.js';
import type { Appearance } from '@morfira/builder-shared';
import type { Application } from '@morfira/types';
import { safeLogoSrc } from '../shell/theme-vars.js';
import type { AppSwitcherMode } from '../shell/AppSwitcherModes.js';
import { appAnzeigeName } from '../shared/app-name.js';

/** Display order of the selection modes (default first). Mirrors `APP_SWITCHER_MODES` in the backend. */
const APP_SWITCHER_MODES: AppSwitcherMode[] = [
  'sidebar',
  'sidebar-wide',
  'dropdown',
  'tabs',
  'none',
];

interface Branding {
  logoUrl: string | null;
  title: string | null;
  appSwitcher: AppSwitcherMode;
  appearance: Appearance | null;
  startApp: number | null;
  /** Sign out after this many minutes of silence (ADR 0616); 0 = never. */
  idleMinutes?: number;
  /** E-mails an AI had a hand in carry a note at the end (ADR 0618). */
  aiMailNotice?: boolean;
}

interface Features {
  ai: boolean;
  publicApps: boolean;
  fileUploads: boolean;
  skills: boolean;
  dbConsole: boolean;
  betreuung: boolean;
}

/** Order + i18n keys of the module switches (labels/descriptions via `t`). */
const FEATURE_LIST: { key: keyof Features; labelKey: string; descKey: string }[] = [
  { key: 'ai', labelKey: 'instanceSettings.featureAi', descKey: 'instanceSettings.featureAiDesc' },
  {
    key: 'publicApps',
    labelKey: 'instanceSettings.featurePublicApps',
    descKey: 'instanceSettings.featurePublicAppsDesc',
  },
  {
    key: 'fileUploads',
    labelKey: 'instanceSettings.featureFileUploads',
    descKey: 'instanceSettings.featureFileUploadsDesc',
  },
  {
    key: 'skills',
    labelKey: 'instanceSettings.featureSkills',
    descKey: 'instanceSettings.featureSkillsDesc',
  },
  {
    key: 'dbConsole',
    labelKey: 'instanceSettings.featureDbConsole',
    descKey: 'instanceSettings.featureDbConsoleDesc',
  },
  {
    key: 'betreuung',
    labelKey: 'instanceSettings.featureBetreuung',
    descKey: 'instanceSettings.featureBetreuungDesc',
  },
];

/** Max logo upload size before base64 encoding (kept well under the 1 MB JSON body limit). */
const MAX_LOGO_BYTES = 300_000;

const inputCls =
  'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface text-content focus:outline-none focus:ring-2 focus:ring-blue-500';

/**
 * “App-übergreifend” (cross-app; admin – global): instance-wide settings for the whole multi-app system.
 * The first setting is **branding** (header logo + system name); further cross-app settings can be
 * added here. Stored in `instance_setting` (single-tenant).
 */
export function AdminInstanceSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['branding'],
    queryFn: () => api.get<{ data: Branding }>('/api/branding'),
    select: (r) => r.data,
  });

  const [logoUrl, setLogoUrl] = useState('');
  const [title, setTitle] = useState('');
  const [appSwitcher, setAppSwitcher] = useState<AppSwitcherMode>('sidebar');
  const [startApp, setStartApp] = useState<number | null>(null);
  const [idleMinutes, setIdleMinutes] = useState('60');
  const [aiMailNotice, setAiMailNotice] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  // Candidates for the start app: what users can reach — without the Core administration, which lives
  // in the Administration (ADR 0452; the server rejects it as a start app), with Knowledge: a business
  // may start with Knowledge (ADR 0453).
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => anwenderApps(r.data),
    staleTime: 60_000,
  });

  // Instance-wide module switches — each toggle saves immediately (independent of saving the branding).
  const { data: features } = useQuery({
    queryKey: ['features'],
    queryFn: () => api.get<{ data: Features }>('/api/features'),
    select: (r) => r.data,
  });
  const featureMutation = useMutation({
    mutationFn: (patch: Partial<Features>) =>
      api.put<{ data: Features }>('/api/admin/instance-settings/features', patch),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['features'] }),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  useEffect(() => {
    if (!data) return;
    setLogoUrl(data.logoUrl ?? '');
    setTitle(data.title ?? '');
    setAppSwitcher(data.appSwitcher ?? 'sidebar');
    setStartApp(data.startApp ?? null);
    setIdleMinutes(String(data.idleMinutes ?? 60));
    setAiMailNotice(data.aiMailNotice ?? true);
  }, [data]);

  const mutation = useMutation({
    mutationFn: () =>
      api.put<{ data: Branding }>('/api/admin/instance-settings', {
        logoUrl: logoUrl.trim() || null,
        title: title.trim() || null,
        appSwitcher,
        startApp,
        // An empty field means the default; anything else the server checks (0 … 1440).
        idleMinutes: idleMinutes.trim() === '' ? null : Number(idleMinutes),
        aiMailNotice,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['branding'] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const onFile = (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(t('instanceSettings.notAnImage'));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setError(t('instanceSettings.tooLarge'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogoUrl(String(reader.result));
    reader.onerror = () => setError(t('instanceSettings.readError'));
    reader.readAsDataURL(file);
  };

  const save = () => {
    setError('');
    const url = logoUrl.trim();
    if (url && !safeLogoSrc(url)) {
      setError(t('instanceSettings.invalidLogo'));
      return;
    }
    mutation.mutate();
  };

  const preview = safeLogoSrc(logoUrl);

  return (
    <AdminPageShell scope="instance" intro={t('instanceSettings.intro')}>
      <section className="rounded-xl border border-edge bg-surface p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-content-subtle">
          {t('instanceSettings.branding')}
        </h2>

        {/* System logo */}
        <div className="mt-4">
          <label className="mb-1 block text-sm font-medium text-content-strong">
            {t('instanceSettings.logo')}
          </label>
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-28 shrink-0 items-center justify-center rounded border border-dashed border-edge-strong bg-surface-sunken">
              {preview ? (
                <img src={preview} alt="" className="max-h-10 max-w-full object-contain" />
              ) : (
                <span className="text-xs text-content-faint">{t('instanceSettings.noLogo')}</span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <button
                onClick={() => fileInput.current?.click()}
                className="rounded-lg border border-edge-strong px-3 py-1.5 text-sm text-content-strong hover:bg-surface-muted"
              >
                {t('instanceSettings.upload')}
              </button>
              {logoUrl && (
                <button
                  onClick={() => setLogoUrl('')}
                  className="text-xs text-red-500 hover:text-red-600 dark:hover:text-red-400"
                >
                  {t('instanceSettings.removeLogo')}
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          <label className="mt-3 mb-1 block text-xs text-content-subtle">
            {t('instanceSettings.logoUrl')}
          </label>
          <input
            type="text"
            value={logoUrl.startsWith('data:') ? '' : logoUrl}
            onChange={(e) => setLogoUrl(e.target.value)}
            placeholder={
              logoUrl.startsWith('data:') ? t('instanceSettings.uploadedFile') : 'https://…'
            }
            className={`${inputCls} font-mono`}
          />
          <p className="mt-1 text-[11px] text-content-faint">{t('instanceSettings.logoHint')}</p>
        </div>

        {/* System name */}
        <div className="mt-5">
          <label className="mb-1 block text-sm font-medium text-content-strong">
            {t('instanceSettings.systemName')}
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Morfira"
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-content-faint">
            {t('instanceSettings.systemNameHint')}
          </p>
        </div>

        {/* How the app selection is shown (instance-wide). Every mode shows the same apps — only the
            form differs; hence one selection with an explanation instead of five checkboxes. */}
        <div className="mt-5">
          <label className="mb-1 block text-sm font-medium text-content-strong">
            {t('instanceSettings.appSwitcher')}
          </label>
          <select
            value={appSwitcher}
            onChange={(e) => setAppSwitcher(e.target.value as AppSwitcherMode)}
            data-testid="app-switcher-mode"
            className={inputCls}
          >
            {APP_SWITCHER_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(`instanceSettings.appSwitcherMode.${mode}`)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-content-faint">
            {t(`instanceSettings.appSwitcherHint.${appSwitcher}`)}
          </p>
        </div>

        {/* Start app (ADR 0352): `/` opens it for everyone who may see it. A stored identifier
            without an active app (deleted) appears as “first app”, because that is how it behaves. */}
        <div className="mt-5">
          <label className="mb-1 block text-sm font-medium text-content-strong">
            {t('instanceSettings.startApp')}
          </label>
          <select
            value={
              startApp !== null && apps?.some((a) => a.id === startApp) ? String(startApp) : ''
            }
            onChange={(e) => setStartApp(e.target.value ? Number(e.target.value) : null)}
            data-testid="start-app"
            className={inputCls}
          >
            <option value="">{t('instanceSettings.startAppFirst')}</option>
            {apps?.map((app) => (
              <option key={app.id} value={app.id}>
                {appAnzeigeName(app, t)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-content-faint">
            {t('instanceSettings.startAppHint')}
          </p>
        </div>

        {/* Sign-out after silence (ADR 0616) — for every session of this instance. */}
        <div className="mt-5">
          <label className="mb-1 block text-sm font-medium text-content-strong">
            {t('instanceSettings.idleMinutes')}
          </label>
          <input
            type="number"
            min={0}
            max={1440}
            step={1}
            value={idleMinutes}
            onChange={(e) => setIdleMinutes(e.target.value)}
            data-testid="idle-minutes"
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-content-faint">
            {t('instanceSettings.idleMinutesHint')}
          </p>
        </div>

        {/* The AI note at the end of e-mails (ADR 0618). */}
        <div className="mt-5">
          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              checked={aiMailNotice}
              onChange={(e) => setAiMailNotice(e.target.checked)}
              data-testid="ai-mail-notice"
              className="mt-0.5 rounded border-edge-strong"
            />
            <span>
              <span className="block text-sm font-medium text-content-strong">
                {t('instanceSettings.aiMailNotice')}
              </span>
              <span className="block text-[11px] text-content-faint">
                {t('instanceSettings.aiMailNoticeHint')}
              </span>
            </span>
          </label>
        </div>
      </section>

      {/* Module / feature switches (instance-wide) */}
      <section className="rounded-xl border border-edge bg-surface p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-content-subtle">
          {t('instanceSettings.features')}
        </h2>
        <p className="mt-1 text-xs text-content-subtle">{t('instanceSettings.featuresIntro')}</p>
        <div className="mt-4 divide-y divide-gray-100 dark:divide-gray-700">
          {FEATURE_LIST.map(({ key, labelKey, descKey }) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between gap-4 py-3"
            >
              <span className="flex flex-col">
                <span className="text-sm font-medium text-content-strong">{t(labelKey)}</span>
                <span className="text-xs text-content-subtle">{t(descKey)}</span>
              </span>
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-blue-600"
                checked={features?.[key] ?? true}
                disabled={featureMutation.isPending}
                onChange={(e) => {
                  setError('');
                  featureMutation.mutate({ [key]: e.target.checked });
                }}
              />
            </label>
          ))}
        </div>
      </section>

      {error && <p className="mt-3 text-sm text-red-500 dark:text-red-400">{error}</p>}

      <div className="mt-4 flex items-center gap-3">
        <button
          onClick={save}
          disabled={mutation.isPending || isLoading}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {mutation.isPending ? t('common.saving') : t('common.save')}
        </button>
        {saved && (
          <span className="text-sm text-green-600 dark:text-green-400">
            {t('instanceSettings.saved')}
          </span>
        )}
      </div>
    </AdminPageShell>
  );
}
