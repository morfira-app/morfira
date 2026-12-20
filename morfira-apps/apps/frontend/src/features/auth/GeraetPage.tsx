import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Delete, LogOut, Lock } from 'lucide-react';

import { AuthRequestError, useAuthStore } from '../../stores/auth-store.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { authErrorText } from './auth-error-text.js';
import { PIN_LAENGE, pinTaste } from './geraet-pin.js';

/** A tile of the selection, as `GET /api/auth/geraet/personen` delivers it (ADR 0328). */
interface GeraetPerson {
  id: number;
  displayName: string;
  hasPin: boolean;
  pinBlocked: boolean;
}

/** The people of this device — with the device token, bypassing the `api` client (which carries the person). */
async function ladePersonen(token: string): Promise<GeraetPerson[]> {
  const res = await fetch('/api/auth/geraet/personen', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    throw new AuthRequestError(err.code ?? 'HTTP_ERROR', err.message ?? 'failed', res.status);
  }
  return ((await res.json()) as { data: GeraetPerson[] }).data;
}

const kachelCls =
  'flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl border border-edge bg-surface p-4 text-center shadow-sm transition-colors hover:border-blue-400 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-blue-950/30';
const tasteCls =
  'flex h-16 items-center justify-center rounded-2xl border border-edge bg-surface text-2xl font-medium text-content shadow-sm active:bg-surface-muted disabled:opacity-40';

function Initialen({ name }: { name: string }) {
  const kurz = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 text-lg font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
      {kurz || '?'}
    </span>
  );
}

/**
 * The person selection of a shared device (ADR 0328): tap a tile,
 * enter the PIN, work. Built for gloves — large areas, a digit pad instead of a
 * keyboard (a hardware keyboard works anyway).
 *
 * If the PIN is locked on this device (five failed attempts), the page asks for the person's **password**:
 * With it they release the PIN again and are signed in right away — without waiting for
 * the administration.
 */
export default function GeraetPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const device = useAuthStore((s) => s.device);
  const selectPerson = useAuthStore((s) => s.selectPerson);
  const logoutDevice = useAuthStore((s) => s.logoutDevice);

  const [gewaehlt, setGewaehlt] = useState<GeraetPerson | null>(null);
  const [pin, setPin] = useState('');
  const [passwort, setPasswort] = useState('');
  const [entsperren, setEntsperren] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const personen = useQuery({
    queryKey: ['geraet-personen', device?.login],
    queryFn: () => ladePersonen(device!.token),
    enabled: !!device,
    retry: false,
  });
  useEffect(() => {
    // The device was locked or signed out — back to sign-in.
    if (personen.error instanceof AuthRequestError && personen.error.status === 401) {
      void logoutDevice();
    }
  }, [personen.error, logoutDevice]);

  const zurueck = () => {
    setGewaehlt(null);
    setPin('');
    setPasswort('');
    setEntsperren(false);
    setFehler(null);
  };

  const anmelden = useCallback(
    async (geheimnis: { pin: string } | { password: string }) => {
      if (!gewaehlt) return;
      setLaeuft(true);
      setFehler(null);
      try {
        await selectPerson(gewaehlt.id, geheimnis);
        await navigate({ to: '/' });
      } catch (err) {
        setPin('');
        if (err instanceof AuthRequestError && err.code === 'PIN_BLOCKED') setEntsperren(true);
        setFehler(authErrorText(err, t, 'pin'));
      } finally {
        setLaeuft(false);
      }
    },
    [gewaehlt, selectPerson, navigate, t]
  );

  // Digits from a hardware keyboard too — only in the PIN field, not for the password.
  useEffect(() => {
    if (!gewaehlt || entsperren) return;
    const onKey = (e: KeyboardEvent) => {
      const neu = pinTaste(pin, e.key);
      if (neu === 'absenden') {
        if (pin.length >= PIN_LAENGE.min) void anmelden({ pin });
      } else if (neu !== null) {
        setPin(neu);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gewaehlt, entsperren, pin, anmelden]);

  const askLogoutDevice = async () => {
    const ok = await confirm({
      title: t('geraet.logoutDevice'),
      text: t('geraet.logoutDeviceConfirm'),
      confirmLabel: t('geraet.logoutDevice'),
    });
    if (ok) await logoutDevice();
  };

  if (!device) return null;

  return (
    <div className="flex min-h-screen flex-col bg-surface-muted">
      <header className="flex items-center justify-between gap-3 border-b border-edge bg-surface px-4 py-3">
        <span className="text-sm text-content-muted">
          {t('geraet.deviceLabel', { name: device.displayName })}
        </span>
        <button
          type="button"
          onClick={() => void askLogoutDevice()}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-content-muted hover:bg-surface-muted"
          data-testid="geraet-abmelden"
        >
          <LogOut className="h-3.5 w-3.5" />
          {t('geraet.logoutDevice')}
        </button>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
        {!gewaehlt ? (
          <>
            <h1 className="text-center text-2xl font-semibold text-content-strong">
              {t('geraet.title')}
            </h1>
            {personen.isLoading ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-28 animate-pulse rounded-2xl bg-surface" />
                ))}
              </div>
            ) : personen.error ? (
              <p role="alert" className="text-center text-sm text-red-600 dark:text-red-400">
                {authErrorText(personen.error, t, 'login')}
              </p>
            ) : (personen.data ?? []).length === 0 ? (
              <p className="text-center text-sm text-content-muted">{t('geraet.noPersons')}</p>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {(personen.data ?? []).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!p.hasPin && !p.pinBlocked}
                    onClick={() => {
                      setGewaehlt(p);
                      setEntsperren(p.pinBlocked);
                      setFehler(p.pinBlocked ? t('auth.errors.pinBlocked') : null);
                    }}
                    className={kachelCls}
                    data-testid={`geraet-person-${p.id}`}
                  >
                    <Initialen name={p.displayName} />
                    <span className="text-base font-medium text-content">{p.displayName}</span>
                    {p.pinBlocked ? (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
                        <Lock className="h-3 w-3" />
                        {t('geraet.pinBlocked')}
                      </span>
                    ) : !p.hasPin ? (
                      <span className="text-xs text-content-faint">{t('geraet.noPin')}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="mx-auto flex w-full max-w-xs flex-col gap-5">
            <button
              type="button"
              onClick={zurueck}
              className="inline-flex items-center gap-1 self-start text-sm text-content-muted hover:text-content"
            >
              <ArrowLeft className="h-4 w-4" />
              {t('geraet.back')}
            </button>
            <div className="flex flex-col items-center gap-2">
              <Initialen name={gewaehlt.displayName} />
              <span className="text-lg font-semibold text-content-strong">
                {gewaehlt.displayName}
              </span>
            </div>

            {fehler && (
              <p role="alert" className="text-center text-sm text-red-600 dark:text-red-400">
                {fehler}
              </p>
            )}

            {entsperren ? (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  if (passwort) void anmelden({ password: passwort });
                }}
              >
                <p className="text-sm text-content-muted">{t('geraet.unlockIntro')}</p>
                <label className="text-sm font-medium text-content-strong">
                  {t('geraet.password')}
                  <input
                    type="password"
                    value={passwort}
                    onChange={(e) => setPasswort(e.target.value)}
                    autoComplete="current-password"
                    autoFocus
                    className="mt-1 w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-base font-normal text-content focus:outline-none focus:ring-2 focus:ring-blue-500"
                    data-testid="geraet-passwort"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!passwort || laeuft}
                  className="rounded-xl bg-blue-600 px-4 py-3 text-base font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {t('geraet.unlock')}
                </button>
              </form>
            ) : (
              <>
                <div
                  className="flex justify-center gap-3"
                  aria-label={t('geraet.enterPin')}
                  data-testid="geraet-pin-punkte"
                >
                  {Array.from({ length: Math.max(PIN_LAENGE.min, pin.length) }).map((_, i) => (
                    <span
                      key={i}
                      className={`h-4 w-4 rounded-full ${i < pin.length ? 'bg-blue-600' : 'border-2 border-edge-strong'}`}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((z) => (
                    <button
                      key={z}
                      type="button"
                      disabled={laeuft || pin.length >= PIN_LAENGE.max}
                      onClick={() => setPin((p) => pinTaste(p, z) as string)}
                      className={tasteCls}
                      data-testid={`geraet-taste-${z}`}
                    >
                      {z}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={laeuft || !pin}
                    onClick={() => setPin((p) => p.slice(0, -1))}
                    aria-label={t('geraet.deleteDigit')}
                    className={tasteCls}
                  >
                    <Delete className="h-6 w-6" />
                  </button>
                  <button
                    type="button"
                    disabled={laeuft || pin.length >= PIN_LAENGE.max}
                    onClick={() => setPin((p) => pinTaste(p, '0') as string)}
                    className={tasteCls}
                    data-testid="geraet-taste-0"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    disabled={laeuft || pin.length < PIN_LAENGE.min}
                    onClick={() => void anmelden({ pin })}
                    className="flex h-16 items-center justify-center rounded-2xl bg-blue-600 text-base font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                    data-testid="geraet-ok"
                  >
                    {t('geraet.ok')}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
