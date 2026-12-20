import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound, LogOut, Moon, ShieldCheck, Sun, X } from 'lucide-react';
import type { AuthUser } from '../../stores/auth-store.js';
import { useThemeStore } from '../../stores/theme-store.js';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, localeLabel } from '../../lib/i18n.js';
import {
  accountTypeKey,
  canChangeOwnPassword,
  clearanceKey,
  userInitials,
} from './user-display.js';
import PasswordChangeForm from '../auth/PasswordChangeForm.js';
import SecondFactorSection from './SecondFactorSection.js';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api-client.js';
import { EINRICHTEN_PFAD, useEigeneCa } from '../../lib/eigene-ca.js';
import Gedaechtnis, { useGedaechtnis } from '../mein-assistent/Gedaechtnis.js';
import AgentenZugaenge, {
  AGENTEN_ZUGAENGE_KEY,
  type AgentenZugaengeStand,
} from './AgentenZugaenge.js';

interface Props {
  user: AuthUser;
  onClose: () => void;
  onLogout: () => void;
}

type TabKey = 'profile' | 'permissions' | 'settings' | 'agents' | 'memory';

/**
 * User info pop-up: opens on a click on the name at the top right in the header and gathers all
 * relevant information and settings about one's own person clearly in tabs (profile, permissions,
 * settings). The tab look follows `AdminTabs`, the modal frame `AppFormModal`.
 * Pure display and settings UI — the deriving logic lives purely in `user-display.ts`.
 */
export default function UserInfoModal({ user, onClose, onLogout }: Props) {
  const { t, i18n } = useTranslation();
  const eigeneCa = useEigeneCa();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const [active, setActive] = useState<TabKey>('profile');
  // Change password (local accounts only, ADR 0280): form open / closed, success message afterwards.
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);

  // Closing via ESC — matches the backdrop click and is the standard expectation of a modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Accesses for one's own agent (ADR 0423): the tab appears only if the operator allows them or the
  // person already has some — on a shared device the server answers 403, then it is missing.
  const { data: agenten } = useQuery({
    queryKey: AGENTEN_ZUGAENGE_KEY,
    queryFn: () => api.get<{ data: AgentenZugaengeStand }>('/api/auth/agent-access'),
    select: (r) => r.data,
    retry: false,
  });
  const zeigeAgenten = !!agenten && (agenten.erlaubt || agenten.zugaenge.some((z) => !z.revokedAt));

  // My memory (ADR 0551): what the assistant and specialist agents have remembered about me. Without
  // Core there is none — then the tab is missing.
  const { data: gedaechtnis } = useGedaechtnis();

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'profile', label: t('userMenu.tabs.profile') },
    { key: 'permissions', label: t('userMenu.tabs.permissions') },
    { key: 'settings', label: t('userMenu.tabs.settings') },
    ...(zeigeAgenten ? [{ key: 'agents' as const, label: t('userMenu.tabs.agents') }] : []),
    ...(gedaechtnis?.verfuegbar
      ? [{ key: 'memory' as const, label: t('userMenu.tabs.memory') }]
      : []),
  ];

  const currentLocale = SUPPORTED_LOCALES.includes(i18n.language) ? i18n.language : DEFAULT_LOCALE;

  const setTheme = (target: 'light' | 'dark') => {
    if (theme !== target) toggleTheme();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('userMenu.title')}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-800"
      >
        {/* Head: avatar + identity */}
        <div className="flex items-start gap-4 border-b border-gray-200 p-6 dark:border-gray-700">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--app-accent,#2563eb)] text-lg font-semibold text-[var(--accent-contrast,#fff)]">
            {userInitials(user.displayName, user.username)}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold text-gray-900 dark:text-gray-100">
              {user.displayName || user.username}
            </h2>
            <p className="truncate text-sm text-gray-500 dark:text-gray-400">@{user.username}</p>
          </div>
          <button
            onClick={onClose}
            aria-label={t('common.close')}
            className="-mr-1 -mt-1 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-300"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab bar */}
        <div className="flex gap-1 border-b border-gray-200 px-4 pt-3 dark:border-gray-700">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActive(tab.key)}
              className={[
                'rounded-t px-3 py-2 text-sm font-medium transition-colors',
                tab.key === active
                  ? 'text-[var(--accent-text)] border-b-2 border-[var(--accent-linie,var(--app-accent,#2563eb))] -mb-px'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200',
              ].join(' ')}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="max-h-[55vh] overflow-auto p-6">
          {active === 'profile' && (
            <dl className="space-y-3">
              <InfoRow label={t('userMenu.fields.displayName')} value={user.displayName || '—'} />
              <InfoRow label={t('userMenu.fields.username')} value={user.username} mono />
              <InfoRow
                label={t('userMenu.fields.accountType')}
                value={t(accountTypeKey(user.domain), { domain: user.domain })}
              />
              <InfoRow label={t('userMenu.fields.userId')} value={String(user.userId)} mono />
            </dl>
          )}

          {active === 'profile' && canChangeOwnPassword(user) && (
            <div
              className="mt-6 border-t border-gray-200 pt-5 dark:border-gray-700"
              data-testid="user-password-section"
            >
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                {t('userMenu.password.title')}
              </p>
              {changingPassword ? (
                <>
                  <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
                    {t('userMenu.password.intro')}
                  </p>
                  <PasswordChangeForm
                    username={user.username}
                    onDone={() => {
                      setChangingPassword(false);
                      setPasswordChanged(true);
                    }}
                    onCancel={() => setChangingPassword(false)}
                  />
                </>
              ) : (
                <>
                  {passwordChanged && (
                    <p
                      role="status"
                      className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950/40 dark:text-green-300"
                    >
                      {t('userMenu.password.changed')}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPasswordChanged(false);
                      setChangingPassword(true);
                    }}
                    data-testid="user-password-change"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
                  >
                    <KeyRound className="h-4 w-4" />
                    {t('userMenu.password.change')}
                  </button>
                </>
              )}
            </div>
          )}

          {/* Second factor (ADR 0616): where the own password is — a local account, not on a device. */}
          {active === 'profile' && canChangeOwnPassword(user) && <SecondFactorSection />}

          {active === 'permissions' && (
            <div className="space-y-5">
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                  {t('userMenu.fields.clearance')}
                </p>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--app-accent,#2563eb)]/10 px-3 py-1 text-sm font-medium text-[var(--accent-text)]">
                  <ShieldCheck className="h-4 w-4" />
                  {t(clearanceKey(user))}
                </span>
              </div>
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                  {t('userMenu.fields.roles')}
                </p>
                {user.roles.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {user.roles.map((role) => (
                      <span
                        key={role}
                        className="rounded-md bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-200"
                      >
                        {role}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-400 dark:text-gray-500">
                    {t('userMenu.fields.noRoles')}
                  </p>
                )}
              </div>
            </div>
          )}

          {active === 'agents' && agenten && <AgentenZugaenge stand={agenten} />}

          {active === 'memory' && gedaechtnis && <Gedaechtnis stand={gedaechtnis} />}

          {active === 'settings' && (
            <div className="space-y-6">
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                  {t('userMenu.settings.appearance')}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <ChoiceButton
                    active={theme === 'light'}
                    onClick={() => setTheme('light')}
                    icon={<Sun className="h-4 w-4" />}
                    label={t('userMenu.settings.light')}
                  />
                  <ChoiceButton
                    active={theme === 'dark'}
                    onClick={() => setTheme('dark')}
                    icon={<Moon className="h-4 w-4" />}
                    label={t('userMenu.settings.dark')}
                  />
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                  {t('userMenu.settings.language')}
                </p>
                <div className="flex flex-wrap gap-2">
                  {SUPPORTED_LOCALES.map((code) => (
                    <ChoiceButton
                      key={code}
                      active={code === currentLocale}
                      onClick={() => void i18n.changeLanguage(code)}
                      label={localeLabel(code)}
                    />
                  ))}
                </div>
              </div>
              {/* Own CA (ADR 0585): does this device trust the instance? */}
              {eigeneCa && (
                <div data-testid="konto-geraet-einrichten">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                    {t('userMenu.settings.geraet.titel')}
                  </p>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    {t('userMenu.settings.geraet.hinweis')}{' '}
                    <a href={EINRICHTEN_PFAD} className="text-[var(--accent-text)] underline">
                      {t('userMenu.settings.geraet.link')}
                    </a>
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: sign out + close */}
        <div className="flex items-center justify-between border-t border-gray-200 px-6 py-4 dark:border-gray-700">
          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
          >
            <LogOut className="h-4 w-4" />
            {t('shell.logout')}
          </button>
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Labeled value row (definition list). Local presentation helper — not exported. */
function InfoRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-sm text-gray-500 dark:text-gray-400">{label}</dt>
      <dd
        className={[
          'min-w-0 truncate text-right text-sm text-gray-900 dark:text-gray-100',
          mono ? 'font-mono' : '',
        ].join(' ')}
      >
        {value}
      </dd>
    </div>
  );
}

/** Selection tile for appearance/language with an active accent frame. Local helper. */
function ChoiceButton({
  active,
  onClick,
  label,
  icon,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon?: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={[
        'inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
        active
          ? 'border-[var(--accent-linie,var(--app-accent,#2563eb))] bg-[var(--app-accent,#2563eb)]/10 text-[var(--accent-text)]'
          : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700',
      ].join(' ')}
    >
      {icon}
      {label}
    </button>
  );
}
