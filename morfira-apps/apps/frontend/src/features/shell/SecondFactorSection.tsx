import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { AuthRequestError, useAuthStore } from '../../stores/auth-store.js';
import { authErrorText } from '../auth/auth-error-text.js';
import { QrBild } from '../shared/QrBild.js';

/**
 * The second factor of one's own local account (ADR 0616): see whether one is in force, set one up
 * with an authenticator app, remove it again.
 *
 * Setting up has two steps on purpose: the secret is shown (as a QR code and as text), and only a
 * code from the app switches the factor on — someone who scans nothing stays signed in as before.
 * Removing needs a current code as well: a session left open must not be enough to take it away.
 *
 * The two calls that carry a code go past the `api` client: a wrong code is answered with 401, and
 * the client would take that for an ended session and sign the person out (as with the password
 * change, ADR 0280).
 */
const STATUS_KEY = ['auth-totp-status'] as const;

async function mitCode(method: 'POST' | 'DELETE', pfad: string, code: string): Promise<void> {
  const token = useAuthStore.getState().token;
  const response = await fetch(pfad, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` },
    body: JSON.stringify({ code }),
  });
  if (response.ok) return;
  const err = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
  throw new AuthRequestError(
    err.code ?? 'HTTP_ERROR',
    err.message ?? 'Request failed',
    response.status
  );
}

type Schritt =
  | { art: 'ruhe' }
  | { art: 'einrichten'; secret: string; otpauth: string }
  | { art: 'entfernen' };

export default function SecondFactorSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: aktiv } = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api.get<{ data: { active: boolean } }>('/api/auth/totp/status'),
    select: (r) => r.data.active,
  });
  const [schritt, setSchritt] = useState<Schritt>({ art: 'ruhe' });
  const [code, setCode] = useState('');
  const [fehler, setFehler] = useState('');
  const [meldung, setMeldung] = useState('');
  const [laeuft, setLaeuft] = useState(false);

  const zurueck = () => {
    setSchritt({ art: 'ruhe' });
    setCode('');
    setFehler('');
  };

  const beginnen = async () => {
    setFehler('');
    setMeldung('');
    setLaeuft(true);
    try {
      const r = await api.post<{ data: { secret: string; otpauth: string } }>(
        '/api/auth/totp/setup',
        {}
      );
      setSchritt({ art: 'einrichten', ...r.data });
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    } finally {
      setLaeuft(false);
    }
  };

  const absenden = async (e: FormEvent) => {
    e.preventDefault();
    setFehler('');
    setLaeuft(true);
    try {
      if (schritt.art === 'einrichten') {
        await mitCode('POST', '/api/auth/totp/confirm', code);
        setMeldung(t('userMenu.secondFactor.switchedOn'));
      } else {
        await mitCode('DELETE', '/api/auth/totp', code);
        setMeldung(t('userMenu.secondFactor.removed'));
      }
      zurueck();
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    } catch (err) {
      setFehler(authErrorText(err, t, 'login'));
      setCode('');
    } finally {
      setLaeuft(false);
    }
  };

  const knopf =
    'inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700';

  return (
    <div
      className="mt-6 border-t border-gray-200 pt-5 dark:border-gray-700"
      data-testid="user-second-factor-section"
    >
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
        {t('userMenu.secondFactor.title')}
      </p>

      {meldung && (
        <p
          role="status"
          className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950/40 dark:text-green-300"
        >
          {meldung}
        </p>
      )}

      {schritt.art === 'ruhe' && (
        <>
          <p
            className="mb-3 text-sm text-gray-500 dark:text-gray-400"
            data-testid="user-second-factor-state"
          >
            {aktiv ? t('userMenu.secondFactor.on') : t('userMenu.secondFactor.off')}
          </p>
          {aktiv ? (
            <button
              type="button"
              data-testid="user-second-factor-remove"
              onClick={() => {
                setMeldung('');
                setSchritt({ art: 'entfernen' });
              }}
              className={knopf}
            >
              {t('userMenu.secondFactor.remove')}
            </button>
          ) : (
            <button
              type="button"
              data-testid="user-second-factor-setup"
              disabled={laeuft || aktiv === undefined}
              onClick={() => void beginnen()}
              className={knopf}
            >
              <ShieldCheck className="h-4 w-4" />
              {t('userMenu.secondFactor.setUp')}
            </button>
          )}
        </>
      )}

      {schritt.art !== 'ruhe' && (
        <form onSubmit={absenden} className="space-y-3">
          {schritt.art === 'einrichten' ? (
            <>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('userMenu.secondFactor.scan')}
              </p>
              {/* The label names the picture, not its content: the address carries the secret. */}
              <QrBild
                wert={schritt.otpauth}
                beschriftung={t('userMenu.secondFactor.qrLabel')}
                testId="user-second-factor-qr"
              />
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('userMenu.secondFactor.manual')}{' '}
                <code
                  className="select-all break-all font-mono text-gray-700 dark:text-gray-200"
                  data-testid="user-second-factor-secret"
                >
                  {schritt.secret}
                </code>
              </p>
            </>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('userMenu.secondFactor.removeIntro')}
            </p>
          )}
          <div>
            <label
              htmlFor="second-factor-code"
              className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300"
            >
              {t('auth.totp.code')}
            </label>
            <input
              id="second-factor-code"
              data-testid="user-second-factor-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-sm tracking-widest focus:border-transparent focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600"
            />
          </div>
          {fehler && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-400">
              {fehler}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              data-testid="user-second-factor-confirm"
              disabled={laeuft || code.length !== 6}
              className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {schritt.art === 'einrichten'
                ? t('userMenu.secondFactor.switchOn')
                : t('userMenu.secondFactor.remove')}
            </button>
            <button type="button" onClick={zurueck} className={knopf}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}

      {schritt.art === 'ruhe' && fehler && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-400">
          {fehler}
        </p>
      )}
    </div>
  );
}
