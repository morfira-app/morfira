import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Search } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import AdminPageShell from '../AdminPageShell.js';

/**
 * “Where is data about this person?” — across all apps (ADR 0617).
 *
 * The answer names **places, not contents**: per app and table the keys of the records whose text
 * contains the search term, and per fixed place (account, roles, logs, the assistant's data) how
 * many rows carry the login name. The admin reads the records in the app itself. The page says what
 * the answer cannot know — a text search is no proof that nothing else exists.
 */
interface Tabelle {
  collection: string;
  anzahl: number;
  mehr: boolean;
  schluessel: string[];
}
interface Auskunft {
  begriff: string | null;
  login: string | null;
  apps: Array<{ appId: number; name: string; slug: string; tabellen: Tabelle[] }>;
  orte: Array<{ ort: string; anzahl: number }>;
  nichtGelesen: string[];
  erstelltAm: string;
}

const MIN = 3;
const inputCls =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';

function pfad(begriff: string, login: string, download = false): string {
  const p = new URLSearchParams();
  if (begriff) p.set('q', begriff);
  if (login) p.set('login', login);
  if (download) p.set('download', '1');
  return `/api/admin/personen-auskunft?${p.toString()}`;
}

export default function AdminPersonAuskunft() {
  const { t } = useTranslation();
  const [begriff, setBegriff] = useState('');
  const [login, setLogin] = useState('');
  const [auskunft, setAuskunft] = useState<Auskunft | null>(null);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);

  const b = begriff.trim();
  const l = login.trim();
  const bereit = (b.length >= MIN || (b.length === 0 && l.length > 0)) && !laeuft;

  const suchen = async (e: FormEvent) => {
    e.preventDefault();
    if (!bereit) return;
    setFehler('');
    setLaeuft(true);
    try {
      setAuskunft((await api.get<{ data: Auskunft }>(pfad(b, l))).data);
    } catch (err) {
      setAuskunft(null);
      setFehler(apiErrorLine(err, t));
    } finally {
      setLaeuft(false);
    }
  };

  /** The same request again, marked as a download in the audit log — and saved as a file. */
  const herunterladen = async () => {
    if (!auskunft) return;
    setFehler('');
    try {
      const frisch = (
        await api.get<{ data: Auskunft }>(pfad(auskunft.begriff ?? '', auskunft.login ?? '', true))
      ).data;
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(frisch, null, 2)], { type: 'application/json' })
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'personen-auskunft.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    }
  };

  const leer = auskunft && auskunft.apps.length === 0 && auskunft.orte.length === 0;

  return (
    <AdminPageShell scope="instance" intro={t('personAuskunft.intro')}>
      <form onSubmit={suchen} className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="auskunft-begriff"
            className="mb-1 block text-sm font-medium text-content-strong"
          >
            {t('personAuskunft.term')}
          </label>
          <input
            id="auskunft-begriff"
            data-testid="auskunft-begriff"
            value={begriff}
            onChange={(e) => setBegriff(e.target.value)}
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-content-faint">{t('personAuskunft.termHint')}</p>
        </div>
        <div>
          <label
            htmlFor="auskunft-login"
            className="mb-1 block text-sm font-medium text-content-strong"
          >
            {t('personAuskunft.login')}
          </label>
          <input
            id="auskunft-login"
            data-testid="auskunft-login"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            autoComplete="off"
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-content-faint">{t('personAuskunft.loginHint')}</p>
        </div>
        <div className="sm:col-span-2">
          <button
            type="submit"
            data-testid="auskunft-suchen"
            disabled={!bereit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Search className="h-4 w-4" />
            {laeuft ? t('personAuskunft.searching') : t('personAuskunft.search')}
          </button>
        </div>
      </form>

      {fehler && (
        <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}

      {auskunft && (
        <div className="mt-6 max-w-3xl space-y-5" data-testid="auskunft-ergebnis">
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-content-muted">
            {t('personAuskunft.limits')}
          </p>

          {leer && (
            <p className="text-sm text-content-muted" data-testid="auskunft-leer">
              {t('personAuskunft.nothing')}
            </p>
          )}

          {auskunft.apps.map((app) => (
            <section key={app.appId} data-testid={`auskunft-app-${app.slug}`}>
              <h3 className="mb-1 text-sm font-semibold text-content-strong">{app.name}</h3>
              <ul className="space-y-1">
                {app.tabellen.map((tab) => (
                  <li key={tab.collection} className="rounded border border-edge p-2 text-xs">
                    <span className="font-mono text-content">{tab.collection}</span>{' '}
                    <span className="text-content-muted">
                      {t(tab.mehr ? 'personAuskunft.recordsMore' : 'personAuskunft.records', {
                        count: tab.anzahl,
                      })}
                    </span>
                    <p className="mt-1 break-all font-mono text-content-subtle">
                      {tab.schluessel.join(', ')}
                      {tab.anzahl > tab.schluessel.length ? ' …' : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {auskunft.orte.length > 0 && (
            <section data-testid="auskunft-orte">
              <h3 className="mb-1 text-sm font-semibold text-content-strong">
                {t('personAuskunft.placesTitle', { login: auskunft.login })}
              </h3>
              <ul className="divide-y divide-edge rounded border border-edge text-sm">
                {auskunft.orte.map((o) => (
                  <li key={o.ort} className="flex justify-between px-3 py-1.5">
                    <span className="text-content">{t(`personAuskunft.place.${o.ort}`)}</span>
                    <span className="tabular-nums text-content-muted">{o.anzahl}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {auskunft.nichtGelesen.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="auskunft-luecke">
              {t('personAuskunft.notRead', { apps: auskunft.nichtGelesen.join(', ') })}
            </p>
          )}

          {!leer && (
            <button
              type="button"
              data-testid="auskunft-download"
              onClick={() => void herunterladen()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-sm text-content hover:bg-surface-muted"
            >
              <Download className="h-4 w-4" />
              {t('personAuskunft.download')}
            </button>
          )}
        </div>
      )}
    </AdminPageShell>
  );
}
