import { useMemo, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import type { Beleg, BelegLesung, BelegNichtLesbar } from './belege-typen.js';
import {
  bedingungenKurz,
  bedingungText,
  kennzahlen,
  rechtsbuendig,
  weichtRang,
  zelle,
  zielTitel,
} from './belege-text.js';

/** From this many hits the first piece of evidence of the latest answer opens by itself (E2). */
export const AUFKLAPPEN_AB = 3;

/**
 * **The evidence below an answer** (ADR 0600): one entry per reading of the
 * run — what was asked and how many hits came back. Opened, the reading is done again with today's
 * permissions and shown as the table of the page, with a link there. The numbers come from Morfira,
 * not from the model's text.
 *
 * Closed entries read nothing (E2): browsing an old thread runs no query. The first entry of the
 * latest answer opens by itself if it has at least `AUFKLAPPEN_AB` hits.
 *
 * Shared by the personal assistant and the user assistant of an app (Phase 4): each knows its own
 * route and hands over how to read entry `n` again (`lade`) and a query key that names the answer.
 */
export default function Belege({
  belege,
  juengste,
  lade,
  schluessel,
}: {
  belege: Beleg[];
  /** The latest answer of the thread — only there an entry opens by itself. */
  juengste: boolean;
  /** Reads entry `n` again — with the route of the respective assistant. */
  lade: (n: number) => Promise<BelegLesung | BelegNichtLesbar>;
  /** Names the answer in the query cache (thread and run). */
  schluessel: readonly unknown[];
}) {
  const ersteOffen = juengste && (belege[0]?.total ?? 0) >= AUFKLAPPEN_AB ? 0 : null;
  const [offen, setOffen] = useState<ReadonlySet<number>>(
    () => new Set(ersteOffen === null ? [] : [ersteOffen])
  );
  const umschalten = (n: number) =>
    setOffen((alt) => {
      const neu = new Set(alt);
      if (neu.has(n)) neu.delete(n);
      else neu.add(n);
      return neu;
    });
  return (
    <ul className="mt-1.5 space-y-1.5" data-testid="belege">
      {belege.map((b, n) => (
        <li key={n}>
          <BelegEintrag
            beleg={b}
            offen={offen.has(n)}
            onUmschalten={() => umschalten(n)}
            lade={lade}
            schluessel={schluessel}
            n={n}
          />
        </li>
      ))}
    </ul>
  );
}

function BelegEintrag({
  beleg,
  offen,
  onUmschalten,
  lade,
  schluessel,
  n,
}: {
  beleg: Beleg;
  offen: boolean;
  onUmschalten: () => void;
  lade: (n: number) => Promise<BelegLesung | BelegNichtLesbar>;
  schluessel: readonly unknown[];
  n: number;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  // Read only when opened (E2); once read, the cache also gives the entry the page title —
  // before that, the title comes from the technical name (“auftraege”).
  const lesen = useQuery({
    queryKey: ['beleg', ...schluessel, n],
    queryFn: () => lade(n),
    enabled: offen,
    staleTime: 60_000,
  });
  const titel = lesen.data?.ok ? lesen.data.title : zielTitel(beleg);
  const bedingungen = bedingungenKurz(beleg, t, locale);
  const Pfeil = offen ? ChevronDown : ChevronRight;
  return (
    <div className="rounded border border-edge text-xs">
      <button
        type="button"
        onClick={onUmschalten}
        aria-expanded={offen}
        className="flex w-full min-w-0 items-center gap-1.5 px-2 py-1 text-left text-content-muted hover:bg-surface-muted"
        data-testid={`beleg-${n}`}
      >
        <Pfeil className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="font-medium text-content">{titel}</span>
        {beleg.total !== null && (
          <span className="shrink-0">· {t('belege.treffer', { count: beleg.total })}</span>
        )}
        {bedingungen.length > 0 && <span className="truncate">· {bedingungen.join(' · ')}</span>}
      </button>
      {offen && <BelegInhalt lesen={lesen} n={n} />}
    </div>
  );
}

function BelegInhalt({
  lesen,
  n,
}: {
  lesen: Pick<UseQueryResult<BelegLesung | BelegNichtLesbar>, 'data' | 'isLoading' | 'isError'>;
  n: number;
}) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = lesen;
  if (isLoading) {
    return (
      <p className="border-t border-edge px-2 py-1.5 text-content-muted">{t('belege.laedt')}</p>
    );
  }
  if (isError || !data) {
    return (
      <p role="alert" className="border-t border-edge px-2 py-1.5 text-red-700 dark:text-red-300">
        {t('belege.fehler')}
      </p>
    );
  }
  if (!data.ok) {
    return (
      <p
        className="border-t border-edge px-2 py-1.5 text-amber-800 dark:text-amber-200"
        data-testid={`beleg-${n}-nicht-lesbar`}
      >
        {t(`belege.nichtLesbar.${data.reason}`)}
      </p>
    );
  }
  return <BelegTabelle lesung={data} n={n} />;
}

function BelegTabelle({ lesung, n }: { lesung: BelegLesung; n: number }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const columns = useMemo<DataTableColumn<Record<string, unknown>>[]>(
    () =>
      lesung.columns.map((spalte, index) => {
        const rang = weichtRang(spalte, index);
        return {
          id: spalte.field,
          ...(rang !== undefined ? { responsivePriority: rang } : {}),
          header: spalte.title,
          accessor: (row) => row[spalte.field],
          cell: (row, rowIndex) => zelle(row[spalte.field], spalte, row, rowIndex, locale),
          sortable: true,
          align: rechtsbuendig(spalte) ? 'right' : (spalte.align ?? 'left'),
          ...(rechtsbuendig(spalte) ? { cellClassName: 'tabular-nums whitespace-nowrap' } : {}),
        };
      }),
    [lesung.columns, locale]
  );
  const bedingungen = lesung.filters.map((f) => bedingungText(f, t, locale, lesung.day));
  const zahlen = kennzahlen(lesung, t, locale);
  const gezeigt = lesung.rows.length;
  return (
    <div className="space-y-1.5 border-t border-edge px-2 py-1.5" data-testid={`beleg-${n}-inhalt`}>
      {/* Title and hit count stand in the entry above (B4 of the browser proof); here what was
          asked, with the column titles of the page. */}
      {(bedingungen.length > 0 || lesung.sort) && (
        <p className="text-content-muted">
          {[
            ...bedingungen,
            ...(lesung.sort
              ? [t(`belege.sortiert.${lesung.sort.dir}`, { feld: lesung.sort.title })]
              : []),
          ].join(' · ')}
        </p>
      )}
      {lesung.changed && (
        <p className="text-amber-800 dark:text-amber-200" data-testid={`beleg-${n}-geaendert`}>
          {lesung.totalThen !== null && lesung.totalThen !== lesung.total
            ? t('belege.geaendertZahl', {
                jetzt: lesung.total,
                damals: lesung.totalThen,
              })
            : t('belege.geaendert')}
        </p>
      )}
      {zahlen.length > 0 && <p className="text-content">{zahlen.join(' · ')}</p>}
      {lesung.groups && lesung.groups.length > 0 ? (
        <ul className="space-y-0.5 text-content">
          {lesung.groups.map((g, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span>{g.key ?? t('belege.ohneWert')}</span>
              <span className="tabular-nums">{g.count}</span>
            </li>
          ))}
        </ul>
      ) : gezeigt > 0 ? (
        <div className="max-h-80 overflow-auto">
          <DataTable data={lesung.rows} columns={columns} responsive />
        </div>
      ) : (
        <p className="text-content-muted">{t('belege.keineZeilen')}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-content-muted">
        {gezeigt < lesung.total && gezeigt > 0 && (
          <span>{t('belege.teilweise', { gezeigt, gesamt: lesung.total })}</span>
        )}
        {lesung.link && (
          <Link
            to="/$appSlug/$pageSlug"
            params={{ appSlug: lesung.link.appSlug, pageSlug: lesung.link.pageSlug }}
            className="inline-flex items-center gap-1 text-blue-700 hover:underline dark:text-blue-300"
          >
            {t('belege.aufDerSeite')}
            <ExternalLink className="h-3 w-3" aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}
