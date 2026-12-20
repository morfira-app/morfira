import { useTranslation } from 'react-i18next';

/** The preview of a proposal, as `GET …/proposals/:id/preview` returns it (ADR 0566). */
export interface VorschauDaten {
  stand: 'ok' | 'scheitert' | 'unvorhersehbar';
  fehler?: string;
  abSchritt?: string;
  datensaetze: Array<{
    collection: string;
    recordKey: string;
    art: 'neu' | 'geaendert' | 'geloescht';
    felder: Array<{ feld: string; vorher: unknown; nachher: unknown }>;
  }>;
  nachAussen: Array<{
    art: 'mail' | 'meldung' | 'http' | 'dokument' | 'sonstiges';
    schritt: string;
    an?: string;
    betreff?: string;
    text?: string;
    ziel?: string;
  }>;
  abdruck: string;
  ms: number;
}

export type VorschauZustand = 'laedt' | { fehler: string } | VorschauDaten;

const MAX_DATENSAETZE = 10;
const MAX_FELDER = 8;

/** A value for display — text, shortened; never markup. */
function wert(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

/**
 * What the proposal would do (ADR 0566): freshly computed when the card is opened, as a dry run
 * with effect, rolled back.
 * Records with before → after, what would go outside (mail including text), and honest when
 * something cannot be predicted.
 */
export default function VorschauBlock({
  zustand,
  lageGeaendert,
}: {
  zustand: VorschauZustand | undefined;
  lageGeaendert: boolean;
}) {
  const { t } = useTranslation();
  if (!zustand) return null;
  if (zustand === 'laedt') {
    return (
      <p
        className="mt-2 text-xs text-gray-500 dark:text-gray-400"
        data-testid="proposal-preview-laedt"
      >
        {t('element.taskList.proposal.vorschau.laedt')}
      </p>
    );
  }
  if ('fehler' in zustand && !('stand' in zustand)) {
    return (
      <p
        className="mt-2 text-xs text-gray-500 dark:text-gray-400"
        data-testid="proposal-preview-fehler"
      >
        {t('element.taskList.proposal.vorschau.keine', { fehler: zustand.fehler })}
      </p>
    );
  }
  const v = zustand as VorschauDaten;
  const nichts = v.stand === 'ok' && v.datensaetze.length === 0 && v.nachAussen.length === 0;
  return (
    <div
      className="mt-2 rounded border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/40 p-2 text-xs text-gray-700 dark:text-gray-200 space-y-1.5"
      data-testid="proposal-preview"
    >
      <p className="font-medium">{t('element.taskList.proposal.vorschau.titel')}</p>
      {lageGeaendert && (
        <p className="text-amber-700 dark:text-amber-300" data-testid="proposal-preview-geaendert">
          {t('element.taskList.proposal.vorschau.lageGeaendert')}
        </p>
      )}
      {v.stand === 'scheitert' && (
        <p className="text-red-600 dark:text-red-400" data-testid="proposal-preview-scheitert">
          {t('element.taskList.proposal.vorschau.scheitert', { fehler: v.fehler ?? '' })}
        </p>
      )}
      {v.stand === 'unvorhersehbar' && (
        <p
          className="text-amber-700 dark:text-amber-300"
          data-testid="proposal-preview-unvorhersehbar"
        >
          {t('element.taskList.proposal.vorschau.unvorhersehbar', { schritt: v.abSchritt ?? '' })}
        </p>
      )}
      {nichts && <p>{t('element.taskList.proposal.vorschau.nichts')}</p>}
      {v.datensaetze.length > 0 && (
        <ul className="space-y-1" data-testid="proposal-preview-daten">
          {v.datensaetze.slice(0, MAX_DATENSAETZE).map((d) => (
            <li key={`${d.collection}/${d.recordKey}`}>
              <span className="font-medium">
                {t(`element.taskList.proposal.vorschau.art.${d.art}`)} · {d.collection}
                {d.art !== 'neu' && <span className="font-mono"> {d.recordKey}</span>}
              </span>
              {d.felder.length > 0 && (
                <dl className="ml-3 grid grid-cols-[auto_1fr] gap-x-2">
                  {d.felder.slice(0, MAX_FELDER).map((f) => (
                    <div key={f.feld} className="contents">
                      <dt className="text-gray-500 dark:text-gray-400">{f.feld}</dt>
                      <dd className="break-all">
                        {d.art === 'neu' ? (
                          wert(f.nachher)
                        ) : d.art === 'geloescht' ? (
                          <span className="line-through">{wert(f.vorher)}</span>
                        ) : (
                          <>
                            <span className="line-through text-gray-500">{wert(f.vorher)}</span>
                            {' → '}
                            {wert(f.nachher)}
                          </>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
          {v.datensaetze.length > MAX_DATENSAETZE && (
            <li className="text-gray-500">
              {t('element.taskList.proposal.vorschau.weitere', {
                anzahl: v.datensaetze.length - MAX_DATENSAETZE,
              })}
            </li>
          )}
        </ul>
      )}
      {v.nachAussen.length > 0 && (
        <ul className="space-y-1" data-testid="proposal-preview-aussen">
          {v.nachAussen.map((n, i) => (
            <li key={i}>
              <span className="font-medium">
                {t(`element.taskList.proposal.vorschau.aussen.${n.art}`)}
              </span>
              {n.an && (
                <>
                  {' '}
                  {t('element.taskList.proposal.vorschau.an')} <span>{n.an}</span>
                </>
              )}
              {n.betreff && <>: „{n.betreff}“</>}
              {n.ziel && <> {n.ziel}</>}
              {n.art === 'sonstiges' || n.art === 'dokument' ? <> ({n.schritt})</> : null}
              {n.text && (
                <details className="ml-3">
                  <summary className="cursor-pointer text-gray-500">
                    {t('element.taskList.proposal.vorschau.text')}
                  </summary>
                  <p className="whitespace-pre-wrap">{n.text}</p>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
