import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/auth-store.js';
import { consumeSsoPending, markSsoPending } from './sso-pending.js';
import { preferredCredentialProvider, useAuthProviders } from './use-auth-providers.js';
import { authErrorText } from './auth-error-text.js';
import PasswordChangeForm from './PasswordChangeForm.js';
import { EINRICHTEN_PFAD, useEigeneCa } from '../../lib/eigene-ca.js';

/**
 * An initial password still has to be changed (local accounts, ADR 0280): the provisional token and the password
 * just entered — the latter so that the change does not ask for it again. Both live only
 * in the state of this page, never in the store.
 */
interface PendingChange {
  token: string;
  username: string;
  password: string;
}

/**
 * Between password and second factor (ADR 0616): the token for the step, held here like the one of
 * the pending password change. The password stays along in case the forced change follows the code.
 */
type PendingTotp = PendingChange;

/** Read a one-shot value (token/error) from the URL fragment left by the OIDC callback redirect. */
function consumeHashParam(key: string): string | null {
  const match = new RegExp(`[#&]${key}=([^&]+)`).exec(window.location.hash);
  if (!match?.[1]) return null;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return decodeURIComponent(match[1]);
}

export default function LoginPage() {
  const { t } = useTranslation();
  const eigeneCa = useEigeneCa();
  const login = useAuthStore((s) => s.login);
  const loginWithToken = useAuthStore((s) => s.loginWithToken);
  const discardProvisionalToken = useAuthStore((s) => s.discardProvisionalToken);
  const completeTotp = useAuthStore((s) => s.completeTotp);
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { redirect?: string; grund?: string };

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [totp, setTotp] = useState<PendingTotp | null>(null);
  const [code, setCode] = useState('');

  // The active login methods (G3 multi-provider): one entry per active provider.
  const { data: providers } = useAuthProviders();

  // OIDC callback hand-off: token or error code arrives in the URL fragment.
  useEffect(() => {
    const token = consumeHashParam('token');
    if (token) {
      // Only a token whose sign-in began in this tab (ADR 0171) — otherwise a foreign link would
      // silently sign the visitor into someone else's account.
      if (!consumeSsoPending()) {
        setError(t('auth.ssoFailed'));
        return;
      }
      loginWithToken(token);
      void navigate({ to: search.redirect ?? '/' });
      return;
    }
    if (consumeHashParam('error')) setError(t('auth.ssoFailed'));
  }, [loginWithToken, navigate, search.redirect, t]);

  const credentialProviders = (providers ?? []).filter((p) => p.passwordLogin);
  const redirectProviders = (providers ?? []).filter((p) => p.redirectLogin);
  // Show the password form by default until the provider list has loaded (preserves dev UX).
  const showPasswordForm = providers === undefined ? true : credentialProviders.length > 0;
  // Which credential provider a form submit targets — explicit choice, else the preferred one
  // (local accounts before the dev login, ADR 0280).
  const activeCredProvider = selectedProvider || preferredCredentialProvider(providers ?? []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = await login(username, password, activeCredProvider || undefined);
      if (result.totpRequired) {
        // Not into the app either: this token only lets the code be entered (ADR 0616).
        setTotp({ token: result.provisionalToken, username, password });
        setPassword('');
        setCode('');
        return;
      }
      if (result.mustChangePassword) {
        // Not into the app: With this token the server would only allow the change (ADR 0280).
        setPending({ token: result.provisionalToken, username, password });
        setPassword('');
        return;
      }
      // A shared device lands in the person selection, not in the app (ADR 0328).
      if (result.device) {
        await navigate({ to: '/geraet' });
        return;
      }
      await navigate({ to: search.redirect ?? '/' });
    } catch (err) {
      setError(authErrorText(err, t, 'login'));
    } finally {
      setLoading(false);
    }
  };

  const abandonChange = () => {
    if (pending) void discardProvisionalToken(pending.token);
    setPending(null);
  };

  const submitTotp = async (e: FormEvent) => {
    e.preventDefault();
    if (!totp) return;
    setError(null);
    setLoading(true);
    try {
      const result = await completeTotp(totp.token, code.trim());
      if (result.mustChangePassword) {
        setPending({
          token: result.provisionalToken,
          username: totp.username,
          password: totp.password,
        });
        setTotp(null);
        return;
      }
      await navigate({ to: search.redirect ?? '/' });
    } catch (err) {
      setError(authErrorText(err, t, 'login'));
      setCode('');
    } finally {
      setLoading(false);
    }
  };

  const abandonTotp = () => {
    if (totp) void discardProvisionalToken(totp.token);
    setTotp(null);
    setError(null);
  };

  if (totp) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-8 w-full max-w-sm">
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            {t('auth.totp.title')}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
            {t('auth.totp.intro', { username: totp.username })}
          </p>
          <form onSubmit={submitTotp} className="space-y-4">
            <div>
              <label
                htmlFor="totp-code"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                {t('auth.totp.code')}
              </label>
              <input
                id="totp-code"
                data-testid="login-totp-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            {error && (
              <p className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-lg">
                {error}
              </p>
            )}
            <button
              type="submit"
              data-testid="login-totp-submit"
              disabled={loading || code.length !== 6}
              className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg"
            >
              {t('auth.totp.submit')}
            </button>
            <button
              type="button"
              onClick={abandonTotp}
              className="w-full py-2 px-4 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
            >
              {t('auth.changePassword.backToLogin')}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (pending) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-8 w-full max-w-sm">
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            {t('auth.changePassword.title')}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
            {t('auth.changePassword.requiredIntro', { username: pending.username })}
          </p>
          <PasswordChangeForm
            username={pending.username}
            currentPassword={pending.password}
            token={pending.token}
            onDone={() => void navigate({ to: search.redirect ?? '/' })}
            onCancel={abandonChange}
            cancelLabel={t('auth.changePassword.backToLogin')}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-8 w-full max-w-sm">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          {t('common.appName')}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">{t('auth.subtitle')}</p>

        {showPasswordForm && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {credentialProviders.length > 1 && (
              <div>
                <p
                  id="login-method-label"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1"
                >
                  {t('auth.method')}
                </p>
                {/* Switch instead of a selection list: With two or three ways you can see which one
                    applies without opening it — and one click changes it. */}
                <div
                  role="radiogroup"
                  aria-labelledby="login-method-label"
                  className="flex flex-wrap gap-1 rounded-lg border border-gray-300 dark:border-gray-600 p-1"
                >
                  {credentialProviders.map((p) => (
                    <button
                      key={p.type}
                      type="button"
                      role="radio"
                      aria-checked={p.type === activeCredProvider}
                      data-testid={`login-method-${p.type}`}
                      onClick={() => setSelectedProvider(p.type)}
                      className={[
                        'flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                        p.type === activeCredProvider
                          ? 'bg-blue-600 text-white'
                          : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700',
                      ].join(' ')}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1"
              >
                {t('auth.username')}
              </label>
              <input
                id="login-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                required
                autoFocus
                autoComplete="username"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1"
              >
                {t('auth.password')}
              </label>
              <input
                id="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                required
                autoComplete="current-password"
              />
            </div>

            {search.grund === 'leerlauf' && !error && (
              <p
                data-testid="login-idle-notice"
                className="text-sm text-content-muted bg-surface-muted px-3 py-2 rounded-lg"
              >
                {t('auth.signedOutIdle')}
              </p>
            )}
            {error && (
              <p className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-lg">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2 px-4 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? t('auth.loggingIn') : t('auth.login')}
            </button>
          </form>
        )}

        {!showPasswordForm && (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">{t('auth.ssoOnly')}</p>
            {error && (
              <p className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-lg mb-4">
                {error}
              </p>
            )}
          </>
        )}

        {redirectProviders.map((p, i) => (
          <a
            key={p.type}
            href={`/api/auth/oidc/login?provider=${encodeURIComponent(p.type)}`}
            onClick={() => markSsoPending()}
            className={`block w-full py-2 px-4 text-center text-sm font-medium rounded-lg border transition-colors ${
              showPasswordForm || i > 0
                ? 'mt-3 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700'
                : 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700'
            }`}
          >
            {t('auth.ssoWith', { provider: p.label })}
          </a>
        ))}

        {/* Own CA (ADR 0585): Whoever was warned here finds the way to teach the device
            to trust the instance. */}
        {eigeneCa && (
          <p className="mt-6 text-center text-xs">
            <a
              href={EINRICHTEN_PFAD}
              className="text-gray-500 underline hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
              data-testid="login-geraet-einrichten"
            >
              {t('auth.geraetEinrichten')}
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
