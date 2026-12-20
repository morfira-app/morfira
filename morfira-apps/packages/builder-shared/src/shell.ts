/**
 * Colors of the shell from the appearance of the **instance** (ADR 0538, 0539).
 *
 * Menu column, app bar and header bar belong to the instance (E2): they are colored by its
 * `shell` setting (style + color setting), never by the open app. Computation is in OKLCH with
 * **fixed lightness** per role — of the color setting only hue and capped chroma count. The fact
 * that the admin may choose the colors freely (E5) rests on this: the menu text stays
 * readable at every hue, a test recomputes it for all hues.
 *
 * Values that can be measured, instead of `color-mix` in the stylesheet (like `--accent-contrast`, ADR 0091).
 */
import {
  APPEARANCE_PRESETS,
  NEUTRAL_RAMPS,
  contrastRatio,
  hexToOklch,
  mixHex,
  oklchToHex,
  type ContrastFinding,
  type NeutralRamp,
} from './appearance.js';

export type ShellStil = 'klassisch' | 'hell' | 'getoent' | 'verlauf';
export type ShellTextur = 'keine' | 'koernung' | 'punkte' | 'linien';
export const SHELL_TEXTUREN: readonly ShellTextur[] = ['keine', 'koernung', 'punkte', 'linien'];

/** The setting as it stands in `ui.appearance.shell` (shape from `@morfira/zod-schemas`). */
export interface ShellEinstellung {
  stil?: ShellStil | undefined;
  textur?: ShellTextur | undefined;
  farben?:
    | {
        preset?: string | undefined;
        akzent?: string | undefined;
        akzentDunkel?: string | undefined;
        rahmen?: string | undefined;
      }
    | undefined;
}

/** What `resolveShell` reads from the instance default. */
export interface ShellQuelle {
  accent?: string | undefined;
  accentDark?: string | undefined;
  neutral?: NeutralRamp | undefined;
  shell?: ShellEinstellung | undefined;
}

/**
 * The color setting from the logo mark (E4): ink colors the frame, amber is the accent. In the
 * dark the same amber — on a dark ground it carries without adjustment.
 */
export const MORFIRA_FARBEN = {
  akzent: '#e8a33d',
  akzentDunkel: '#e8a33d',
  rahmen: '#1c2541',
  neutral: 'slate' as NeutralRamp,
};

/** Default without a setting — new installations only; existing data carries `klassisch` (migration 301). */
export const SHELL_VORGABE: { stil: ShellStil; farben: NonNullable<ShellEinstellung['farben']> } = {
  stil: 'getoent',
  farben: { preset: 'morfira' },
};

/** Stroke and symbol of the active entry: light enough for a dark column. */
const MARKE_L = 0.8;
const AKTIV_L = 0.72;
const AKTIV_DECKKRAFT = 0.2;
const BUNTHEIT_MAX = 0.16;
/** A custom frame color applies literally up to this lightness (above it, light text tips over). */
const RAHMEN_L_MAX = 0.32;
/** Highest chroma of the frame — above it the whole column becomes garish. */
const RAHMEN_C_MAX = 0.12;
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/** Text of the shell (WCAG 1.4.3) and stroke/symbol of the active entry as a control (1.4.11). */
export const SHELL_SCHRIFT_KONTRAST = 4.5;
export const SHELL_MARKE_KONTRAST = 3;

function ton(l: number, c: number, h: number): string {
  return oklchToHex(`oklch(${l} ${Math.max(0, c).toFixed(4)} ${h.toFixed(2)})`) ?? '#808080';
}

/** Hex with opacity as an 8-digit hex value (CSS understands it, `contrastRatio` goes to `ueber`). */
function mitDeckkraft(hex: string, deckkraft: number): string {
  return `${hex.slice(0, 7)}${Math.round(deckkraft * 255)
    .toString(16)
    .padStart(2, '0')}`;
}

/** A semi-transparent color over a ground — for contrast calculations. */
export function ueber(farbe: string, grund: string): string {
  if (farbe.length !== 9) return farbe;
  const a = parseInt(farbe.slice(7), 16) / 255;
  return mixHex(farbe.slice(0, 7), grund, a) ?? grund;
}

export interface ShellAkzent {
  /** Stroke at the column edge and symbol of the active entry (`--shell-marke`). */
  marke: string;
  /** Ground of the active entry (`--shell-aktiv`), semi-transparent over the column. */
  aktiv: string;
}

/**
 * Stroke and ground of the active entry on a **dark** column from an accent (hex). `null`
 * if no valid accent is set — then the neutral defaults from `index.css` apply.
 */
export function shellAkzent(akzent: string | null | undefined): ShellAkzent | null {
  if (!akzent || !HEX_RE.test(akzent)) return null;
  const o = hexToOklch(akzent);
  if (!o) return null;
  return {
    marke: ton(MARKE_L, Math.min(o.c * 0.8, BUNTHEIT_MAX), o.h),
    aktiv: mitDeckkraft(ton(AKTIV_L, Math.min(o.c * 0.9, BUNTHEIT_MAX), o.h), AKTIV_DECKKRAFT),
  };
}

/**
 * The accent as a stroke on a **light** column: unchanged if it holds 3 : 1 against column and
 * active ground, otherwise darkened with the same hue and chroma until it does — amber thus becomes
 * the darker edge from E3 (ADR 0540).
 */
function markeAufHell(akzent: string, gruende: string[]): string {
  const o = hexToOklch(akzent);
  const haelt = (f: string) =>
    gruende.every((g) => (contrastRatio(f, g) ?? 0) >= SHELL_MARKE_KONTRAST);
  if (!o || haelt(akzent)) return akzent;
  for (let l = o.l - 0.01; l > 0.2; l -= 0.01) {
    const f = ton(l, o.c, o.h);
    if (haelt(f)) return f;
  }
  return ton(0.2, o.c, o.h);
}

function reihe(neutral: NeutralRamp | undefined): (stufe: number) => string {
  const r = NEUTRAL_RAMPS[neutral && NEUTRAL_RAMPS[neutral] ? neutral : 'gray'];
  return (stufe) => oklchToHex(r[stufe]!) ?? '#808080';
}

/** The effective color setting: preset, above it free colors, without both the instance's accent default. */
export function shellFarben(quelle: ShellQuelle | null | undefined): {
  akzent: string | undefined;
  akzentDunkel: string | undefined;
  rahmen: string | undefined;
  neutral: NeutralRamp | undefined;
} {
  const einstellung = quelle?.shell ?? SHELL_VORGABE;
  const f = einstellung.farben ?? {};
  const preset =
    f.preset === 'morfira'
      ? MORFIRA_FARBEN
      : (() => {
          const p = APPEARANCE_PRESETS.find((x) => x.key === f.preset);
          return p
            ? {
                akzent: p.accent,
                akzentDunkel: p.accentDark,
                rahmen: undefined,
                neutral: p.neutral,
              }
            : undefined;
        })();
  const gueltig = (v: string | undefined) => (v && HEX_RE.test(v) ? v : undefined);
  const freierAkzent = gueltig(f.akzent);
  const akzent = freierAkzent ?? preset?.akzent ?? gueltig(quelle?.accent);
  // Dark: explicitly set > belonging to the chosen accent (free: the same; preset: its
  // dark one; instance default: its dark one) > the light one.
  const zugehoerig = freierAkzent ?? (preset ? preset.akzentDunkel : gueltig(quelle?.accentDark));
  return {
    akzent,
    akzentDunkel: gueltig(f.akzentDunkel) ?? zugehoerig ?? akzent,
    rahmen: gueltig(f.rahmen) ?? preset?.rahmen,
    neutral: preset?.neutral ?? quelle?.neutral,
  };
}

export interface ShellAufloesung {
  stil: ShellStil;
  textur: ShellTextur;
  /** CSS variables for the shell wrapper. Empty = defaults from `index.css` ("Klassisch" neutral). */
  vars: Record<string, string>;
  /** Contrasts of the text on the column — basis of the contrast guard (ADR 0540) and of the test. */
  kontrast: { menue: number; rubrik: number; titel: number; aktiv: number; marke: number };
}

/** What a style delivers: variables, the surfaces under the text and the colors that stand on them. */
interface Bild {
  stil: ShellStil;
  vars: Record<string, string>;
  /** Every surface on which column text can stand (with the gradient all steps and the glow). */
  flaechen: string[];
  /** Ground of the active entry, semi-transparent over the surface. */
  aktiv: string;
  schrift: { menue: string; rubrik: string; titel: string; aktivText: string; marke: string };
}

/**
 * Resolve the instance's shell for a color scheme (ADR 0539). Without a `shell` setting
 * {@link SHELL_VORGABE} applies; "Klassisch" only sets stroke and ground of the active entry, the rest stays
 * with the grays from `index.css`. A texture (ADR 0541) adds its pattern color, and the
 * contrasts then also apply against the ground with pattern.
 */
export function resolveShell(
  quelle: ShellQuelle | null | undefined,
  scheme: 'light' | 'dark'
): ShellAufloesung {
  const bild = stilBild(quelle, scheme);
  const textur = shellTextur(quelle);
  const vars = { ...bild.vars };
  let gruende = bild.flaechen;
  if (textur !== 'keine') {
    const m = muster(bild.stil, textur, quelle, scheme);
    vars[m.variable] = m.tinte;
    gruende = [...gruende, ...bild.flaechen.map((f) => mixHex(m.farbe, f, m.mittel) ?? f)];
  }
  const min = (schrift: string, flaechen: string[]) =>
    Math.min(...flaechen.map((f) => contrastRatio(schrift, f) ?? 0));
  const s = bild.schrift;
  const aktivGruende = gruende.map((f) => ueber(bild.aktiv, f));
  return {
    stil: bild.stil,
    textur,
    vars,
    kontrast: {
      menue: min(s.menue, gruende),
      rubrik: min(s.rubrik, gruende),
      titel: min(s.titel, gruende),
      aktiv: min(s.aktivText, aktivGruende),
      marke: min(s.marke, [...gruende, ...aktivGruende]),
    },
  };
}

/** The chosen texture — without a value (also without a setting, so in the default) none. */
export function shellTextur(quelle: ShellQuelle | null | undefined): ShellTextur {
  const t = quelle?.shell?.textur;
  return t && SHELL_TEXTUREN.includes(t) ? t : 'keine';
}

/**
 * Opacity of the patterns (from the mockup) and their **mean coverage** for the contrast calculation: the
 * patterns are fine — grain, 1.4 px dots on a 12 px grid, 1.2 px lines about 30 px apart —, text
 * never stands on a single dot. Calculation is against the ground with the pattern color at this coverage,
 * generously above the area share (grain ≈ 6 %, dots and lines ≈ 1 %).
 */
const MUSTER = {
  koernung: { dunkel: 0.28, hell: 0.24, mittel: 0.1 },
  punkte: { dunkel: 0.22, hell: 0.18, mittel: 0.04 },
  linien: { dunkel: 0.28, hell: 0.2, mittel: 0.04 },
} as const;

/**
 * The pattern color of a texture (ADR 0541): on a dark column light (oklch 0.9) in the hue of the
 * color setting, on a light column the accent; the grain white or black. `mittel` is the share with
 * which the full pattern color lies over the ground on average.
 */
function muster(
  stil: ShellStil,
  textur: Exclude<ShellTextur, 'keine'>,
  quelle: ShellQuelle | null | undefined,
  scheme: 'light' | 'dark'
): { variable: string; tinte: string; farbe: string; mittel: number } {
  const D = scheme === 'dark';
  const hellSpalte = stil === 'hell' && !D;
  const farben = shellFarben(quelle);
  const akzent = D ? farben.akzentDunkel : farben.akzent;
  const o = (farben.rahmen ?? akzent) ? hexToOklch((farben.rahmen ?? akzent)!) : null;
  const m = MUSTER[textur];
  const deckkraft = hellSpalte ? m.hell : m.dunkel;
  const farbe =
    textur === 'koernung'
      ? hellSpalte
        ? '#000000'
        : '#ffffff'
      : hellSpalte
        ? (akzent ?? reihe(farben.neutral)(500))
        : ton(0.9, o ? Math.min(o.c * 0.35, 0.07) : 0.01, o?.h ?? 260);
  return {
    variable: textur === 'koernung' ? '--shell-koernung-tinte' : '--shell-textur-tinte',
    tinte: mitDeckkraft(farbe, deckkraft),
    farbe,
    mittel: deckkraft * m.mittel,
  };
}

function stilBild(quelle: ShellQuelle | null | undefined, scheme: 'light' | 'dark'): Bild {
  const D = scheme === 'dark';
  const stil: ShellStil = quelle?.shell?.stil ?? (quelle?.shell ? 'klassisch' : SHELL_VORGABE.stil);
  const farben = shellFarben(quelle);
  const akzent = D ? farben.akzentDunkel : farben.akzent;
  const a = akzent ? hexToOklch(akzent) : null;
  const vars: Record<string, string> = {};
  const n = reihe(farben.neutral);

  if (stil === 'klassisch') {
    const k = shellAkzent(akzent);
    if (k) Object.assign(vars, { '--shell-marke': k.marke, '--shell-aktiv': k.aktiv });
    // Classic: gray-800/900 (light) or gray-950 (dark), like index.css.
    const g = reihe('gray');
    return {
      stil,
      vars,
      flaechen: [D ? g(950) : g(800)],
      aktiv: k?.aktiv ?? '#ffffff1a',
      schrift: {
        menue: D ? g(400) : g(300),
        // Section dark: midpoint of gray-400 and gray-500 (index.css, ADR 0540).
        rubrik: D ? (mixHex(g(400), g(500), 0.5) ?? g(500)) : g(400),
        titel: '#ffffff',
        aktivText: '#ffffff',
        marke: k?.marke ?? g(200),
      },
    };
  }

  if (stil === 'hell') {
    const spalte = D ? n(950) : n(50);
    const rahmen = D ? n(950) : (mixHex(n(100), n(200), 0.45) ?? n(100));
    const aktiv = D
      ? (shellAkzent(akzent)?.aktiv ?? '#ffffff1a')
      : a
        ? ton(0.955, Math.min(a.c * 0.25, 0.04), a.h)
        : n(200);
    const marke = D
      ? (shellAkzent(akzent)?.marke ?? n(200))
      : akzent
        ? markeAufHell(akzent, [rahmen, spalte, aktiv])
        : n(700);
    const dunkelTon = (stufe: number, hell: number) => n(D ? stufe : hell);
    Object.assign(vars, {
      '--shell-spalte': spalte,
      '--shell-rahmen': rahmen,
      '--shell-leiste': D ? (mixHex(n(950), '#000000', 0.7) ?? n(950)) : n(100),
      '--shell-mulde': dunkelTon(900, 200),
      '--shell-linie': dunkelTon(900, 200),
      '--shell-kante': dunkelTon(800, 300),
      '--shell-titel': dunkelTon(50, 900),
      '--shell-text': dunkelTon(300, 700),
      '--shell-text-stark': dunkelTon(50, 900),
      '--shell-leise': dunkelTon(400, 600),
      '--shell-symbol': dunkelTon(400, 500),
      '--shell-hinweis': dunkelTon(500, 500),
      '--shell-gesperrt': dunkelTon(600, 400),
      '--shell-hover': dunkelTon(900, 200),
      '--shell-ueber': D ? '#ffffff0f' : mitDeckkraft(n(900), 0.06),
      '--shell-ueber-stark': D ? '#ffffff1a' : mitDeckkraft(n(900), 0.1),
      '--shell-ring': dunkelTon(50, 900),
      '--shell-app-text': dunkelTon(300, 700),
      '--shell-app-name': dunkelTon(200, 800),
      '--shell-zurueck': dunkelTon(100, 800),
      '--shell-marke': marke,
      '--shell-aktiv': aktiv,
      '--shell-flaeche-kante': D ? '#ffffff0f' : n(200),
      '--shell-flaeche-schatten': D
        ? '0 1px 2px rgb(0 0 0 / 0.3), 0 16px 40px -16px rgb(0 0 0 / 0.55)'
        : '0 1px 2px rgb(15 23 42 / 0.06), 0 8px 24px -12px rgb(15 23 42 / 0.14)',
    });
    return {
      stil,
      vars,
      flaechen: spalte === rahmen ? [spalte] : [spalte, rahmen],
      aktiv,
      schrift: {
        menue: vars['--shell-text']!,
        rubrik: vars['--shell-leise']!,
        titel: vars['--shell-titel']!,
        aktivText: vars['--shell-text-stark']!,
        marke,
      },
    };
  }

  // Tinted and gradient: frame color (color setting) or derived from the accent. A custom
  // frame color applies **literally** as long as it is dark enough for light text (ink: L 0.27);
  // a lighter one keeps hue and chroma, the style fixes the lightness (E5, spike V4).
  const roh = farben.rahmen ? hexToOklch(farben.rahmen) : null;
  const woertlich = roh !== null && roh.l <= RAHMEN_L_MAX;
  const r = roh
    ? { l: woertlich ? roh.l : 0.27, c: Math.min(roh.c, RAHMEN_C_MAX), h: roh.h }
    : null;
  const rahmenHex = r ? (woertlich ? farben.rahmen! : ton(r.l, r.c, r.h)) : undefined;
  const th = r?.h ?? a?.h ?? 260;
  const tc = r?.c ?? (a ? Math.min(a.c * 0.5, 0.09) : 0.02);
  let spalte: string;
  let flaechen: string[];
  let verlauf: string | null = null;
  if (stil === 'getoent') {
    spalte = r ? (D ? ton(r.l - 0.06, r.c * 0.9, r.h) : rahmenHex!) : ton(D ? 0.215 : 0.27, tc, th);
    flaechen = [spalte];
  } else {
    const oben = ton(D ? 0.3 : 0.34, r ? r.c * 1.25 : Math.min(tc, 0.11), th);
    const mitte = r
      ? D
        ? ton(0.215, r.c, r.h)
        : rahmenHex!
      : ton(D ? 0.215 : 0.25, Math.min(tc * 0.6, 0.06), th);
    const unten = ton(D ? 0.165 : 0.2, r ? r.c * 0.7 : Math.min(tc * 0.3, 0.028), th);
    const schein = ton(0.62, Math.min((r?.c ?? tc) * 2.2, 0.18), th);
    const scheinDeckkraft = D ? 0.15 : 0.16;
    verlauf = `radial-gradient(120% 50% at 0% 0%, ${mitDeckkraft(schein, scheinDeckkraft)}, transparent 70%), linear-gradient(180deg, ${oben} 0%, ${mitte} 50%, ${unten} 100%)`;
    spalte = mitte;
    flaechen = [ueber(mitDeckkraft(schein, scheinDeckkraft), oben), oben, mitte, unten];
  }
  const k = shellAkzent(akzent);
  const aktiv = farben.rahmen ? '#ffffff1a' : (k?.aktiv ?? '#ffffff1a');
  Object.assign(vars, {
    '--shell-spalte': spalte,
    '--shell-rahmen': spalte,
    '--shell-leiste': mixHex(spalte, '#000000', 0.8) ?? spalte,
    '--shell-mulde': mixHex(spalte, '#000000', 0.75) ?? spalte,
    '--shell-linie': '#ffffff14',
    '--shell-kante': '#ffffff24',
    '--shell-titel': ton(0.97, 0.012, th),
    '--shell-text': ton(0.87, 0.022, th),
    '--shell-text-stark': '#ffffff',
    '--shell-leise': ton(0.83, 0.04, th),
    '--shell-symbol': ton(0.76, 0.04, th),
    '--shell-hinweis': ton(0.7, 0.03, th),
    '--shell-gesperrt': ton(0.55, 0.03, th),
    '--shell-hover': '#ffffff12',
    '--shell-ueber': '#ffffff12',
    '--shell-ueber-stark': '#ffffff1f',
    '--shell-ring': '#ffffff',
    '--shell-app-text': ton(0.87, 0.022, th),
    '--shell-app-name': ton(0.97, 0.012, th),
    '--shell-zurueck': ton(0.97, 0.012, th),
    '--shell-marke': k?.marke ?? ton(0.9, 0.02, th),
    '--shell-aktiv': aktiv,
    '--shell-flaeche-kante': '#ffffff0f',
  });
  if (verlauf) vars['--shell-verlauf'] = verlauf;
  return {
    stil,
    vars,
    flaechen,
    aktiv,
    schrift: {
      menue: vars['--shell-text']!,
      rubrik: vars['--shell-leise']!,
      titel: vars['--shell-titel']!,
      aktivText: '#ffffff',
      marke: vars['--shell-marke']!,
    },
  };
}

/** Which contrast of the shell needs which threshold — order = order of the contrast row. */
const SHELL_PRUEFUNGEN = [
  ['menue', 'shellMenue', SHELL_SCHRIFT_KONTRAST],
  ['aktiv', 'shellAktiv', SHELL_SCHRIFT_KONTRAST],
  ['rubrik', 'shellRubrik', SHELL_SCHRIFT_KONTRAST],
  ['titel', 'shellTitel', SHELL_SCHRIFT_KONTRAST],
  ['marke', 'shellMarke', SHELL_MARKE_KONTRAST],
] as const;

/** Findings from an already computed resolution — pure, so the guard gets counter-checks. */
export function shellBefunde(
  kontrast: ShellAufloesung['kontrast'],
  scheme: 'light' | 'dark'
): ContrastFinding[] {
  return SHELL_PRUEFUNGEN.map(([feld, key, required]) => {
    const ratio = Math.round(kontrast[feld] * 10) / 10;
    return { key, scheme, ratio, required, ok: kontrast[feld] >= required };
  });
}

/**
 * The contrast guard of the shell (ADR 0540): menu text, active entry, section and title
 * (header bar in the frame) against 4.5 : 1, stroke and symbol of the active entry against 3 : 1 — for both
 * schemes, with the gradient at the least favorable spot. **Only for the instance:** the shell is never
 * colored by the app (E2), which is why the finding is not in `checkAppearanceContrast`, which checks an
 * app's cascade and feeds its design problems and the build assistant's tool.
 */
export function checkShellContrast(quelle: ShellQuelle | null | undefined): ContrastFinding[] {
  return (['light', 'dark'] as const).flatMap((scheme) =>
    shellBefunde(resolveShell(quelle, scheme).kontrast, scheme)
  );
}
