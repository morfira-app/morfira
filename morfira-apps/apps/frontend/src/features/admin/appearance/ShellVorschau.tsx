import { useTranslation } from 'react-i18next';
import {
  SHELL_VORGABE,
  appearanceToCssVars,
  resolveShell,
  type Appearance,
  type ShellStil,
} from '@morfira/builder-shared';
import {
  AKTIV_EINTRAG,
  AKTIV_STRICH_ZEILE,
  TEXTUR_FLAECHE,
  rahmenFlaecheClass,
} from '../../shell/mobile-nav.js';

/**
 * The instance's shell in miniature (ADR 0540) — for the style tiles and the
 * preview in the appearance editor.
 *
 * **Real, not painted after:** the same role classes as the shell (`bg-shell-*`, `text-shell-*`,
 * `--kopf-*`), the same active entry (`AKTIV_EINTRAG`, `AKTIV_STRICH_ZEILE`), the same surface in the
 * frame (`rahmenFlaecheClass`) and the same rules from `index.css` — the box carries
 * `data-shell-rahmen` and `data-shell-kopf`, so the header rearranges itself in the frame exactly as
 * in the shell. The colors come from `resolveShell`, the same function that colors the shell.
 *
 * `data-shell-schema` sets the roles of the chosen scheme on the box itself: light and dark stand
 * side by side, regardless of which scheme the administration page around it runs in.
 *
 * One deviation, visibly identical: in the shell the gradient is fixed to the window and thereby runs
 * seamlessly across bar, column and header. Here it lies once on the box, bar and column are
 * transparent — the same picture, without a small box showing the gradient of the whole window.
 */

const EINTRAEGE = ['uebersicht', 'auftraege', 'kunden', 'berichte'] as const;

export function ShellBild({
  appearance,
  scheme,
  stil,
  klein = false,
}: {
  /** The instance's appearance (draft) — `shell` and the accent default count. */
  appearance: Appearance;
  scheme: 'light' | 'dark';
  /** Show a different style than the draft's (style tiles). */
  stil?: ShellStil | undefined;
  klein?: boolean;
}) {
  const { t } = useTranslation();
  // A tile shows its style with the color setting that currently applies — without a setting that of the
  // default (Morfira), not the instance's accent default.
  const quelle: Appearance = stil
    ? { ...appearance, shell: { ...(appearance.shell ?? SHELL_VORGABE), stil } }
    : appearance;
  const shell = resolveShell(quelle, scheme);
  const verlauf = shell.stil === 'verlauf';
  // Surfaces of the content area explicitly from the neutral series: a light box on a dark
  // administration page would otherwise inherit its dark surfaces.
  const vars = {
    ...appearanceToCssVars({ ...quelle, neutral: quelle.neutral ?? 'gray' }, scheme),
    ...shell.vars,
  } as React.CSSProperties;
  const eintraege = klein ? EINTRAEGE.slice(0, 3) : EINTRAEGE;

  return (
    <div
      aria-hidden
      data-shell-schema={scheme}
      data-shell-rahmen="md"
      data-shell-stil={shell.stil}
      data-shell-textur={shell.textur}
      data-testid={`shell-bild-${scheme}${stil ? `-${stil}` : ''}`}
      style={vars}
      className={`flex overflow-hidden rounded-lg border border-edge bg-shell-rahmen bg-(image:--shell-verlauf) text-left ${
        klein ? 'h-28' : 'h-56'
      } ${scheme === 'dark' ? 'dark' : ''}`}
    >
      {/* App bar */}
      <div
        className={`flex shrink-0 flex-col items-center gap-1.5 border-r border-shell-kante py-2 ${
          klein ? 'w-4' : 'w-10'
        } ${verlauf ? '' : 'bg-shell-leiste'}`}
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={`block rounded-md ${klein ? 'h-2.5 w-2.5 rounded-sm' : 'h-6 w-6'} ${
              i === 0 ? 'bg-shell-ueber-stark' : 'bg-shell-ueber'
            }`}
          />
        ))}
      </div>

      {/* Menu column */}
      <div
        className={`relative isolate flex shrink-0 flex-col ${klein ? 'w-[46%]' : 'w-40'} ${verlauf ? '' : 'bg-shell-spalte'}`}
      >
        <div aria-hidden data-shell-textur-flaeche className={TEXTUR_FLAECHE} />
        <div className={`border-b border-shell-oben ${klein ? 'px-2 py-1.5' : 'px-3 py-2.5'}`}>
          <span
            className={`block truncate font-semibold text-shell-titel ${klein ? 'text-[10px]' : 'text-sm'}`}
          >
            {t('appearance.shell.vorschau.app')}
          </span>
        </div>
        <div className={klein ? 'py-1' : 'py-2'}>
          <span
            className={`block font-semibold uppercase tracking-wider text-shell-leise ${
              klein ? 'px-2 pb-0.5 text-[7px]' : 'px-3 pb-1 text-[10.5px]'
            }`}
          >
            {t('appearance.shell.vorschau.rubrik')}
          </span>
          {eintraege.map((e, i) => {
            const aktiv = i === 1;
            return (
              <div key={e} className={`flex items-center ${aktiv ? AKTIV_STRICH_ZEILE : ''}`}>
                <span
                  className={`flex min-w-0 flex-1 items-center rounded-md ${
                    klein ? 'mx-1 h-4 gap-1 px-1.5 text-[8px]' : 'mx-2 my-px h-8 gap-2 px-2 text-[13.5px]'
                  } ${aktiv ? AKTIV_EINTRAG : 'text-shell-text'}`}
                >
                  <span
                    className={`block shrink-0 rounded-sm bg-current ${klein ? 'h-1.5 w-1.5' : 'h-3 w-3'} ${
                      aktiv ? 'text-shell-marke' : 'text-shell-symbol'
                    }`}
                  />
                  <span className="truncate">{t(`appearance.shell.vorschau.${e}`)}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Header and content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          data-shell-kopf
          className={`flex shrink-0 items-center justify-between gap-2 border-b border-kopf-grenze bg-kopf-flaeche ${
            klein ? 'h-5 px-1.5' : 'h-10 px-3'
          }`}
        >
          <span
            className={`truncate font-medium text-kopf-titel ${klein ? 'text-[8px]' : 'text-sm'}`}
          >
            {t('appearance.shell.vorschau.auftraege')}
          </span>
          <span
            className={`block shrink-0 rounded-md bg-kopf-feld ${klein ? 'h-2.5 w-8' : 'h-6 w-28 px-2 text-xs leading-6 text-kopf-symbol-leise'}`}
          >
            {klein ? null : t('appearance.shell.vorschau.suche')}
          </span>
        </div>
        <div
          className={`flex min-h-0 flex-1 flex-col gap-1.5 bg-surface-sunken ${klein ? 'p-1.5' : 'p-3'} ${rahmenFlaecheClass('md')}`}
        >
          <span className={`block rounded border border-edge bg-surface ${klein ? 'h-3' : 'h-8'}`} />
          <span className={`block rounded border border-edge bg-surface ${klein ? 'h-6' : 'h-20'}`} />
        </div>
      </div>
    </div>
  );
}

/** The draft's shell light and dark side by side — above the content preview. */
export function ShellVorschau({ appearance }: { appearance: Appearance }) {
  return (
    <div className="mb-3 flex flex-col gap-3 xl:flex-row" data-testid="shell-vorschau">
      {(['light', 'dark'] as const).map((scheme) => (
        <div key={scheme} className="min-w-0 flex-1">
          <ShellBild appearance={appearance} scheme={scheme} />
        </div>
      ))}
    </div>
  );
}
