import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { viewCellText, type ViewSpec } from '../../markdown-editor/view-block.js';

/**
 * Live data from an app in a note (ADR 0520): the rows of a **released view**
 * (the assistant's view register, ADR 0099), read with the permissions of the human who is
 * currently looking at the note — two readers of the same note can thus see different things, as on the app's
 * page too. The note stores only the reference to the view, never the data.
 *
 * Stands in a React tree of its own (the editor is not React): hence fetching without a query client.
 */

interface Zeilen {
  view: string;
  page: { slug: string; title?: string };
  total: number;
  rows: Array<Record<string, unknown>>;
  truncated: boolean;
}
interface Ansicht {
  key: string;
  purpose: string;
}
interface App {
  id: number;
  slug: string;
}

let appsLauf: Promise<App[]> | null = null;
/** The apps the human may open — fetched once per session. */
function apps(): Promise<App[]> {
  appsLauf ??= api
    .get<{ data: App[] }>('/api/apps')
    .then((r) => r.data)
    .catch(() => {
      appsLauf = null;
      return [];
    });
  return appsLauf;
}

type Zustand =
  | { art: 'laedt' }
  | { art: 'da'; daten: Zeilen; app: App }
  | { art: 'waehlen'; ansichten: Ansicht[]; app: App }
  | { art: 'fehler'; grund: 'app' | 'ansicht' | 'recht' | 'sonst' };

interface Props {
  /** The app the notebook stands in — applies if the block names none. */
  appId: number;
  spec: ViewSpec;
  /** Writes the chosen view into the block (only when writing). */
  onPick?: (view: string) => void;
}

export default function NotebookViewEmbed({ appId, spec, onPick }: Props) {
  const { t } = useTranslation();
  const [zustand, setZustand] = useState<Zustand>({ art: 'laedt' });
  const felder = spec.fields.join(',');
  const sortierung = spec.sort ? `${spec.sort.field} ${spec.sort.dir}` : '';

  useEffect(() => {
    let aktiv = true;
    setZustand({ art: 'laedt' });
    void (async () => {
      const alle = await apps();
      const app = spec.app
        ? alle.find((a) => a.slug.toLowerCase() === spec.app.toLowerCase())
        : (alle.find((a) => a.id === appId) ?? { id: appId, slug: '' });
      if (!app) {
        if (aktiv) setZustand({ art: 'fehler', grund: 'app' });
        return;
      }
      try {
        if (!spec.view) {
          // No view named yet: show which ones this app releases.
          const res = await api.get<{ data: Ansicht[] }>(`/api/apps/${app.id}/assistant/views`);
          if (aktiv) setZustand({ art: 'waehlen', ansichten: res.data, app });
          return;
        }
        const [feld, richtung] = sortierung.split(' ');
        const res = await api.post<{ data: Zeilen }>(`/api/apps/${app.id}/assistant/views/rows`, {
          view: spec.view,
          ...(spec.rows ? { limit: spec.rows } : {}),
          ...(feld ? { sort: { field: feld, dir: richtung === 'desc' ? 'desc' : 'asc' } } : {}),
        });
        if (aktiv) setZustand({ art: 'da', daten: res.data, app });
      } catch (err) {
        const status = (err as { status?: number } | null)?.status;
        if (aktiv) {
          setZustand({
            art: 'fehler',
            grund: status === 404 ? 'ansicht' : status === 403 ? 'recht' : 'sonst',
          });
        }
      }
    })();
    return () => {
      aktiv = false;
    };
    // `felder` (fields) changes only the display, not the fetch.
  }, [appId, spec.app, spec.view, spec.rows, sortierung]);

  const rahmen = 'bg-surface text-content';
  if (zustand.art === 'laedt') {
    return <div className={`${rahmen} px-3 py-2 text-xs text-content-muted`}>…</div>;
  }
  if (zustand.art === 'fehler') {
    return (
      <div className={`${rahmen} px-3 py-2 text-xs text-content-muted`} role="note">
        {t(`notebook.viewError.${zustand.grund}`, { view: spec.view, app: spec.app })}
      </div>
    );
  }
  if (zustand.art === 'waehlen') {
    return (
      <div className={`${rahmen} px-3 py-2 text-xs`} data-testid="notebook-view-pick">
        <p className="mb-1 text-content-muted">
          {zustand.ansichten.length ? t('notebook.viewPick') : t('notebook.viewNone')}
        </p>
        <ul className="space-y-0.5">
          {zustand.ansichten.map((a) => (
            <li key={a.key}>
              <button
                type="button"
                disabled={!onPick}
                className="w-full rounded px-1 py-0.5 text-left hover:bg-surface-muted disabled:cursor-default"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick?.(a.key);
                }}
              >
                <span className="font-mono text-content">{a.key}</span>
                {a.purpose && <span className="text-content-muted"> — {a.purpose}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const { daten, app } = zustand;
  const spalten = felder ? felder.split(',') : Object.keys(daten.rows[0] ?? {});
  return (
    <div className={rahmen} data-testid="notebook-view">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="bg-surface-muted">
              {spalten.map((s) => (
                <th key={s} className="border-b border-edge px-2 py-1 font-semibold">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {daten.rows.map((zeile, i) => (
              <tr key={i} className="border-b border-edge last:border-b-0">
                {spalten.map((s) => (
                  <td key={s} className="px-2 py-1 align-top">
                    {viewCellText(zeile[s])}
                  </td>
                ))}
              </tr>
            ))}
            {daten.rows.length === 0 && (
              <tr>
                <td colSpan={Math.max(1, spalten.length)} className="px-2 py-2 text-content-muted">
                  {t('notebook.viewEmpty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 border-t border-edge px-2 py-1 text-[11px] text-content-muted">
        <span>
          {t('notebook.viewCount', { shown: daten.rows.length, count: daten.total })}
        </span>
        <span className="font-mono">{daten.view}</span>
        {app.slug && (
          <a
            className="ml-auto text-accent hover:underline"
            href={`/${encodeURIComponent(app.slug)}/${encodeURIComponent(daten.page.slug)}`}
          >
            {t('notebook.viewOpen', { page: daten.page.title ?? daten.page.slug })}
          </a>
        )}
      </div>
    </div>
  );
}
