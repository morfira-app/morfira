import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import {
  appearanceToCssVars,
  optikGeneration,
  stilToCssVarsAbgeschlossen,
  type Appearance,
} from '@morfira/builder-shared';
import DataTable, { type DataTableColumn } from '../../elements/table/DataTable.js';
import { usePreviewStylesheet } from './use-preview-stylesheet.js';
import { ROW_FORMAT_STYLES } from '../../elements/table/row-format.js';
import {
  OptikGenerationBereich,
  SEITENGRUND,
  optikGenerationAttribut,
} from '../../shell/optik-generation.js';
import { SEITENTITEL_SCHRIFT } from '../../shell/seitentitel.js';
import { ABSCHNITT_FLAECHE } from '../../elements/abschnitt.js';

/**
 * The live preview of the appearance editor (ADR 0093).
 *
 * **Why a real page and not color tiles:** tiles do not answer the only question
 * that counts — *can I read this?* That is why a data-dense composition is here, and the
 * table in it is the **real** `DataTable` with the same tokens the app will use later.
 * A replica would drift away from the product; with exactly this argument `template-preview.ts`
 * once decided against screenshots.
 *
 * **Both schemes side by side**, because a value that holds up in light can fail in dark. That
 * works because the dark variant is class-based (`@custom-variant dark (&:where(.dark, .dark *))`
 * in `index.css`): a preview box with `class="dark"` renders its content dark, without
 * the administration page around it switching.
 */

interface Zeile {
  id: number;
  vorgang: string;
  status: string;
  betrag: number;
}

const ZEILEN: Zeile[] = [
  { id: 1, vorgang: 'Angebot Meier GmbH', status: 'offen', betrag: 12480 },
  { id: 2, vorgang: 'Wartung Kompressor K-3', status: 'überfällig', betrag: 3150 },
  { id: 3, vorgang: 'Lieferantenbewertung Q3', status: 'offen', betrag: 890 },
  { id: 4, vorgang: 'Rahmenvertrag Nord', status: 'erledigt', betrag: 47200 },
  { id: 5, vorgang: 'Prüfprotokoll 4711', status: 'überfällig', betrag: 260 },
  { id: 6, vorgang: 'Nachbestellung Dichtungen', status: 'erledigt', betrag: 1735 },
];

const BADGE: Record<string, string> = {
  offen: 'bg-surface-muted text-content-muted',
  überfällig: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300',
  erledigt: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
};

/**
 * The classes of the board per generation. From generation 2 on, card, title, tile number, badge and
 * buttons read the style tokens (ADR 0488) — the preview shows “sachlich” (matter-of-fact) and “weich” (soft) in the same places
 * as the app. Generation 1 keeps the previous classes verbatim.
 */
const TAFEL = {
  1: {
    kachel: 'flex-1 rounded-lg border border-edge bg-surface px-3 py-2',
    zahl: 'text-xl font-semibold leading-tight',
    titel: 'text-base font-semibold text-content',
    tabelle: 'mb-3 overflow-hidden rounded-lg border border-edge bg-surface',
    plakette: 'rounded-full',
    knopf: 'rounded-lg',
  },
  2: {
    kachel: `flex-1 ${ABSCHNITT_FLAECHE} px-3 py-2`,
    zahl: 'text-[length:var(--kachel-zahl-groesse,26px)] [font-weight:var(--kachel-zahl-gewicht,600)] leading-tight',
    titel: SEITENTITEL_SCHRIFT,
    tabelle: `mb-3 overflow-hidden ${ABSCHNITT_FLAECHE}`,
    plakette: 'rounded-[var(--plakette-rundung,4px)]',
    knopf: 'rounded-[var(--bedienelement-rundung,4px)]',
  },
} as const;
type TafelKlassen = (typeof TAFEL)[1] | (typeof TAFEL)[2];

function Kachel({
  titel,
  wert,
  akzent,
  k,
}: {
  titel: string;
  wert: string;
  akzent?: boolean;
  k: TafelKlassen;
}) {
  return (
    <div className={k.kachel}>
      <div className="text-[11px] uppercase tracking-wide text-content-subtle">{titel}</div>
      <div className={`${k.zahl} ${akzent ? 'text-[var(--accent-text)]' : 'text-content'}`}>
        {wert}
      </div>
    </div>
  );
}

/** A preview box in **one** scheme. */
function Tafel({
  appearance,
  scheme,
  scope,
}: {
  appearance: Appearance;
  scheme: 'light' | 'dark';
  scope?: string | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const generation = optikGeneration(appearance);
  const k: TafelKlassen = generation >= 2 ? TAFEL[2] : TAFEL[1];
  // From generation 2 on, the board is a closed style area: what the draft does not set
  // is at `initial` — otherwise a “sachlich” preview in a “weich” shell would inherit its values.
  const vars = {
    ...appearanceToCssVars(appearance, scheme),
    ...(generation >= 2 ? stilToCssVarsAbgeschlossen(appearance, scheme) : {}),
  } as React.CSSProperties;

  const spalten: DataTableColumn<Zeile>[] = [
    {
      id: 'vorgang',
      header: t('appearance.preview.colTask'),
      cell: (r) => r.vorgang,
      accessor: (r) => r.vorgang,
      sortable: true,
    },
    {
      id: 'status',
      header: t('appearance.preview.colStatus'),
      cell: (r) => (
        <span className={`${k.plakette} px-2 py-0.5 text-xs font-medium ${BADGE[r.status] ?? ''}`}>
          {r.status}
        </span>
      ),
      accessor: (r) => r.status,
    },
    {
      id: 'betrag',
      header: t('appearance.preview.colAmount'),
      cell: (r) => r.betrag.toLocaleString(locale),
      accessor: (r) => r.betrag,
      align: 'right',
      sortable: true,
    },
  ];

  return (
    <div
      className={`min-w-0 flex-1 overflow-hidden rounded-lg border border-edge ${scheme === 'dark' ? 'dark' : ''}`}
      style={vars}
      data-testid={`appearance-preview-${scheme}`}
      // The scope the compiled stylesheet targets. The administration surface
      // itself does **not** carry it — only these two boxes, and only while one is looking.
      data-app-scope={scope}
      // The draft's look generation (ADR 0474) — before/after also shows its change.
      {...optikGenerationAttribut(generation)}
      data-stil={generation >= 2 ? (appearance.stil ?? 'sachlich') : undefined}
    >
      <div
        className={`${generation >= 2 ? SEITENGRUND : 'bg-surface-sunken'} p-4 font-[var(--app-font,inherit)]`}
      >
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-content-subtle">
          {t(`appearance.scheme.${scheme}`)}
        </div>
        <h3 className={k.titel}>{t('appearance.preview.heading')}</h3>
        <p className="mb-3 text-sm text-content-muted">{t('appearance.preview.lead')}</p>

        <div className="mb-3 flex gap-2">
          <Kachel titel={t('appearance.preview.kpiOpen')} wert="14" akzent k={k} />
          <Kachel titel={t('appearance.preview.kpiOverdue')} wert="2" k={k} />
          <Kachel titel={t('appearance.preview.kpiVolume')} wert="65.715" k={k} />
        </div>

        <div className={k.tabelle}>
          <DataTable
            data={ZEILEN}
            columns={spalten}
            className="h-auto"
            pagination={false}
            rowClassName={(r) => (r.status === 'überfällig' ? ROW_FORMAT_STYLES.red : undefined)}
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className={`${k.knopf} bg-[var(--app-accent,#2563eb)] px-3 py-1.5 text-sm font-medium text-[var(--accent-contrast,#fff)]`}
          >
            {t('appearance.preview.primary')}
          </button>
          <button
            type="button"
            className={`${k.knopf} border border-edge-strong bg-surface px-3 py-1.5 text-sm text-content-strong`}
          >
            {t('appearance.preview.secondary')}
          </button>
          <span className="ml-auto text-xs text-content-faint">
            {t('appearance.preview.footnote')}
          </span>
        </div>
      </div>
    </div>
  );
}

export function AppearancePreview({
  appearance,
  css,
  scope,
}: {
  appearance: Appearance;
  css?: string | undefined;
  scope?: string | undefined;
}) {
  // Once for both boards — the compiled CSS carries its scope in the selector.
  usePreviewStylesheet(css);
  return (
    <OptikGenerationBereich generation={optikGeneration(appearance)}>
      <div className="flex flex-col gap-3 xl:flex-row">
        <Tafel appearance={appearance} scheme="light" scope={scope} />
        <Tafel appearance={appearance} scheme="dark" scope={scope} />
      </div>
    </OptikGenerationBereich>
  );
}
