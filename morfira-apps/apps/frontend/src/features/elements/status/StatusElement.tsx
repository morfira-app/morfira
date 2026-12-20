import { useTranslation } from 'react-i18next';
import { istTon, safeCssColor, type Ton } from '@morfira/builder-shared';
import type { ElementProps } from '../registry.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import { useEigeneKarte } from '../abschnitt.js';
import { TON_ZEICHEN, tonKlassen } from '../ton.js';

export interface StatusMapping {
  value: string;
  label?: string;
  color?: string;
  /** Tone of the state (ADR 0495) — `neutral`/`info`/`gut`/`warnung`/`kritisch`; from generation 2. */
  tone?: string;
}

interface StatusConfig {
  label?: string;
  valueColumn?: string;
  mappings?: StatusMapping[];
  defaultColor?: string;
  defaultLabel?: string;
  /** Tone if no mapping applies (ADR 0495); from generation 2. */
  defaultTone?: string;
}

/** Maps a (stringified) cell value to a status presentation. Pure — unit-tested. */
export function resolveStatus(
  value: string,
  mappings: StatusMapping[] | undefined,
  fallback: { color: string; label: string }
): { color: string | undefined; label: string } {
  const hit = mappings?.find((m) => m.value === value);
  if (!hit) return fallback;
  return { color: hit.color, label: hit.label ?? hit.value };
}

/**
 * The tone of a state from appearance generation 2 on (ADR 0495) — or `null`, then the color applies.
 *
 * If a mapping applies, its `tone` counts, otherwise a tone name in `color` (`"color": "kritisch"`, as with
 * the badge); a hex color is not a tone and stays the set color (set colors win,
 * ADR 0475). If none applies, `defaultTone` applies — and without any setting `neutral`, not the old gray.
 */
export function statusTon(
  value: string,
  mappings: StatusMapping[] | undefined,
  standard: { tone?: string | undefined; color?: string | undefined }
): Ton | null {
  const hit = mappings?.find((m) => m.value === value);
  if (hit) {
    if (istTon(hit.tone)) return hit.tone;
    if (istTon(hit.color)) return hit.color;
    return hit.color ? null : istTon(standard.tone) ? standard.tone : 'neutral';
  }
  if (istTon(standard.tone)) return standard.tone;
  return standard.color ? null : 'neutral';
}

export default function StatusElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as StatusConfig;
  const row = (initialData[0] ?? {}) as Record<string, unknown>;
  const generation = useOptikGeneration();
  const karte = useEigeneKarte(element);

  const raw = row[config.valueColumn ?? 'value'];
  const value = raw === undefined || raw === null ? '' : String(raw);
  const { color, label } = resolveStatus(value, config.mappings, {
    color: config.defaultColor ?? '#9ca3af',
    label: config.defaultLabel ?? value,
  });

  if (generation >= 2) {
    const ton = statusTon(value, config.mappings, {
      tone: config.defaultTone,
      color: config.defaultColor,
    });
    return (
      <StatusGen2
        titel={config.label}
        label={label}
        ton={ton}
        farbe={color}
        flaeche={karte.flaeche}
        attribut={karte.attribut}
      />
    );
  }

  return (
    <div className={`h-full flex flex-col justify-center px-4 py-3 ${karte.flaeche}`}>
      {config.label && (
        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1.5">
          {config.label}
        </p>
      )}
      <div className="flex items-center gap-2">
        <span
          className="w-3 h-3 rounded-full shrink-0"
          style={{ ...(safeCssColor(color) ? { backgroundColor: safeCssColor(color)! } : {}) }}
        />
        <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">{label}</span>
      </div>
    </div>
  );
}

/**
 * The state from generation 2 on (ADR 0495): on the section card, label as on the tile, the
 * state with a tone — dot in the tone color and, for a colorful tone, its symbol and a screen-reader text:
 * the meaning never hangs on color alone (WCAG 1.4.1, the same rule as on tile and badge).
 */
function StatusGen2({
  titel,
  label,
  ton,
  farbe,
  flaeche,
  attribut,
}: {
  titel: string | undefined;
  label: string;
  ton: Ton | null;
  farbe: string | undefined;
  flaeche: string;
  attribut: Record<string, string | undefined>;
}) {
  const { t } = useTranslation();
  const Zeichen = ton && ton !== 'neutral' ? TON_ZEICHEN[ton] : null;
  const gesetzt = ton === null ? safeCssColor(farbe) : null;
  return (
    <div
      {...attribut}
      data-status-ton={ton ?? ''}
      className={`flex h-full min-w-0 flex-col justify-center gap-1 p-[var(--abschnitt-innenabstand,16px)] ${flaeche}`}
    >
      {titel && (
        <p
          className="truncate text-[13.5px] font-medium leading-5 text-content-muted"
          title={titel}
        >
          {titel}
        </p>
      )}
      <div className="flex min-w-0 items-center gap-2">
        {Zeichen ? (
          <Zeichen aria-hidden className={`h-4 w-4 shrink-0 ${tonKlassen(ton!).schrift}`} />
        ) : (
          <span
            aria-hidden
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${ton ? tonKlassen(ton).grund : ''}`}
            style={gesetzt ? { backgroundColor: gesetzt } : {}}
          />
        )}
        <span className="truncate text-[15px] font-semibold leading-5 text-content">
          {ton && ton !== 'neutral' && (
            <span className="sr-only">{t(`elements.kachel.ton.${ton}`)}: </span>
          )}
          {label}
        </span>
      </div>
    </div>
  );
}
