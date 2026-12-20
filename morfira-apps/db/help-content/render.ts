/**
 * Shared types + renderer for the help generation. Produces from a HelpSpec a Markdown
 * with the fixed structure (Ueberblick · Optionen & Parameter · Beispiele · Tipps · Verwandtes — overview, options and parameters, examples, tips, related).
 * Used by db/generate-help-docs.ts; the generated files are canonical afterwards.
 *
 * Two languages (Mehrsprachigkeit AP6, ADR 0060): the specs are German; the English spec is the
 * German one with the translation overlay applied (`i18n.ts`). The fixed phrases of the structure
 * (headings, table head) come from `RENDER_PHRASES` — no German phrase reaches an English file.
 */

/** Languages of the help. Local copy of `HELP_LANGUAGES` (@morfira/zod-schemas) — db/ runs without workspace resolution; guard: help-zweisprachig.test.ts. */
export const HELP_LANGS = ['de', 'en'] as const;
export type HelpLang = (typeof HELP_LANGS)[number];

/** The fixed phrases of a rendered help document, per language. */
export interface RenderPhrases {
  overview: string;
  constraints: string;
  params: string;
  /** Header row + separator row of the parameter table. */
  tableHead: string;
  /** Cell text of a required parameter. */
  required: string;
  noParams: string;
  examples: string;
  example: (n: number) => string;
  tips: string;
  details: string;
  related: string;
}

export const RENDER_PHRASES: Record<HelpLang, RenderPhrases> = {
  de: {
    overview: 'Überblick',
    constraints: 'Voraussetzungen & Grenzen',
    params: 'Optionen & Parameter',
    tableHead:
      '| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |\n' +
      '|--------|-----------|-----|---------|----------|--------------|',
    required: 'ja',
    noParams: '_Dieses Element hat keine eigenen Konfigurationsfelder._',
    examples: 'Beispiele',
    example: (n) => `Beispiel ${n}`,
    tips: 'Tipps & Stolperfallen',
    details: 'Vertiefung',
    related: 'Verwandte Elemente',
  },
  en: {
    overview: 'Overview',
    constraints: 'Requirements & limits',
    params: 'Options & parameters',
    tableHead:
      '| Option | Key | Type | Required | Default | Description |\n' +
      '|--------|-----|------|----------|---------|-------------|',
    required: 'yes',
    noParams: '_This element has no configuration fields of its own._',
    examples: 'Examples',
    example: (n) => `Example ${n}`,
    tips: 'Tips & pitfalls',
    details: 'In depth',
    related: 'Related elements',
  },
};

export interface ParamRow {
  /** Display name of the option (column “Option”). Empty ⇒ the key is displayed. */
  label?: string;
  /** Config key, e.g. `query` or `config.columns`. */
  key: string;
  /** Type hint, e.g. `string`, `number`, `boolean`, `string[]`, `Objekt`. */
  type: string;
  required: boolean;
  /** Default value (as text). Empty ⇒ “–”. */
  default?: string;
  desc: string;
}

export interface HelpExample {
  title: string;
  /** Markdown body (text + code blocks). */
  body: string;
}

/** Collapsed deep dive (ADR 0060) — rendered as a `<details><summary>` block. */
export interface HelpDetail {
  /** Visible title of the collapsed section. */
  title: string;
  /**
   * Markdown body. NO H1–H3 headings (TOC convention, ADR 0060; H4+ allowed);
   * ```json blocks must be complete + Zod-valid, as everywhere.
   */
  body: string;
}

export interface HelpSpec {
  /** Display name, e.g. “Tabelle” (table). */
  label: string;
  /** Guide instead of building block reference (category `design`, ADR 0088): no parameter section. */
  guide?: boolean;
  /** One-sentence short description (blockquote). */
  summary: string;
  /** Overview paragraph(s). */
  overview: string;
  /** Invariants not derivable from the schema (“the data source delivers exactly one row”). */
  constraints?: string[];
  /** Options/parameters. For elements from config_schema mixed (see generator). */
  params?: ParamRow[];
  /** Note line under the parameter table (e.g. shared step fields). */
  paramsNote?: string;
  examples: HelpExample[];
  tips?: string[];
  /** Collapsed deep dives (recipes, anti-examples, edge cases) — section “Vertiefung” (deep dive). */
  details?: HelpDetail[];
  /**
   * Further sections of their own after the parameters (e.g. “Ergebnis”, the shape of a step's
   * result): `title` becomes an H2, `body` is Markdown without H1/H2.
   */
  sections?: HelpDetail[];
  related?: string[];
  /** Heading of the related list where “Verwandte Elemente” does not fit (steps: “Verwandte Schritte”). */
  relatedTitle?: string;
}

function esc(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
}

function paramTable(params: ParamRow[], phrases: RenderPhrases): string {
  const rows = params.map((p) => {
    const def = p.default && p.default.length > 0 ? `\`${p.default}\`` : '–';
    const option = p.label && p.label.length > 0 ? esc(p.label) : `\`${esc(p.key)}\``;
    return `| ${option} | \`${esc(p.key)}\` | ${esc(p.type)} | ${p.required ? phrases.required : '–'} | ${def} | ${esc(
      p.desc
    )} |`;
  });
  return [phrases.tableHead, ...rows].join('\n');
}

/** `spec` must already be in `lang` (for English: the German spec with the overlay applied). */
export function renderHelpDoc(typeKey: string, spec: HelpSpec, lang: HelpLang = 'de'): string {
  const phrases = RENDER_PHRASES[lang];
  const out: string[] = [];
  out.push(`# ${spec.label} (\`${typeKey}\`)`, '');
  out.push(`> ${spec.summary}`, '');
  out.push(`## ${phrases.overview}`, '', spec.overview.trim(), '');

  if (spec.constraints && spec.constraints.length > 0) {
    out.push(`## ${phrases.constraints}`, '');
    spec.constraints.forEach((c) => out.push(`- ${c}`));
    out.push('');
  }

  if (!spec.guide) {
    out.push(`## ${phrases.params}`, '');
    if (spec.params && spec.params.length > 0) {
      out.push(paramTable(spec.params, phrases), '');
    } else {
      out.push(phrases.noParams, '');
    }
    if (spec.paramsNote) out.push(`_${spec.paramsNote}_`, '');
  }

  spec.sections?.forEach((sec) => out.push(`## ${sec.title}`, '', sec.body.trim(), ''));

  out.push(`## ${phrases.examples}`, '');
  spec.examples.forEach((ex, i) => {
    out.push(`### ${phrases.example(i + 1)}: ${ex.title}`, '', ex.body.trim(), '');
  });

  if (spec.tips && spec.tips.length > 0) {
    out.push(`## ${phrases.tips}`, '');
    spec.tips.forEach((t) => out.push(`- ${t}`));
    out.push('');
  }

  if (spec.details && spec.details.length > 0) {
    out.push(`## ${phrases.details}`, '');
    // Marker convention (ADR 0060): <details>/<summary>/</details> on their own lines are the
    // only HTML markers that help-markdown.tsx interprets — do not vary the format here.
    spec.details.forEach((d) => {
      out.push(
        '<details>',
        `<summary>${d.title}</summary>`,
        '',
        d.body.trim(),
        '',
        '</details>',
        ''
      );
    });
  }

  if (spec.related && spec.related.length > 0) {
    out.push(`## ${spec.relatedTitle ?? phrases.related}`, '');
    spec.related.forEach((r) => out.push(`- ${r}`));
    out.push('');
  }

  return (
    out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd() + '\n'
  );
}

/** Shared fields of all action/workflow steps (not repeated per type). */
export const STEP_COMMON_NOTE =
  'Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` ' +
  '(`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und ' +
  '`retryMax` (Anzahl Wiederholungen bei `retry`).';
