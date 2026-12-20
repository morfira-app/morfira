import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

/** A call of a connector operation, as the log keeps it (ADR 0446) — names and numbers. */
export interface AufrufZeile {
  id: string;
  zeit: string;
  appName: string | null;
  connector: string;
  operation: string;
  wirkung: string;
  methode: string | null;
  quelle: string;
  werkzeug: string | null;
  ausfuehrend: string | null;
  ausloeser: string | null;
  verantwortlich: string | null;
  status: number | null;
  ergebnis: 'ok' | 'fehler' | 'abgewiesen';
  fehlerArt: string | null;
  dauerMs: number;
  zeilen: number | null;
  anzahl: number;
  /** From an automation that an agent built or last changed (ADR 0448). */
  automatik?: AutomatikHerkunft[] | null;
}

/** Workflow or action as they stood at the moment of the call (ADR 0448 § 3). */
export interface AutomatikHerkunft {
  /** `ausloeser`: the action whose event started the workflow run. */
  art: 'workflow' | 'aktion' | 'ausloeser';
  id: number;
  name: string;
  agent: {
    ausfuehrend?: string;
    agent?: string;
    werkzeug?: string;
    aiRunId?: number | null;
    am?: string;
  } | null;
  eingeschaltet: { von?: string; am?: string; art?: string } | null;
}

/** Color of the effect — read calm, write and delete conspicuous. */
const WIRKUNG_CLS: Record<string, string> = {
  read: 'bg-surface-muted text-content-muted',
  write: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  delete: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

/** Error kinds whose translated sentence (`stepFail.*`) needs only connector, operation and status. */
const SATZ_AUS_STEPFAIL = new Set([
  'connector_status',
  'connector_token',
  'connector_not_connected',
  'connector_reconnect',
  'connector_not_read',
  'source_not_read',
  'source_post_unconfirmed',
]);

/**
 * The calls (ADR 0446) — shared by the “Aufsicht” (Oversight) page and the overview on the connector. From medium
 * width a table, narrow a list; `kompakt` (on the connector, in a table row) always the
 * list. Bundled data source fetches state their count; duration and rows are then totals.
 */
export default function AufrufTabelle({
  zeilen,
  mitConnector = true,
  kompakt = false,
  testId,
}: {
  zeilen: AufrufZeile[];
  /** On the connector itself its name already stands above. */
  mitConnector?: boolean;
  /** Always as a list — for narrow places. */
  kompakt?: boolean;
  testId?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const art = (a: string | null) =>
    t(`connectorAufrufe.art.${a ?? 'unbekannt'}`, { defaultValue: a ?? '—' });
  const wer = (z: AufrufZeile) =>
    [
      z.ausloeser,
      z.verantwortlich && z.verantwortlich !== z.ausloeser
        ? t('connectorAufrufe.imAuftrag', { name: z.verantwortlich })
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const woher = (z: AufrufZeile) =>
    [
      t(`connectorAufrufe.quelle.${z.quelle}`, { defaultValue: z.quelle }),
      z.werkzeug,
      z.appName,
      z.anzahl > 1 ? t('connectorAufrufe.gebuendelt', { count: z.anzahl }) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  // An automation that an agent built: who, when, and who switched it on (ADR 0448).
  const zeitpunkt = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString(locale) : '—');
  const herkunft = (z: AufrufZeile) =>
    (z.automatik ?? []).map((h) => {
      const was = t(`connectorAufrufe.automatik.${h.art}`, { name: h.name, id: h.id });
      const a = h.agent;
      const agent = a
        ? t(
            // Created or last changed — two cases, not “gebaut/geändert” (built/changed).
            a.werkzeug?.startsWith('create_')
              ? 'connectorAufrufe.automatik.gebaut'
              : 'connectorAufrufe.automatik.geaendert',
            {
              agent:
                a.ausfuehrend === 'mcp'
                  ? a.agent
                  : t('connectorAufrufe.automatik.bauAssistentVon', { name: a.agent }),
              am: zeitpunkt(a.am),
            }
          ) + (a.aiRunId ? ` (${t('connectorAufrufe.automatik.lauf', { id: a.aiRunId })})` : '')
        : null;
      const e = h.eingeschaltet;
      const ein = e
        ? t(`connectorAufrufe.automatik.eingeschaltet.${e.art ?? 'mensch'}`, {
            von: e.von,
            am: zeitpunkt(e.am),
          })
        : t('connectorAufrufe.automatik.eingeschaltetUnbekannt');
      return { key: `${h.art}-${h.id}`, text: [was, agent, ein].filter(Boolean).join(' · ') };
    });
  const herkunftZeilen = (z: AufrufZeile) =>
    herkunft(z).map((h) => (
      <span
        key={h.key}
        className="mt-0.5 block text-xs text-amber-800 dark:text-amber-300"
        data-testid="aufruf-automatik"
      >
        {h.text}
      </span>
    ));
  // The free path has no operation — and its path never appears in the log.
  const operation = (z: AufrufZeile) => z.operation || t('connectorAufrufe.freierPfadOperation');
  const aufruf = (z: AufrufZeile) =>
    mitConnector ? `${z.connector} · ${operation(z)}` : operation(z);
  const fehlerSatz = (z: AufrufZeile) =>
    !z.fehlerArt
      ? ''
      : SATZ_AUS_STEPFAIL.has(z.fehlerArt)
        ? t(`stepFail.${z.fehlerArt}`, {
            connector: z.connector,
            operation: operation(z),
            status: z.status ?? '',
          })
        : t(`connectorAufrufe.fehlerArt.${z.fehlerArt}`, {
            defaultValue: t('connectorAufrufe.fehlerArt.sonst', { art: z.fehlerArt }),
          });
  const wirkung = (z: AufrufZeile) => (
    <span
      className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs ${WIRKUNG_CLS[z.wirkung] ?? WIRKUNG_CLS['read']}`}
    >
      {t(`connectorAufrufe.wirkung.${z.wirkung}`, { defaultValue: z.wirkung })}
      {z.methode ? ` · ${z.methode}` : ''}
    </span>
  );
  const ergebnis = (z: AufrufZeile) =>
    z.ergebnis === 'ok' ? (
      <span className="text-emerald-700 dark:text-emerald-400">
        {t('connectorAufrufe.ok')}
        {z.status !== null ? ` · ${z.status}` : ''}
      </span>
    ) : (
      <span className="text-red-600 dark:text-red-400">
        {z.ergebnis === 'abgewiesen'
          ? t('connectorAufrufe.abgewiesen')
          : t('connectorAufrufe.fehler')}
        {z.status !== null ? ` · ${z.status}` : ''}
        {z.fehlerArt && (
          <span className="block text-xs text-content-muted" data-testid="aufruf-fehlersatz">
            {fehlerSatz(z)}
          </span>
        )}
      </span>
    );

  const liste = (
    <ul className="divide-y divide-edge text-sm" data-testid={kompakt ? testId : undefined}>
      {zeilen.map((z) => (
        <li key={z.id} className="py-2" data-testid="connector-aufruf">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="min-w-0 break-words font-medium text-content">{aufruf(z)}</span>
            {wirkung(z)}
          </div>
          <div className="mt-0.5 text-xs text-content-muted">
            {new Date(z.zeit).toLocaleString(locale)} · {art(z.ausfuehrend)}
            {wer(z) ? ` · ${wer(z)}` : ''}
            {herkunftZeilen(z)}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-content-muted">
            {ergebnis(z)}
            <span>{t('connectorAufrufe.dauerMs', { ms: z.dauerMs })}</span>
            {z.zeilen !== null && (
              <span>{t('connectorAufrufe.zeilenZahl', { count: z.zeilen })}</span>
            )}
            <span>{woher(z)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
  if (kompakt) return liste;

  const th = 'py-1 pr-3 font-medium';
  const td = 'py-1.5 pr-3 align-top';
  return (
    <>
      <div className="md:hidden" data-testid={testId ? `${testId}-liste` : undefined}>
        {liste}
      </div>
      <div className="hidden md:block">
        <table className="w-full text-left text-sm" data-testid={testId}>
          <thead className="text-xs text-content-muted">
            <tr>
              <th className={th}>{t('connectorAufrufe.spalte.zeit')}</th>
              <th className={th}>{t('connectorAufrufe.spalte.ausloeser')}</th>
              <th className={th}>{t('connectorAufrufe.spalte.aufruf')}</th>
              <th className={th}>{t('connectorAufrufe.spalte.wirkung')}</th>
              <th className={th}>{t('connectorAufrufe.spalte.ergebnis')}</th>
              <th className={`${th} text-right`}>{t('connectorAufrufe.spalte.dauer')}</th>
              <th className={`${th} text-right`}>{t('connectorAufrufe.spalte.zeilen')}</th>
            </tr>
          </thead>
          <tbody>
            {zeilen.map((z) => (
              <tr key={z.id} className="border-t border-edge" data-testid="connector-aufruf-zeile">
                <td className={`${td} whitespace-nowrap text-content`}>
                  {new Date(z.zeit).toLocaleString(locale)}
                </td>
                <td className={`${td} text-content`}>
                  {art(z.ausfuehrend)}
                  <span className="block text-xs text-content-muted">{wer(z)}</span>
                  {herkunftZeilen(z)}
                </td>
                <td className={`${td} text-content`}>
                  <span className="break-words">{aufruf(z)}</span>
                  <span className="block text-xs text-content-muted">{woher(z)}</span>
                </td>
                <td className={td}>{wirkung(z)}</td>
                <td className={td}>{ergebnis(z)}</td>
                <td className={`${td} whitespace-nowrap text-right tabular-nums text-content`}>
                  {t('connectorAufrufe.dauerMs', { ms: z.dauerMs })}
                </td>
                <td className={`${td} text-right tabular-nums text-content`}>{z.zeilen ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
