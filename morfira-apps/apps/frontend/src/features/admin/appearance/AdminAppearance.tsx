import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';
import {
  APPEARANCE_PRESETS,
  OPTIK_GENERATION_AKTUELL,
  SHELL_TEXTUREN,
  SHELL_VORGABE,
  checkShellContrast,
  shellFarben,
  OPTIK_GENERATION_GRUND,
  STILE,
  appStil,
  appearanceToCssVars,
  checkAppearanceContrast,
  stilToCssVarsAbgeschlossen,
  stilWirkt,
  optikGeneration,
  optikGenerationGruppen,
  optikGenerationSichtbar,
  resolveAppearance,
  type Appearance,
  type ContrastFinding,
  type ShellEinstellung,
  type ShellStil,
  type Stil,
} from '@morfira/builder-shared';
import { api } from '../../../lib/api-client.js';
import { AppearancePreview } from './AppearancePreview.js';
import { StylesheetEditor } from './StylesheetEditor.js';
import { ShellBild, ShellVorschau } from './ShellVorschau.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import AdminPageShell from '../AdminPageShell.js';
import { SEITENGRUND } from '../../shell/optik-generation.js';
import { ABSCHNITT_FLAECHE } from '../../elements/abschnitt.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

/**
 * The appearance editor (ADR 0093).
 *
 * Two scopes in **one** form: the instance default and the per-app deviation. That
 * is not a convenience, but the only place where the cascade becomes visible — whoever edits the
 * app sees at every control what it inherits from the instance if nothing is said.
 *
 * On the left the controls, on the right the **live preview on a real page** in both color schemes.
 * Plus the contrast check: a theme editor without it produces unreadable apps as soon as house colors
 * come into play.
 */

type Bereich = { art: 'instanz' } | { art: 'app'; id: number };

interface BrandingAntwort {
  logoUrl: string | null;
  title: string | null;
  appSwitcher: string;
  appearance: Appearance | null;
}

const AUSWAHL = {
  neutral: ['slate', 'gray', 'zinc', 'stone'],
  colorScheme: ['light', 'dark', 'system'],
  density: ['compact', 'normal', 'comfortable'],
  'table.zebra': ['off', 'rows'],
  'table.grid': ['none', 'horizontal', 'both'],
  'table.header': ['plain', 'filled', 'strong'],
  'table.rowHover': ['off', 'subtle', 'clear'],
  'table.numberFont': ['proportional', 'tabular'],
} as const;

type AuswahlFeld = keyof typeof AUSWAHL;

const eingabe =
  'w-full rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';

/** Read a value from the (possibly nested) appearance. */
function lies(a: Appearance | undefined, feld: string): string {
  if (!a) return '';
  if (feld.startsWith('table.')) {
    const t = a.table as Record<string, string> | undefined;
    return t?.[feld.slice(6)] ?? '';
  }
  return ((a as Record<string, unknown>)[feld] as string) ?? '';
}

/** Set a value or — when empty — **remove** it; “not set” is a state. */
function setze(a: Appearance, feld: string, wert: string): Appearance {
  const next: Record<string, unknown> = { ...a };
  if (feld.startsWith('table.')) {
    const schluessel = feld.slice(6);
    const tabelle: Record<string, unknown> = { ...((a.table as Record<string, unknown>) ?? {}) };
    if (wert) tabelle[schluessel] = wert;
    else delete tabelle[schluessel];
    if (Object.keys(tabelle).length > 0) next['table'] = tabelle;
    else delete next['table'];
    return next as Appearance;
  }
  if (wert) next[feld] = wert;
  else delete next[feld];
  return next as Appearance;
}

/** Set the look generation in the draft or — with `undefined` — remove it (ADR 0474). */
function setzeGeneration(a: Appearance, generation: number | undefined): Appearance {
  const next: Appearance = { ...a };
  if (generation === undefined) delete next.generation;
  else next.generation = generation;
  return next;
}

/**
 * Set the style in the draft (ADR 0488). “sachlich” (matter-of-fact) is the default: if the app never had a style,
 * it stays without an entry — otherwise it is explicitly there (the same way back as with the generation).
 */
function setzeStil(a: Appearance, stil: Stil, gespeichert: Appearance): Appearance {
  const next: Appearance = { ...a };
  if (stil === 'sachlich' && gespeichert.stil === undefined) delete next.stil;
  else next.stil = stil;
  return next;
}

const SHELL_STILE: ShellStil[] = ['klassisch', 'hell', 'getoent', 'verlauf'];
type ShellFarbFeld = 'akzent' | 'akzentDunkel' | 'rahmen';

/**
 * Change the shell setting in the draft (ADR 0540). If it is not there yet, the change starts from the
 * default of new installations (“Getönt” (tinted) in Morfira) — that is what the admin currently sees. Empty colors
 * are dropped; the style is always explicitly there, because without it the setting would mean “Klassisch” (classic).
 */
function setzeShell(a: Appearance, aendern: (s: ShellEinstellung) => ShellEinstellung): Appearance {
  const basis: ShellEinstellung = a.shell ?? {
    stil: SHELL_VORGABE.stil,
    farben: { ...SHELL_VORGABE.farben },
  };
  const neu = aendern({ ...basis, farben: { ...basis.farben } });
  const farben = Object.fromEntries(
    Object.entries(neu.farben ?? {}).filter(([, v]) => typeof v === 'string' && v !== '')
  );
  const shell: ShellEinstellung = { stil: neu.stil ?? basis.stil ?? 'klassisch' };
  if (neu.textur && neu.textur !== 'keine') shell.textur = neu.textur;
  if (Object.keys(farben).length > 0) shell.farben = farben;
  return { ...a, shell };
}

/** Without a setting: back to the default of new installations. */
function ohneShell(a: Appearance): Appearance {
  const next: Appearance = { ...a };
  delete next.shell;
  return next;
}

/** The contrast findings as rows — for the apps' accent color and for the shell. */
function Befundliste({ befunde, testid }: { befunde: ContrastFinding[]; testid: string }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  return (
    <ul className="space-y-1" data-testid={testid}>
      {befunde.map((b) => (
        <li
          key={`${b.scheme}-${b.key}`}
          className="flex items-baseline gap-2 text-xs"
          data-ok={b.ok ? 'ja' : 'nein'}
        >
          <span
            className={
              b.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
            }
          >
            {b.ok ? '✓' : '!'}
          </span>
          <span className="text-content-muted">
            {t(`appearance.contrast.${b.key}`)} · {t(`appearance.scheme.${b.scheme}`)}
          </span>
          <span className="ml-auto font-mono text-content-subtle">
            {b.ratio.toLocaleString(locale, { minimumFractionDigits: 1 })}:1
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Small preview of a style on the control's tile: page background, a card with title, number and
 * badge — computed with the same tokens as the app (`appearanceToCssVars`), always light, so that
 * the two tiles are comparable side by side; the large preview shows light and dark.
 */
function StilMiniatur({ appearance, stil }: { appearance: Appearance; stil: Stil }) {
  const { t } = useTranslation();
  const bild: Appearance = { ...appearance, generation: OPTIK_GENERATION_AKTUELL, stil };
  const vars = {
    ...appearanceToCssVars(bild, 'light'),
    ...stilToCssVarsAbgeschlossen(bild, 'light'),
  } as React.CSSProperties;
  return (
    <span aria-hidden className={`block ${SEITENGRUND} rounded-md p-2.5`} style={vars}>
      <span className={`block ${ABSCHNITT_FLAECHE} px-2.5 py-2`}>
        <span className="block text-[length:var(--abschnitt-titel-groesse,15px)] leading-5 [font-weight:var(--abschnitt-titel-gewicht,600)] text-content">
          {t('appearance.stil.vorschau')}
        </span>
        <span className="mt-1 flex items-center gap-2">
          <span className="text-[length:var(--kachel-zahl-groesse,26px)] font-semibold leading-none text-content tabular-nums">
            42
          </span>
          <span className="rounded-[var(--plakette-rundung,4px)] bg-surface-muted px-1.5 py-0.5 text-[11px] text-content-muted">
            {t('appearance.preview.kpiOpen')}
          </span>
        </span>
      </span>
    </span>
  );
}

export function AdminAppearance() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [bereich, setBereich] = useState<Bereich>({ art: 'instanz' });
  const [entwurf, setEntwurf] = useState<Appearance>({});
  const [zeigeVorher, setZeigeVorher] = useState(false);
  const [fehler, setFehler] = useState('');
  const [gespeichert, setGespeichert] = useState(false);
  /** Compiled stylesheet from the power-user door — the preview shows it before it is released. */
  const [stylesheetCss, setStylesheetCss] = useState<string | undefined>(undefined);
  const istSuperAdmin = useAuthStore((s) => s.user?.isSuperAdmin ?? false);

  const { data: branding } = useQuery({
    queryKey: ['admin-instance-settings'],
    queryFn: () => api.get<{ data: BrandingAntwort }>('/api/admin/instance-settings'),
    select: (r) => r.data,
  });
  const { data: apps } = useQuery({
    queryKey: ['admin-apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/admin/apps'),
    select: (r) => r.data,
  });

  const instanzBild: Appearance = useMemo(() => branding?.appearance ?? {}, [branding]);
  const aktuelleApp = bereich.art === 'app' ? apps?.find((a) => a.id === bereich.id) : undefined;
  const gespeichertesBild: Appearance = useMemo(
    () =>
      bereich.art === 'instanz' ? instanzBild : ((aktuelleApp?.meta.theme ?? {}) as Appearance),
    [bereich.art, instanzBild, aktuelleApp]
  );

  useEffect(() => {
    setEntwurf(gespeichertesBild);
    setFehler('');
  }, [gespeichertesBild]);

  /** What the draft **actually** yields — including inheritance, when an app is being edited. */
  const wirksam = useMemo(
    () =>
      bereich.art === 'instanz'
        ? resolveAppearance(undefined, entwurf)
        : resolveAppearance(instanzBild, entwurf),
    [bereich.art, entwurf, instanzBild]
  );
  const wirksamGespeichert = useMemo(
    () =>
      bereich.art === 'instanz'
        ? resolveAppearance(undefined, gespeichertesBild)
        : resolveAppearance(instanzBild, gespeichertesBild),
    [bereich.art, gespeichertesBild, instanzBild]
  );
  const befunde = useMemo(() => checkAppearanceContrast(wirksam), [wirksam]);
  const dunkelAkzentFehlt = befunde.some(
    (b) => b.scheme === 'dark' && b.key === 'accentOnSurface' && !b.ok
  );

  const veraendert = JSON.stringify(entwurf) !== JSON.stringify(gespeichertesBild);
  const uebernehmeVorschau = useCallback((css: string | undefined) => setStylesheetCss(css), []);

  const speichern = useMutation({
    mutationFn: async () => {
      const satz = Object.keys(entwurf).length > 0 ? entwurf : null;
      if (bereich.art === 'instanz') {
        await api.put('/api/admin/instance-settings', { appearance: satz });
      } else {
        const app = apps?.find((a) => a.id === bereich.id);
        if (!app) throw new Error('App nicht gefunden');
        // `meta` is written as a whole — icon, color and description must travel along,
        // otherwise saving here also deletes the app's identification.
        const meta = { ...app.meta, ...(satz ? { theme: satz } : {}) };
        if (!satz) delete (meta as Record<string, unknown>)['theme'];
        await api.put(`/api/admin/apps/${bereich.id}`, { meta });
      }
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['admin-instance-settings'] }),
        qc.invalidateQueries({ queryKey: ['branding'] }),
        qc.invalidateQueries({ queryKey: ['admin-apps'] }),
        qc.invalidateQueries({ queryKey: ['apps'] }),
      ]);
      setGespeichert(true);
      setTimeout(() => setGespeichert(false), 2500);
    },
    onError: (e) => setFehler(apiErrorLine(e, t)),
  });

  /** Label of the inheritance on an empty control — the cascade made visible. */
  const erbe = (feld: string): string | null => {
    if (bereich.art !== 'app') return null;
    const geerbt = lies(resolveAppearance(instanzBild, {}), feld);
    if (!geerbt) return null;
    // `density` shares the value labels with the table set — it **is** the row height.
    const beschriftung =
      feld.startsWith('table.') || feld === 'density'
        ? t(`appearance.tableValue.${geerbt}`, { defaultValue: geerbt })
        : t(`appearance.value.${feld}.${geerbt}`, { defaultValue: geerbt });
    return t('appearance.inherited', { wert: beschriftung });
  };

  const Auswahl = ({ feld }: { feld: AuswahlFeld }) => {
    const geerbt = erbe(feld);
    return (
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-content-strong">
          {t(`appearance.field.${feld}`)}
        </span>
        <select
          value={lies(entwurf, feld)}
          onChange={(e) => setEntwurf((v) => setze(v, feld, e.target.value))}
          className={eingabe}
          data-testid={`appearance-${feld}`}
        >
          <option value="">{geerbt ?? t('appearance.unset')}</option>
          {AUSWAHL[feld].map((o) => (
            <option key={o} value={o}>
              {feld.startsWith('table.') || feld === 'density'
                ? t(`appearance.tableValue.${o}`, { defaultValue: o })
                : t(`appearance.value.${feld}.${o}`, { defaultValue: o })}
            </option>
          ))}
        </select>
      </label>
    );
  };

  const Farbe = ({ feld }: { feld: 'accent' | 'accentDark' }) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-content-strong">
        {t(`appearance.field.${feld}`)}
      </span>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={lies(entwurf, feld) || (feld === 'accentDark' ? '#60a5fa' : '#2563eb')}
          onChange={(e) => setEntwurf((v) => setze(v, feld, e.target.value))}
          className="h-8 w-12 shrink-0 cursor-pointer rounded border border-edge-strong"
          data-testid={`appearance-${feld}`}
        />
        <span className="truncate text-xs text-content-subtle">
          {lies(entwurf, feld) || erbe(feld) || t('appearance.unset')}
        </span>
        {lies(entwurf, feld) && (
          <button
            type="button"
            onClick={() => setEntwurf((v) => setze(v, feld, ''))}
            className="ml-auto text-xs text-content-subtle hover:text-content-strong"
          >
            {t('appearance.reset')}
          </button>
        )}
      </div>
    </label>
  );

  /**
   * The app's look generation (ADR 0474): switch and back, as part of the draft — before/
   * after shows the change, saving applies it. What the current generation visibly
   * changes is in `OPTIK_GENERATIONEN`; if the list is empty, the form says exactly that.
   */
  const OptikAbschnitt = () => {
    if (bereich.art !== 'app' || !aktuelleApp) return null;
    const gen = optikGeneration(entwurf);
    const sichtbar = optikGenerationSichtbar(OPTIK_GENERATION_AKTUELL);
    // Back means “as saved without an entry” if the app never had one — otherwise explicitly 1.
    const zurueck = () =>
      setEntwurf((v) =>
        gespeichertesBild.generation === undefined
          ? setzeGeneration(v, undefined)
          : setzeGeneration(v, OPTIK_GENERATION_GRUND)
      );
    return (
      <section
        className="rounded-xl border border-edge bg-surface p-4"
        data-testid="appearance-generation"
        data-generation={gen}
      >
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-content-subtle">
          {t('appearance.generation.title')}
        </h2>
        {aktuelleApp.systemKey ? (
          <p className="text-sm text-content-muted">{t('appearance.generation.bestandteil')}</p>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-content-strong">
              {gen >= OPTIK_GENERATION_AKTUELL
                ? t('appearance.generation.istAktuell', { nummer: gen })
                : t('appearance.generation.istAlt', { nummer: gen })}
            </p>
            {sichtbar.length === 0 ? (
              <p
                className="text-xs text-content-subtle"
                data-testid="appearance-generation-wirkung"
              >
                {t('appearance.generation.nochNichtsSichtbar')}
              </p>
            ) : (
              // One sentence per group, the individual sentences expandable (ADR 0495) — sixteen paragraphs were
              // a wall that nobody reads.
              <>
                <ul
                  className="list-disc space-y-0.5 pl-4 text-xs text-content-muted"
                  data-testid="appearance-generation-wirkung"
                >
                  {optikGenerationGruppen(OPTIK_GENERATION_AKTUELL).map((gruppe) => (
                    <li key={gruppe.name}>{t(gruppe.text)}</li>
                  ))}
                </ul>
                <details className="text-xs text-content-muted">
                  <summary className="cursor-pointer text-content-subtle">
                    {t('appearance.generation.einzeln')}
                  </summary>
                  <ul
                    className="mt-1 list-disc space-y-0.5 pl-4"
                    data-testid="appearance-generation-einzeln"
                  >
                    {sichtbar.map((schluessel) => (
                      <li key={schluessel}>{t(`appearance.generation.change.${schluessel}`)}</li>
                    ))}
                  </ul>
                </details>
              </>
            )}
            {gen < OPTIK_GENERATION_AKTUELL ? (
              <button
                type="button"
                onClick={() => setEntwurf((v) => setzeGeneration(v, OPTIK_GENERATION_AKTUELL))}
                className="rounded-lg border border-edge-strong px-3 py-1.5 text-sm font-medium text-content-strong hover:bg-surface-muted"
                data-testid="appearance-generation-umstellen"
              >
                {t('appearance.generation.umstellen')}
              </button>
            ) : (
              <button
                type="button"
                onClick={zurueck}
                className="rounded-lg border border-edge-strong px-3 py-1.5 text-sm text-content-strong hover:bg-surface-muted"
                data-testid="appearance-generation-zurueck"
              >
                {t('appearance.generation.zurueck')}
              </button>
            )}
            {optikGeneration(entwurf) !== optikGeneration(gespeichertesBild) && (
              <p className="text-xs text-content-subtle">{t('appearance.generation.entwurf')}</p>
            )}
          </div>
        )}
      </section>
    );
  };

  /**
   * The app's style (ADR 0488): one control, two ready-made settings. Changes the draft — the preview
   * shows it light and dark —, only saving writes. Locked in generation 1: it has no effect there.
   */
  const StilAbschnitt = () => {
    if (bereich.art !== 'app' || !aktuelleApp) return null;
    const gewaehlt = appStil(entwurf);
    const wirkt = stilWirkt(entwurf) && !aktuelleApp.systemKey;
    return (
      <section
        className="rounded-xl border border-edge bg-surface p-4"
        data-testid="appearance-stil"
        data-stil={gewaehlt}
      >
        <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-content-subtle">
          {t('appearance.stil.title')}
        </h2>
        <p className="mb-3 text-xs text-content-muted">{t('appearance.stil.intro')}</p>
        <div
          role="radiogroup"
          aria-label={t('appearance.stil.title')}
          className="grid grid-cols-2 gap-2"
        >
          {STILE.map((stil) => (
            <button
              key={stil}
              type="button"
              role="radio"
              aria-checked={gewaehlt === stil}
              disabled={!wirkt}
              onClick={() => setEntwurf((v) => setzeStil(v, stil, gespeichertesBild))}
              className={`flex flex-col gap-2 rounded-lg border p-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${
                gewaehlt === stil
                  ? 'border-blue-600 ring-1 ring-blue-600'
                  : 'border-edge-strong hover:bg-surface-muted'
              }`}
              data-testid={`appearance-stil-${stil}`}
            >
              <StilMiniatur appearance={wirksam} stil={stil} />
              <span className="text-sm font-medium text-content-strong">
                {t(`appearance.stil.value.${stil}`)}
              </span>
              <span className="text-xs leading-4 text-content-muted">
                {t(`appearance.stil.beschreibung.${stil}`)}
              </span>
            </button>
          ))}
        </div>
        {aktuelleApp.systemKey ? (
          <p className="mt-2 text-xs text-content-subtle">{t('appearance.stil.bestandteil')}</p>
        ) : !stilWirkt(entwurf) ? (
          <p className="mt-2 text-xs text-content-subtle" data-testid="appearance-stil-gesperrt">
            {t('appearance.stil.nurAktuell')}
          </p>
        ) : (
          appStil(entwurf) !== appStil(gespeichertesBild) && (
            <p className="mt-2 text-xs text-content-subtle">{t('appearance.stil.entwurf')}</p>
          )
        )}
      </section>
    );
  };

  /**
   * Menu and header (ADR 0540): instance only — the shell never takes its color
   * from the app (E2). Four style tiles with the real shell in miniature, the color setting (Morfira
   * first, then the presets, above them free colors, E5) and the contrast row from `resolveShell`.
   */
  const ShellAbschnitt = () => {
    if (bereich.art !== 'instanz') {
      return (
        <p
          className="rounded-xl border border-edge bg-surface p-4 text-xs text-content-muted"
          data-testid="appearance-shell-hinweis"
        >
          {t('appearance.shell.nurInstanz')}
        </p>
      );
    }
    const einstellung = entwurf.shell;
    const gewaehlt: ShellStil =
      einstellung?.stil ?? (einstellung ? 'klassisch' : SHELL_VORGABE.stil);
    const farben = einstellung ? (einstellung.farben ?? {}) : SHELL_VORGABE.farben;
    const wirksameFarben = shellFarben(entwurf);
    const shellBefundeListe = checkShellContrast(entwurf);
    const rahmenWirkt = gewaehlt === 'getoent' || gewaehlt === 'verlauf';
    const FarbFeld = ({ feld }: { feld: ShellFarbFeld }) => {
      const eigen = farben[feld];
      const geltend = wirksameFarben[feld];
      return (
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-content-strong">
            {t(`appearance.shell.farbe.${feld}`)}
          </span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={eigen ?? geltend ?? '#1c2541'}
              onChange={(e) =>
                setEntwurf((v) =>
                  setzeShell(v, (s) => ({ ...s, farben: { ...s.farben, [feld]: e.target.value } }))
                )
              }
              className="h-8 w-12 shrink-0 cursor-pointer rounded border border-edge-strong"
              data-testid={`appearance-shell-${feld}`}
            />
            <span className="truncate text-xs text-content-subtle">
              {eigen ??
                (geltend
                  ? t('appearance.shell.ausSetting', { wert: geltend })
                  : t('appearance.shell.abgeleitet'))}
            </span>
            {eigen && (
              <button
                type="button"
                onClick={() =>
                  setEntwurf((v) =>
                    setzeShell(v, (s) => ({ ...s, farben: { ...s.farben, [feld]: '' } }))
                  )
                }
                className="ml-auto text-xs text-content-subtle hover:text-content-strong"
                data-testid={`appearance-shell-${feld}-reset`}
              >
                {t('appearance.reset')}
              </button>
            )}
          </div>
        </label>
      );
    };
    return (
      <section
        className="rounded-xl border border-edge bg-surface p-4"
        data-testid="appearance-shell"
        data-stil={gewaehlt}
      >
        <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-content-subtle">
          {t('appearance.shell.title')}
        </h2>
        <p className="mb-3 text-xs text-content-muted">{t('appearance.shell.intro')}</p>
        <div
          role="radiogroup"
          aria-label={t('appearance.shell.title')}
          className="grid grid-cols-2 gap-2"
        >
          {SHELL_STILE.map((stil) => (
            <button
              key={stil}
              type="button"
              role="radio"
              aria-checked={gewaehlt === stil}
              onClick={() => setEntwurf((v) => setzeShell(v, (s) => ({ ...s, stil })))}
              className={`flex flex-col gap-1.5 rounded-lg border p-1.5 text-left ${
                gewaehlt === stil
                  ? 'border-blue-600 ring-1 ring-blue-600'
                  : 'border-edge-strong hover:bg-surface-muted'
              }`}
              data-testid={`appearance-shell-stil-${stil}`}
            >
              <ShellBild appearance={entwurf} scheme="light" stil={stil} klein />
              <span className="px-0.5 text-sm font-medium text-content-strong">
                {t(`appearance.shell.stil.${stil}`)}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs leading-4 text-content-muted">
          {t(`appearance.shell.beschreibung.${gewaehlt}`)}
        </p>

        {/* Texture (ADR 0541): an extra for all styles, default “keine” (none); the preview on the right shows it. */}
        <div className="mt-4">
          <span className="mb-1 block text-sm font-medium text-content-strong">
            {t('appearance.shell.textur.title')}
          </span>
          <div
            role="radiogroup"
            aria-label={t('appearance.shell.textur.title')}
            className="inline-flex w-full overflow-hidden rounded-lg border border-edge-strong text-xs"
            data-testid="appearance-shell-textur"
          >
            {SHELL_TEXTUREN.map((textur) => {
              const an = (einstellung?.textur ?? 'keine') === textur;
              return (
                <button
                  key={textur}
                  type="button"
                  role="radio"
                  aria-checked={an}
                  onClick={() =>
                    setEntwurf((v) =>
                      setzeShell(v, (s) => ({
                        ...s,
                        textur: textur === 'keine' ? undefined : textur,
                      }))
                    )
                  }
                  className={`flex-1 px-1.5 py-1.5 ${
                    an ? 'bg-blue-600 text-white' : 'text-content-muted hover:bg-surface-muted'
                  }`}
                  data-testid={`appearance-shell-textur-${textur}`}
                >
                  {t(`appearance.shell.textur.${textur}`)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-content-strong">
              {t('appearance.shell.setting')}
            </span>
            <select
              value={farben.preset ?? ''}
              onChange={(e) =>
                setEntwurf((v) =>
                  setzeShell(v, (s) => ({ ...s, farben: { ...s.farben, preset: e.target.value } }))
                )
              }
              className={eingabe}
              data-testid="appearance-shell-preset"
            >
              <option value="morfira">{t('appearance.shell.morfira')}</option>
              {/* `morfira` is at the top with ink and amber (`shellFarben` takes precedence); an app preset
                  of the same name (ADR 0544) would otherwise appear a second time. */}
              {APPEARANCE_PRESETS.filter((p) => p.key !== 'morfira').map((p) => (
                <option key={p.key} value={p.key}>
                  {t(`manageApps.preset_${p.key.replace(/-/g, '_')}`)}
                </option>
              ))}
              <option value="">{t('appearance.shell.instanzAkzent')}</option>
            </select>
          </label>
          <FarbFeld feld="akzent" />
          <FarbFeld feld="akzentDunkel" />
          <FarbFeld feld="rahmen" />
          {!rahmenWirkt && (
            <p className="text-xs text-content-subtle">{t('appearance.shell.rahmenNurDunkel')}</p>
          )}
        </div>

        <div className="mt-4">
          <h3 className="mb-1.5 text-xs font-medium text-content-strong">
            {t('appearance.shell.kontrast')}
          </h3>
          <Befundliste befunde={shellBefundeListe} testid="appearance-shell-kontrast" />
          {shellBefundeListe.some((b) => !b.ok) && (
            <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
              {t('appearance.contrastHint')}
            </p>
          )}
        </div>

        <div className="mt-3 text-xs text-content-subtle">
          {einstellung ? (
            <button
              type="button"
              onClick={() => setEntwurf(ohneShell)}
              className="hover:text-content-strong"
              data-testid="appearance-shell-vorgabe"
            >
              {t('appearance.shell.zurVorgabe')}
            </button>
          ) : (
            <span data-testid="appearance-shell-ist-vorgabe">
              {t('appearance.shell.istVorgabe')}
            </span>
          )}
        </div>
      </section>
    );
  };

  // A built-in part (ADR 0450): the server rejects every save of its appearance
  // (`SYSTEM_APP_PROTECTED`, only re-enabling is allowed). The controls show the state, locked —
  // before, they stood open, and only saving failed (ADR 0495).
  const gesperrt = bereich.art === 'app' && !!aktuelleApp?.systemKey;

  return (
    <AdminPageShell scope="instance" intro={t('appearance.intro')} width="full">
      {/* Scope */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setBereich({ art: 'instanz' })}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
            bereich.art === 'instanz'
              ? 'bg-blue-600 text-white'
              : 'border border-edge-strong text-content-strong'
          }`}
          data-testid="appearance-scope-instance"
        >
          {t('appearance.scopeInstance')}
        </button>
        <select
          value={bereich.art === 'app' ? String(bereich.id) : ''}
          onChange={(e) =>
            setBereich(
              e.target.value ? { art: 'app', id: Number(e.target.value) } : { art: 'instanz' }
            )
          }
          className={`${eingabe} w-56`}
          data-testid="appearance-scope-app"
        >
          <option value="">{t('appearance.scopeAppPlaceholder')}</option>
          {(apps ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* Controls */}
        <div className="w-full shrink-0 space-y-5 lg:w-80">
          <ShellAbschnitt />
          <OptikAbschnitt />
          <StilAbschnitt />
          {gesperrt && (
            <p
              className="rounded-xl border border-edge bg-surface p-4 text-sm text-content-muted"
              data-testid="appearance-bestandteil"
            >
              {t('appearance.gesperrtBestandteil')}
            </p>
          )}
          <fieldset
            disabled={gesperrt}
            className="m-0 min-w-0 space-y-5 border-0 p-0 disabled:opacity-60"
            data-testid="appearance-regler"
          >
            <section className="rounded-xl border border-edge bg-surface p-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-content-subtle">
                {t('appearance.groupColor')}
              </h2>
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-content-strong">
                    {t('appearance.field.preset')}
                  </span>
                  <select
                    value={entwurf.preset ?? ''}
                    onChange={(e) => {
                      const key = e.target.value;
                      const p = APPEARANCE_PRESETS.find((x) => x.key === key);
                      // A preset prefills, it does not lock: whoever changes a value afterward
                      // wins over it (cascade, ADR 0091).
                      setEntwurf((v) =>
                        p
                          ? {
                              ...v,
                              preset: p.key,
                              accent: p.accent,
                              accentDark: p.accentDark,
                              neutral: p.neutral,
                              colorScheme: p.colorScheme,
                            }
                          : setze(v, 'preset', '')
                      );
                    }}
                    className={eingabe}
                    data-testid="appearance-preset"
                  >
                    <option value="">{t('appearance.unset')}</option>
                    {APPEARANCE_PRESETS.map((p) => (
                      <option key={p.key} value={p.key}>
                        {t(`manageApps.preset_${p.key.replace(/-/g, '_')}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <Farbe feld="accent" />
                {(dunkelAkzentFehlt || entwurf.accentDark) && <Farbe feld="accentDark" />}
                <Auswahl feld="neutral" />
                <Auswahl feld="colorScheme" />
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-content-strong">
                    {t('appearance.field.fontFamily')}
                  </span>
                  <input
                    type="text"
                    value={entwurf.fontFamily ?? ''}
                    onChange={(e) => setEntwurf((v) => setze(v, 'fontFamily', e.target.value))}
                    placeholder={erbe('fontFamily') ?? 'Inter, system-ui, sans-serif'}
                    className={eingabe}
                    data-testid="appearance-fontFamily"
                  />
                </label>
              </div>
            </section>

            <section className="rounded-xl border border-edge bg-surface p-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-content-subtle">
                {t('appearance.groupTable')}
              </h2>
              <div className="space-y-3">
                <Auswahl feld="density" />
                <Auswahl feld="table.zebra" />
                <Auswahl feld="table.grid" />
                <Auswahl feld="table.header" />
                <Auswahl feld="table.rowHover" />
                <Auswahl feld="table.numberFont" />
              </div>
            </section>
          </fieldset>

          {/* Contrast check */}
          <section className="rounded-xl border border-edge bg-surface p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-content-subtle">
              {t('appearance.contrastTitle')}
            </h2>
            {befunde.length === 0 ? (
              <p className="text-xs text-content-subtle">{t('appearance.contrastNone')}</p>
            ) : (
              <Befundliste befunde={befunde} testid="appearance-contrast" />
            )}
            {befunde.some((b) => !b.ok) && (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                {t('appearance.contrastHint')}
              </p>
            )}
          </section>

          {fehler && (
            <p className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-2 text-xs text-red-700 dark:text-red-300">
              {fehler}
            </p>
          )}

          {istSuperAdmin && !gesperrt && (
            <StylesheetEditor
              appId={bereich.art === 'app' ? bereich.id : null}
              appSlug={bereich.art === 'app' ? (aktuelleApp?.slug ?? null) : null}
              onPreview={uebernehmeVorschau}
            />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => speichern.mutate()}
              disabled={!veraendert || speichern.isPending || gesperrt}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
              data-testid="appearance-save"
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              onClick={() => setEntwurf(gespeichertesBild)}
              disabled={!veraendert}
              className="rounded-lg border border-edge-strong px-3 py-2 text-sm text-content-strong disabled:opacity-40"
            >
              {t('appearance.discard')}
            </button>
            {gespeichert && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400">
                {t('appearance.saved')}
              </span>
            )}
          </div>
        </div>

        {/* Preview */}
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-content-subtle">
              {t('appearance.previewTitle')}
            </span>
            <div className="ml-auto inline-flex overflow-hidden rounded-lg border border-edge-strong text-xs">
              {([false, true] as const).map((vorher) => (
                <button
                  key={String(vorher)}
                  type="button"
                  onClick={() => setZeigeVorher(vorher)}
                  disabled={!veraendert && vorher}
                  className={`px-2.5 py-1 ${
                    zeigeVorher === vorher
                      ? 'bg-blue-600 text-white'
                      : 'text-content-muted disabled:opacity-40'
                  }`}
                  data-testid={`appearance-toggle-${vorher ? 'before' : 'after'}`}
                >
                  {t(vorher ? 'appearance.before' : 'appearance.after')}
                </button>
              ))}
            </div>
          </div>
          {bereich.art === 'instanz' && (
            <ShellVorschau appearance={zeigeVorher ? gespeichertesBild : entwurf} />
          )}
          <AppearancePreview
            appearance={zeigeVorher ? wirksamGespeichert : wirksam}
            css={zeigeVorher ? undefined : stylesheetCss}
            scope={bereich.art === 'app' ? aktuelleApp?.slug : 'vorschau'}
          />
        </div>
      </div>
    </AdminPageShell>
  );
}
