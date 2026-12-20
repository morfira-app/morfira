import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useSeitenKopfKontext } from '../../page-viewer/seiten-kopf-kontext.js';
import {
  SEITENKOPF_ABSTAND_UNTEN,
  SEITENTITEL_SCHRIFT,
  SEITENZWECK_KLASSE,
} from '../../shell/seitentitel.js';
import { PRIMAER_KNOPF } from '../akzent.js';
import { BEDIENELEMENT_RAND } from '../bedienelement.js';
import ElementGearSlot from '../ElementGearSlot.js';
import { executeElementAction, type ElementActionDef } from '../element-action.js';
import type { ElementProps } from '../registry.js';

/** An action of the page header — open a page, send an event or start a flow. */
interface KopfAktion {
  label?: string;
  type?: 'navigate' | 'emit_event' | 'run_action';
  url?: string;
  eventName?: string;
  actionId?: number;
  reloadRefs?: string[] | string;
}

interface PageHeaderConfig {
  title?: string;
  description?: string;
  primaryAction?: KopfAktion;
  secondaryAction?: KopfAktion;
}

/**
 * Button in the page header — 36 px tall as in the mockup, on the tablet (below 1024 px or operated
 * by finger) at least 44 px: the same rule as the table's filter button (ADR 0476).
 */
const KNOPF =
  'inline-flex min-h-9 items-center justify-center rounded-[var(--bedienelement-rundung,4px)] ' +
  'border px-3.5 text-sm font-medium transition-colors ' +
  'max-lg:min-h-11 pointer-coarse:min-h-11 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-[var(--accent-linie,var(--app-accent,#2563eb))] disabled:cursor-not-allowed disabled:opacity-50';

/** The main action in the app's accent color — the same surface as every primary button (ADR 0475). */
// The border is the edge of the surface (ADR 0543): with a light accent the darker line, otherwise equal
// to the surface. The element renders the same in every generation — it is new, no existing page carries it.
const HAUPT = `${KNOPF} border-[var(--accent-linie,var(--app-accent,#2563eb))] ${PRIMAER_KNOPF}`;

/**
 * The second action restrained: card surface with border (mockup `btn-s`). The border is step 500 of the
 * series (`BEDIENELEMENT_RAND`, the same class as the input fields, ADR 0495) — the first to reach 3:1
 * against the page background in both styles (WCAG 1.4.11; before `--edge-strong`, light 1.43:1). ADR 0488,
 * guard `stil.test.ts` (`bedienelementRand`) and `stil-tokens.test.ts`.
 */
const ZWEIT = `${KNOPF} ${BEDIENELEMENT_RAND} bg-surface text-content-strong hover:bg-surface-muted`;

/** Whether the action has a target — a button without a target would have no effect and stands there disabled. */
function hatZiel(a: KopfAktion): boolean {
  switch (a.type ?? 'navigate') {
    case 'navigate':
      return typeof a.url === 'string' && a.url.trim() !== '';
    case 'emit_event':
      return typeof a.eventName === 'string' && a.eventName.trim() !== '';
    case 'run_action':
      return typeof a.actionId === 'number' && Number.isFinite(a.actionId);
    default:
      return false;
  }
}

/**
 * Element “Seitenkopf” (page header, ADR 0482): title, one sentence of purpose and up to two buttons on the right.
 *
 * Page header and platform title share title and position (`shell/seitentitel.ts`); the height comes
 * from the content — the grid sizes its row by it (`hoeheAusInhalt`, ADR 0482). If the
 * width is not enough (tablet), the buttons wrap below the title instead of covering it.
 *
 * Renders the same in every look generation: the element is new, no existing page carries it.
 */
export default function PageHeaderElement({ element }: ElementProps) {
  const config = element.config as unknown as PageHeaderConfig;
  const { titel: seitenName, ebene } = useSeitenKopfKontext();
  const eigenerTitel = useResolvedTemplate(config.title ?? '').trim();
  const zweck = useResolvedTemplate(config.description ?? '').trim();
  const titel = eigenerTitel || seitenName;
  const Ueberschrift = ebene === 2 ? 'h2' : 'h1';

  const haupt = config.primaryAction?.label?.trim() ? config.primaryAction : null;
  const zweit = config.secondaryAction?.label?.trim() ? config.secondaryAction : null;

  return (
    <header
      data-seitenkopf=""
      className={`flex flex-wrap items-end gap-x-4 gap-y-3 ${SEITENKOPF_ABSTAND_UNTEN}`}
    >
      <div className="min-w-0 flex-[1_1_320px]">
        {titel && (
          <Ueberschrift className={`break-words ${SEITENTITEL_SCHRIFT}`}>{titel}</Ueberschrift>
        )}
        {zweck && <p className={SEITENZWECK_KLASSE}>{zweck}</p>}
      </div>
      {haupt || zweit ? (
        <div className="flex flex-wrap items-center gap-2">
          {zweit && <KopfKnopf aktion={zweit} klasse={ZWEIT} quelle={element.ref_name} />}
          {haupt && <KopfKnopf aktion={haupt} klasse={HAUPT} quelle={element.ref_name} />}
          <ElementGearSlot />
        </div>
      ) : (
        <ElementGearSlot />
      )}
    </header>
  );
}

function KopfKnopf({
  aktion,
  klasse,
  quelle,
}: {
  aktion: KopfAktion;
  klasse: string;
  quelle: string | null | undefined;
}) {
  const ctx = usePageContext();
  const navigate = useNavigate();
  const label = useResolvedTemplate(aktion.label ?? '');
  const [laeuft, setLaeuft] = useState(false);
  const ziel = hatZiel(aktion);

  const ausfuehren = async () => {
    if (!ziel || laeuft) return;
    const def: ElementActionDef = {
      type: aktion.type ?? 'navigate',
      ...(aktion.url !== undefined ? { url: aktion.url } : {}),
      ...(aktion.eventName !== undefined ? { eventName: aktion.eventName } : {}),
      ...(aktion.actionId !== undefined ? { actionId: aktion.actionId } : {}),
      ...(aktion.reloadRefs !== undefined ? { reloadRefs: aktion.reloadRefs } : {}),
    };
    setLaeuft(true);
    try {
      await executeElementAction(def, {
        ctx,
        navigate: (o) => navigate(o as never),
        ...(quelle ? { source: quelle } : {}),
      });
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <button
      type="button"
      className={klasse}
      disabled={!ziel || laeuft}
      aria-busy={laeuft || undefined}
      onClick={() => void ausfuehren()}
    >
      {label}
    </button>
  );
}
