import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, LogOut, Moon, Sun, UserRound } from 'lucide-react';
import type { AuthUser } from '../../stores/auth-store.js';
import { useThemeStore } from '../../stores/theme-store.js';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, localeLabel, rememberLocaleChoice } from '../../lib/i18n.js';
import { api } from '../../lib/api-client.js';
import { userInitials } from './user-display.js';
import { HeaderMenu, HeaderMenuItem } from './HeaderMenu.js';

/**
 * The account menu at the end of the header bar (ADR 0338): initials instead of name, below it
 * appearance, language, the way to “Mein Konto” (My account) and sign out.
 *
 * Light/dark and language used to stand as buttons of their own in the header bar **and** in the
 * account dialog. One sets them once, not daily — they belong to the person, not in the tool row.
 * Here they stay one click away.
 */
export function KontoMenue({
  user,
  onKonto,
  onLogout,
}: {
  user: AuthUser;
  onKonto: () => void;
  onLogout: () => void;
}) {
  const { t, i18n } = useTranslation();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const name = user.displayName || user.username;
  const sprache = SUPPORTED_LOCALES.includes(i18n.language) ? i18n.language : DEFAULT_LOCALE;
  // The choice applies at once and is remembered in this browser; the server keeps it for the person
  // (ADR 0589), so that it follows them to other devices and reaches work without a request. The
  // shell applies the server's value only when it changes, so a refetch does not switch back.
  const waehleSprache = (code: string) => {
    rememberLocaleChoice(code);
    void i18n.changeLanguage(code);
    void api.put('/api/branding/locale', { locale: code }).catch(() => undefined);
  };

  return (
    <HeaderMenu
      label={t('userMenu.title')}
      testId="konto-menue"
      breite="w-64"
      knopfClassName="flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-1.5 text-sm text-kopf-symbol transition-colors hover:bg-kopf-hover hover:text-kopf-titel"
      knopf={
        <>
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--app-accent,#2563eb)] text-[10px] font-semibold text-[var(--accent-contrast,#fff)]">
            {userInitials(user.displayName, user.username)}
          </span>
          <span className="hidden max-w-32 truncate lg:inline">{name}</span>
          <ChevronDown className="h-3.5 w-3.5" />
        </>
      }
    >
      {(schliesse) => (
        <>
          <div className="border-b border-edge px-3 pb-2 pt-1">
            <p className="truncate text-sm font-medium text-content">{name}</p>
            <p className="truncate text-xs text-content-subtle">@{user.username}</p>
          </div>
          <Zeile label={t('userMenu.settings.appearance')}>
            <Wahl
              aktiv={theme === 'light'}
              onClick={() => theme !== 'light' && toggleTheme()}
              label={t('userMenu.settings.light')}
              testId="konto-hell"
              icon={<Sun className="h-3.5 w-3.5" />}
            />
            <Wahl
              aktiv={theme === 'dark'}
              onClick={() => theme !== 'dark' && toggleTheme()}
              label={t('userMenu.settings.dark')}
              testId="konto-dunkel"
              icon={<Moon className="h-3.5 w-3.5" />}
            />
          </Zeile>
          {SUPPORTED_LOCALES.length > 1 && (
            <Zeile label={t('userMenu.settings.language')}>
              {SUPPORTED_LOCALES.map((code) => (
                <Wahl
                  key={code}
                  aktiv={code === sprache}
                  onClick={() => waehleSprache(code)}
                  label={localeLabel(code)}
                  testId={`konto-sprache-${code}`}
                />
              ))}
            </Zeile>
          )}
          <div className="mt-1 border-t border-edge pt-1">
            <HeaderMenuItem
              icon={<UserRound className="h-4 w-4" />}
              label={t('userMenu.openAccount')}
              testId="konto-oeffnen"
              onClick={() => {
                schliesse();
                onKonto();
              }}
            />
            <HeaderMenuItem
              icon={<LogOut className="h-4 w-4" />}
              label={t('shell.logout')}
              testId="konto-abmelden"
              gefahr
              onClick={() => {
                schliesse();
                onLogout();
              }}
            />
          </div>
        </>
      )}
    </HeaderMenu>
  );
}

/** Label on the left, selection on the right — one row per setting. */
function Zeile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <span className="text-xs text-content-subtle">{label}</span>
      <div className="flex rounded-md border border-edge p-0.5">{children}</div>
    </div>
  );
}

/** One segment of the selection; the active one carries the accent. */
function Wahl({
  aktiv,
  onClick,
  label,
  testId,
  icon,
}: {
  aktiv: boolean;
  onClick: () => void;
  label: string;
  testId: string;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={aktiv}
      onClick={onClick}
      title={label}
      aria-label={label}
      data-testid={testId}
      className={[
        'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors',
        aktiv
          ? 'bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)]'
          : 'text-content-subtle hover:bg-surface-muted',
      ].join(' ')}
    >
      {icon ?? label}
    </button>
  );
}
