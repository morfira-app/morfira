import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectorOperation } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import BeschreibungLaden from './BeschreibungLaden.js';
import { useBeschreibung, type Beschreibung } from './use-beschreibung.js';
import { opInputCls, opLabelCls, opMonoCls } from './styles.js';

export { grundVon } from './use-beschreibung.js';

interface Treffer {
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  deprecated?: boolean;
}
interface Luecke {
  code: string;
  teile?: Record<string, string | number>;
}
interface Vorschlag {
  operation: Record<string, unknown>;
  valid: boolean;
  issues: Array<{ field: string; code: string; params: Record<string, unknown>; message: string }>;
  gaps: Luecke[];
}

const schluesselVon = (x: Treffer) => `${x.method} ${x.path}`;

/**
 * “Aus API-Beschreibung übernehmen” (import from API description) (ADR 0444): URL, file or text → the
 * **server** reads the description and keeps an index → search → view hits or tick several → accept.
 * The index stays until the admin closes it (acceptance A-M6): several operations one after another
 * or all at once. An index the server no longer has disappears here with an honest message.
 * Saving only happens with the connector; the effect (`effect`) is a suggestion derived from the method.
 */
export default function OperationImport({
  connectorId,
  baseUrl,
  beschreibung: vonAussen,
  onUebernehmen,
  onMehrere,
}: {
  connectorId?: number | undefined;
  /** Base URL of the connector (even unsaved) — the suggestion is attached to it (A-M5). */
  baseUrl?: string | undefined;
  /** An index that the connector form has already loaded (A-M4); otherwise its own. */
  beschreibung?: Beschreibung | undefined;
  /** One operation into the form (to review and accept). */
  onUebernehmen: (operation: ConnectorOperation) => void;
  /** Several valid operations at once onto the list. */
  onMehrere?: ((operations: ConnectorOperation[]) => void) | undefined;
}) {
  const { t } = useTranslation();
  const eigene = useBeschreibung();
  const b = vonAussen ?? eigene;
  const [offen, setOffen] = useState(false);
  const [suche, setSuche] = useState('');
  const [praefix, setPraefix] = useState('');
  const [treffer, setTreffer] = useState<Treffer[] | null>(null);
  // The selection survives a new search (acceptance: ticking across several searches) — only a different
  // index clears it, because its hits belong to that index.
  const [gewaehlt, setGewaehlt] = useState<Map<string, Treffer>>(new Map());
  const [vorschlag, setVorschlag] = useState<Vorschlag | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ ok: number; ungueltig: string[] } | null>(null);

  const index = b.index;
  const indexId = index?.id ?? null;
  useEffect(() => {
    setGewaehlt(new Map());
  }, [indexId]);
  // If the index is gone (expired, closed), there are no hits either — nothing dead to click on.
  const sichtbareTreffer = index ? treffer : null;

  const mit = async (f: () => Promise<void>) => {
    setLaeuft(true);
    try {
      await f();
    } catch (err) {
      b.melde(err);
      setTreffer(null);
      setVorschlag(null);
    } finally {
      setLaeuft(false);
    }
  };

  const suchen = () =>
    mit(async () => {
      if (!index) return;
      const r = await api.post<{ data: { treffer: Treffer[] } }>(
        `/api/admin/openapi-index/${index.id}/search`,
        { q: suche, ...(praefix.trim() ? { prefix: praefix.trim() } : {}) }
      );
      setTreffer(r.data.treffer);
      setVorschlag(null);
      setErgebnis(null);
    });

  const vorschlagHolen = async (x: Treffer): Promise<Vorschlag> => {
    const r = await api.post<{ data: Vorschlag }>(
      `/api/admin/openapi-index/${index!.id}/proposal`,
      { method: x.method, path: x.path, ...(baseUrl ? { baseUrl } : {}) }
    );
    return r.data;
  };

  const ansehen = (x: Treffer) =>
    mit(async () => {
      setVorschlag(await vorschlagHolen(x));
    });

  const mehrereUebernehmen = () =>
    mit(async () => {
      const auswahl = index ? [...gewaehlt.values()] : [];
      const gueltig: ConnectorOperation[] = [];
      const ungueltig: string[] = [];
      for (const x of auswahl) {
        const v = await vorschlagHolen(x);
        if (v.valid) gueltig.push(v.operation as unknown as ConnectorOperation);
        else ungueltig.push(schluesselVon(x));
      }
      if (gueltig.length > 0) onMehrere?.(gueltig);
      setErgebnis({ ok: gueltig.length, ungueltig });
      setGewaehlt(new Map());
    });

  if (!offen) {
    return (
      <button
        type="button"
        onClick={() => setOffen(true)}
        className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
        data-testid="op-import-open"
      >
        {t('connectorOps.import.open')}
      </button>
    );
  }

  const params = Array.isArray(vorschlag?.operation['params'])
    ? (vorschlag!.operation['params'] as Array<Record<string, unknown>>)
    : [];
  const felder = Array.isArray(vorschlag?.operation['fields'])
    ? (vorschlag!.operation['fields'] as string[])
    : [];

  return (
    <div className="rounded-lg border border-edge-strong p-2 space-y-2" data-testid="op-import">
      <p className="text-xs text-content-faint">{t('connectorOps.import.hint')}</p>
      {index ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-content-muted" data-testid="op-import-kopf">
            {t('connectorOps.import.loaded', {
              title: index.kopf.title ?? index.quelle,
              count: index.kopf.operationen,
            })}
          </p>
          <button
            type="button"
            onClick={() => {
              b.schliessen();
              setTreffer(null);
              setVorschlag(null);
            }}
            className="text-xs text-content-muted hover:underline shrink-0"
          >
            {t('connectorOps.import.other')}
          </button>
        </div>
      ) : (
        <BeschreibungLaden beschreibung={b} connectorId={connectorId} />
      )}
      {index && b.fehler ? (
        <p className="text-xs text-red-600 dark:text-red-400" role="alert">
          {t(`connectorOps.import.reason.${b.fehler}`, {
            defaultValue: t('connectorOps.import.reason.unknown'),
          })}
        </p>
      ) : null}

      {index ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
            <div className="sm:col-span-2">
              <label className={opLabelCls}>{t('connectorOps.import.search')}</label>
              <input
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void suchen();
                }}
                placeholder="create issue"
                className={opInputCls}
              />
            </div>
            <div>
              <label className={opLabelCls}>{t('connectorOps.import.prefix')}</label>
              <input
                value={praefix}
                onChange={(e) => setPraefix(e.target.value)}
                placeholder="/users/{user-id}/"
                className={opMonoCls}
              />
            </div>
          </div>
          <p className="text-xs text-content-faint">{t('connectorOps.import.searchHint')}</p>
          <button
            type="button"
            onClick={() => void suchen()}
            disabled={laeuft}
            className="px-2 py-1 text-xs border border-edge-strong rounded hover:bg-surface-muted disabled:opacity-50"
          >
            {t('connectorOps.import.searchButton')}
          </button>
        </>
      ) : null}
      {laeuft ? <p className="text-xs text-content-faint">{t('common.loading')}</p> : null}

      {sichtbareTreffer !== null ? (
        sichtbareTreffer.length === 0 ? (
          <p className="text-xs text-content-muted">{t('connectorOps.import.noHits')}</p>
        ) : (
          <>
            <ul className="space-y-1 max-h-60 overflow-auto" data-testid="op-import-treffer">
              {sichtbareTreffer.map((x) => (
                <li key={schluesselVon(x)} className="flex items-start gap-1.5">
                  <input
                    type="checkbox"
                    checked={gewaehlt.has(schluesselVon(x))}
                    onChange={(e) => {
                      const n = new Map(gewaehlt);
                      if (e.target.checked) n.set(schluesselVon(x), x);
                      else n.delete(schluesselVon(x));
                      setGewaehlt(n);
                    }}
                    aria-label={t('connectorOps.import.choose', { op: schluesselVon(x) })}
                    className="mt-1"
                  />
                  <button
                    type="button"
                    onClick={() => void ansehen(x)}
                    className="flex-1 text-left text-xs rounded px-1 py-0.5 hover:bg-surface-muted"
                  >
                    <span className="font-mono text-content">
                      {x.method} {x.path}
                    </span>
                    {x.summary ? <span className="text-content-muted"> — {x.summary}</span> : null}
                    {x.operationId ? (
                      <span className="text-content-faint"> ({x.operationId})</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
            {onMehrere ? (
              <button
                type="button"
                onClick={() => void mehrereUebernehmen()}
                disabled={laeuft || gewaehlt.size === 0}
                className="px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                data-testid="op-import-mehrere"
              >
                {t('connectorOps.import.takeSelected', { count: gewaehlt.size })}
              </button>
            ) : null}
          </>
        )
      ) : null}
      {ergebnis ? (
        <p className="text-xs text-content-muted" data-testid="op-import-ergebnis">
          {t('connectorOps.import.takenMany', { count: ergebnis.ok })}
          {ergebnis.ungueltig.length > 0
            ? ` ${t('connectorOps.import.invalidMany', { list: ergebnis.ungueltig.join(', ') })}`
            : ''}
        </p>
      ) : null}

      {vorschlag ? (
        <div className="rounded border border-edge p-2 space-y-1" data-testid="op-import-vorschlag">
          <p className="text-xs text-content">
            <span className="font-medium">{String(vorschlag.operation['label'] ?? '')}</span>{' '}
            <span className="font-mono text-content-muted">
              {String(vorschlag.operation['method'])} {String(vorschlag.operation['path'])}
            </span>
          </p>
          {params.length > 0 ? (
            <p className="text-xs text-content-muted">
              {t('connectorOps.import.previewParams')}:{' '}
              <span className="font-mono">
                {params
                  .map(
                    (p) =>
                      `${String(p['key'])} (${String(p['in'])}, ${String(p['type'])}${p['required'] ? ', *' : ''})`
                  )
                  .join(', ')}
              </span>
            </p>
          ) : null}
          {felder.length > 0 ? (
            <p className="text-xs text-content-muted">
              {t('connectorOps.import.previewFields')}:{' '}
              <span className="font-mono">{felder.join(', ')}</span>
            </p>
          ) : null}
          <ul className="text-xs text-amber-700 dark:text-amber-400 list-disc pl-4">
            {vorschlag.gaps.map((g, i) => (
              <li key={`${g.code}:${i}`}>
                {t(`connectorOps.import.gap.${g.code}`, {
                  ...(g.teile ?? {}),
                  ...(g.code === 'effectProposed' && g.teile?.['effect']
                    ? {
                        effect: t(`actions.step.connectorCall.effect.${String(g.teile['effect'])}`),
                      }
                    : {}),
                })}
              </li>
            ))}
          </ul>
          {!vorschlag.valid ? (
            <p className="text-xs text-red-600 dark:text-red-400">
              {t('connectorOps.import.invalid', { count: vorschlag.issues.length })}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              onUebernehmen(vorschlag.operation as unknown as ConnectorOperation);
              setVorschlag(null);
            }}
            className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
            data-testid="op-import-uebernehmen"
          >
            {t('connectorOps.import.take')}
          </button>
        </div>
      ) : null}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setOffen(false)}
          className="px-3 py-1 text-xs text-content-muted hover:bg-surface-muted rounded"
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );
}
