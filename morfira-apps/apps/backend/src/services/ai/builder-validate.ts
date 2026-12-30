import { appBundleSchema } from '@morfira/zod-schemas';
import type { AppBundle } from '@morfira/zod-schemas';
import {
  collectCalendarProblems,
  collectCreateProblems,
  collectDesignProblems,
  collectionModels,
  findIcons,
  isKnownIcon,
  optikGeneration,
  type BuilderProblem,
  type DesignLayouts,
  type SeitenTitelMeta,
} from '@morfira/builder-shared';
import { exportApp } from '../app-transfer.js';
import { designMessage } from './design-meldung.js';
import { logger } from '../../logger.js';

/**
 * Holistic re-check of an AI-built app state (N4, ADR 0041) for **self-repair**:
 * after the builder run the whole app is checked and any defects are fed back to the agent as a
 * repair order. Deliberately **high-confidence** checks (no heuristic false alarms,
 * otherwise the agent “repairs” what is intact): structure, empty pages, dead element references.
 */

export type BuildIssueKind =
  | 'schema'
  | 'empty_page'
  | 'dangling_ref'
  | 'app_path'
  | 'raw_markdown'
  | 'unknown_icon'
  | 'calendar'
  | 'create'
  | 'design';

export interface BuildIssue {
  kind: BuildIssueKind;
  /** The affected page (slug), if any. */
  page?: string;
  /**
   * English, for the model (Mehrsprachigkeit AP9): the repair order quotes it, and self-repair
   * depends on stable wording.
   */
  message: string;
  /**
   * For the person (ADR 0591): the editor shows the finding through this key of `de.json`/`en.json`
   * (`ai.build.issue.…`, or the `problems.…` key of the panel for calendar and design findings) —
   * without the page, which the editor puts in front.
   */
  messageKey: string;
  messageParams?: Record<string, string | number>;
}

/** `${page.elements.<ref>…}` — element references only (params/app/sys are ignored). */
const PAGE_ELEMENT_REF = /\$\{page\.elements\.([A-Za-z0-9_-]+)/g;

/** Pure: finds defects in an already loaded bundle (separate for testability without a DB). */
export function findBuildIssues(bundle: AppBundle): BuildIssue[] {
  const issues: BuildIssue[] = [];

  // 1) Structural conformity (catches broken configs that survived the export serialization).
  const parsed = appBundleSchema.safeParse(bundle);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail = first ? `${first.path.join('.')} ${first.message}` : 'schema violation';
    issues.push({
      kind: 'schema',
      message: `Invalid structure: ${detail}`,
      messageKey: 'ai.build.issue.schema',
      messageParams: { detail },
    });
  }

  for (const page of bundle.pages) {
    // 2) Empty page — a frequent agent error (page created, but no elements ever added).
    if (page.elements.length === 0) {
      issues.push({
        kind: 'empty_page',
        page: page.slug,
        message: `Page "${page.slug}" has no elements.`,
        messageKey: 'ai.build.issue.emptyPage',
      });
    }

    // 3) Dead element references: `${page.elements.<ref>}` must point to an element of the same page.
    const refNames = new Set(
      page.elements.map((el) => el.ref_name).filter((r): r is string => !!r)
    );
    const scanned = JSON.stringify([
      page.elements.map((el) => el.config ?? {}),
      page.elements.map((el) => el.data_source ?? {}),
    ]);
    const referenced = new Set<string>();
    for (const m of scanned.matchAll(PAGE_ELEMENT_REF)) referenced.add(m[1]!);
    for (const ref of referenced) {
      if (!refNames.has(ref)) {
        issues.push({
          kind: 'dangling_ref',
          page: page.slug,
          message: `Page "${page.slug}": the reference \${page.elements.${ref}} points to an element that does not exist (ref_name).`,
          messageKey: 'ai.build.issue.danglingRef',
          messageParams: { ref },
        });
      }
    }

    // Unknown icon (finding D9): `{ icon: "edit", iconOnly: true }` was saved without error and
    // showed an invisible button. Icons appear only in table actions and formatters,
    // always as `<set>:<name>` — so every `icon` key can be checked unambiguously.
    for (const el of page.elements) {
      for (const icon of collectIcons(el.config ?? {})) {
        if (isKnownIcon(icon)) continue;
        const vorschlag = findIcons(icon.split(':').pop() ?? icon, 5);
        issues.push({
          kind: 'unknown_icon',
          page: page.slug,
          message: `Page "${page.slug}": "${el.ref_name ?? el.element_type}" uses the unknown icon "${icon}" — it is not shown. Icons are named "boxicons:<name>"${vorschlag.length > 0 ? `, e.g. ${vorschlag.join(', ')}` : ''}.`,
          messageKey: 'ai.build.issue.unknownIcon',
          messageParams: { element: el.ref_name ?? el.element_type, icon },
        });
      }
    }

    // Markdown that appears as text (finding D20): `# Heading` in a `text` element without
    // markdown mode shows the hash sign. Only the unambiguous — a heading line or **bold**.
    for (const el of page.elements) {
      if (el.element_type !== 'text') continue;
      const config = (el.config ?? {}) as Record<string, unknown>;
      const content = config['content'];
      if (typeof content !== 'string' || config['renderMode'] === 'markdown') continue;
      if (/^#{1,6}\s+\S/m.test(content) || /\*\*[^*\n]+\*\*/.test(content)) {
        issues.push({
          kind: 'raw_markdown',
          page: page.slug,
          message: `Page "${page.slug}": the text element "${el.ref_name ?? 'text'}" contains Markdown (# or **) but is shown as plain text — set renderMode: "markdown" or remove the characters.`,
          messageKey: 'ai.build.issue.rawMarkdown',
          messageParams: { element: el.ref_name ?? 'text' },
        });
      }
    }
  }

  // 4) Jump target outside the app (finding D7): app pages live under `/<app short name>/<page>`.
  // `/kunden?…` almost always means the page `kunden` of this app, but lands on an app called
  // “kunden” — an empty page. Only what is unambiguous is reported: the first path segment is a
  // page of this app and not its short name. Other apps and administration paths stay untouched.
  const appSlug = bundle.application.slug;
  const pageSlugs = new Set(bundle.pages.map((p) => p.slug.split('/')[0]!));
  for (const page of bundle.pages) {
    const urls = new Set<string>();
    collectUrls([page.elements.map((el) => el.config ?? {}), page.uiRules ?? []], urls);
    for (const url of urls) {
      const first = /^\/([^/?#]+)/.exec(url)?.[1];
      if (!first || first === appSlug || first.includes('${') || !pageSlugs.has(first)) continue;
      issues.push({
        kind: 'app_path',
        page: page.slug,
        message: `Page "${page.slug}": the link target "${url}" lies outside the app — app pages live under "/\${app.APP_SLUG}/${url.slice(1)}" (this app's short name: "${appSlug}").`,
        messageKey: 'ai.build.issue.appPath',
        messageParams: { url, slug: appSlug },
      });
    }
  }

  // Calendars whose setting silently has no effect (ADR 0308) — the same rules as panel
  // and check_app, here as an order with the way to fix it.
  for (const page of bundle.pages) {
    const kalender = collectCalendarProblems(
      page.elements.map((el, index) => ({
        id: index,
        type: el.element_type,
        ref_name: el.ref_name ?? null,
        config: el.config ?? {},
        dataSource: el.data_source ?? undefined,
      })),
      page.uiRules ?? []
    );
    for (const problem of kalender) {
      issues.push({
        kind: 'calendar',
        page: page.slug,
        message: calendarMessage(page.slug, problem),
        ...fuerDiePerson(problem),
      });
    }
  }

  // Windows and forms whose save can never succeed (ADR 0641) — only what stays broken: a required
  // field nobody configured is asked for by the window itself and is no order. The mere hint
  // (`warning`: a field without a label) is taste and stays out as well.
  const models = collectionModels(bundle.recordSchemas ?? []);
  for (const page of bundle.pages) {
    const anlegen = collectCreateProblems(
      page.elements.map((el, index) => ({
        id: index,
        type: el.element_type,
        ref_name: el.ref_name ?? null,
        config: el.config ?? {},
        dataSource: el.data_source ?? undefined,
      })),
      models
    ).filter((p) => p.severity === 'error');
    for (const problem of anlegen) {
      issues.push({
        kind: 'create',
        page: page.slug,
        message: createMessage(page.slug, problem),
        ...fuerDiePerson(problem),
      });
    }
  }

  // 5) Design linter (stage A, ADR 0089): the same deterministic rules as the
  // “Problems” panel and check_app — here phrased as a repair order. In the export bundle,
  // layout items reference the elements by their INDEX (app-transfer: layoutRemap).
  // The look generation of the app (ADR 0474) — from 2 on, “headless” under the platform title and
  // “cut off” for tabs that grow with their content (ADR 0486) no longer apply. Self-repair deliberately does NOT
  // call the surface linter: its hints are taste with exceptions, not a repair order.
  const generation = optikGeneration(
    (bundle.application.meta as { theme?: { generation?: unknown } } | null | undefined)?.theme
  );
  for (const page of bundle.pages) {
    const designProblems = collectDesignProblems(
      // Children are in the bundle as an index — matching `id: index`.
      page.elements.map((el, index) => ({
        id: index,
        type: el.element_type,
        ref: el.ref_name ?? null,
        config: el.config,
      })),
      (page.layouts ?? {}) as DesignLayouts,
      undefined,
      { generation, seitenMeta: (page.meta ?? {}) as SeitenTitelMeta }
    );
    for (const problem of designProblems) {
      issues.push({
        kind: 'design',
        page: page.slug,
        message: designMessage(page.slug, problem),
        ...fuerDiePerson(problem),
      });
    }
  }

  return issues;
}

/** The panel's key of a finding — the person reads calendar and design findings as in the panel. */
function fuerDiePerson(p: BuilderProblem): Pick<BuildIssue, 'messageKey' | 'messageParams'> {
  const params = Object.fromEntries(
    Object.entries(p.messageParams ?? {}).filter(
      (e): e is [string, string | number] => typeof e[1] === 'string' || typeof e[1] === 'number'
    )
  );
  return { messageKey: p.messageKey, messageParams: params };
}

/** Collects all strings under a key `url` (navigate, link, row click, rule). */
function collectUrls(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectUrls(item, out);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'url' && typeof value === 'string') out.add(value);
      else collectUrls(value, out);
    }
  }
}

/** All values under a key `icon` (without tokens — only the runtime resolves those). */
function collectIcons(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) collectIcons(item, out);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'icon' && typeof value === 'string') {
        if (value.trim() && !value.includes('${')) out.push(value.trim());
      } else collectIcons(value, out);
    }
  }
  return out;
}

/** English repair wording per calendar finding, for the model (the person reads the key). */
function calendarMessage(slug: string, p: BuilderProblem): string {
  const q = (k: string) => String(p.messageParams?.[k] ?? '');
  const wo = `Page "${slug}": calendar "${q('element')}"`;
  switch (p.messageKey) {
    case 'problems.calendarResourcesWithoutColumn':
      return `${wo} has view "resources" but no resourceColumn — it silently opens in the month view. Set resourceColumn to the column of the crew/person (with a table as the source, also resourceCollection for the choice values).`;
    case 'problems.calendarDragWithoutTarget':
      return `${wo} has editable: true with an SQL source but no targetCollection — the bars cannot be dragged. Set targetCollection to the table that is written to, and startField/endField/resourceField if the SQL renames the columns.`;
    case 'problems.calendarDragWithoutKey':
      return `${wo} has editable: true, but the SQL source returns no record_key — every dragged entry fails. Add the target table's record_key to the SELECT list.`;
    case 'problems.calendarRangeOverConnection':
      return `${wo} has loadVisibleRange: true over an external connection (connectionId) — the server does not filter there. Remove the setting or read the data from a table of the app.`;
    case 'problems.calendarClickWithoutReceiver':
      return `${wo} sends the event "${q('event')}" on ${q('option')}, but nothing on the page waits for it — the click does nothing. Add a dialog with openEvent "${q('event')}" (holding a record-form with where record_key = \${page.elements.${q('element')}.value.record_key}) or align the event name.`;
    default:
      return `${wo}: ${p.messageKey}.`;
  }
}

/** English repair wording for a window or form that can never save (ADR 0641), for the model. */
function createMessage(slug: string, p: BuilderProblem): string {
  const q = (k: string) => String(p.messageParams?.[k] ?? '');
  const wo = `Page "${slug}": "${q('element')}"`;
  switch (p.messageKey) {
    case 'problems.addRowNoTarget':
      return `${wo} has options.editing.addRow without a target, so "New row" never appears. Set addRow.builtin to "record_create" (writes into the table of the data source) or addRow.actionId to an action of your own — or remove addRow.`;
    case 'problems.addRowNoCollection':
      return `${wo} creates records with a built-in action, but no table is known to write to, so "New row" never appears. With an SQL source set options.editing.targetCollection to the table.`;
    case 'problems.addRowNoUrl':
      return `${wo} creates on a page of its own (addRow.mode "page") but names no addRow.url, so "New row" never appears. Set the address of the page.`;
    case 'problems.addRowNoFields':
      return `${wo} has "New row", but no column takes an input, so it never appears. Give at least one column edit: { editable: true } — required fields of the table are asked for by the window itself.`;
    case 'problems.editFieldUnknown':
      return `${wo}: column "${q('column')}" writes the field "${q('field')}", which the table "${q('collection')}" does not have — every save is rejected. For a reference shown by its label (<field>_label) set edit.inputType to "reference"; it then writes the key. Otherwise remove edit from the column.`;
    case 'problems.formFieldUnknown':
      return `${wo} asks for the field "${q('field')}", which the table "${q('collection')}" does not have — every save is rejected. Correct the name in config.fields, remove the entry, or add the field to the data model.`;
    case 'problems.formFieldNameless':
      return `${wo} has ${q('count')} entries in config.fields without a name — they are not shown. An entry is a field name ("kunde") or an object with "name".`;
    default:
      return `${wo}: ${p.messageKey}.`;
  }
}

/**
 * What a build run touched (ADR 0274) — from comparing two states, not from the
 * tool inputs: pages with any change (`pages`) and pages whose **arrangement**
 * changed — layout, or elements were added or removed (`layoutPages`).
 */
export interface BuildScope {
  pages: ReadonlySet<string>;
  layoutPages: ReadonlySet<string>;
}

/** Pure: which pages were changed between two states (ADR 0274). */
export function changedScope(before: AppBundle, after: AppBundle): BuildScope {
  const vorher = new Map(before.pages.map((p) => [p.slug, p]));
  const pages = new Set<string>();
  const layoutPages = new Set<string>();
  for (const page of after.pages) {
    const alt = vorher.get(page.slug);
    if (!alt) {
      pages.add(page.slug);
      layoutPages.add(page.slug);
      continue;
    }
    const elementeGeaendert = JSON.stringify(alt.elements) !== JSON.stringify(page.elements);
    const anordnungGeaendert =
      alt.elements.length !== page.elements.length ||
      JSON.stringify(alt.layouts ?? {}) !== JSON.stringify(page.layouts ?? {});
    if (
      elementeGeaendert ||
      anordnungGeaendert ||
      JSON.stringify(alt.meta ?? {}) !== JSON.stringify(page.meta ?? {}) ||
      JSON.stringify(alt.uiRules ?? []) !== JSON.stringify(page.uiRules ?? [])
    ) {
      pages.add(page.slug);
    }
    if (anordnungGeaendert) layoutPages.add(page.slug);
  }
  return { pages, layoutPages };
}

/**
 * Pure: only the defects the run is responsible for (ADR 0274). Structural errors apply to the whole app;
 * page defects only for touched pages; **design hints only for pages whose arrangement the
 * run changed itself** — a hand-designed page on which the run only changed a column
 * is no longer rearranged by self-repair.
 */
export function issuesInScope(issues: BuildIssue[], scope: BuildScope): BuildIssue[] {
  return issues.filter((i) => {
    if (!i.page) return true;
    return i.kind === 'design' ? scope.layoutPages.has(i.page) : scope.pages.has(i.page);
  });
}

/**
 * The state before a build run — the basis for restricting self-repair to what
 * the run touched (ADR 0274). If the extraction fails, it returns `null`: then
 * self-repair checks the whole app as before, instead of toppling the run.
 */
export async function snapshotApp(appId: number): Promise<AppBundle | null> {
  try {
    return await exportApp(appId);
  } catch (err) {
    logger.warn(
      { err, appId },
      'State before the build run not readable — self-repair checks the whole app'
    );
    return null;
  }
}

/**
 * Loads the current app state (export bundle) and checks it — the DB-bound entry point. With the
 * state before the run (`before`) only what the run touched (ADR 0274); without it the whole app
 * (that is how `check_app` calls it — the full check is intended there).
 */
export async function validateBuiltApp(
  appId: number,
  before?: AppBundle | null
): Promise<BuildIssue[]> {
  const bundle = await exportApp(appId);
  const issues = findBuildIssues(bundle);
  return before ? issuesInScope(issues, changedScope(before, bundle)) : issues;
}

/**
 * Formats defects into a repair order for the agent (pure). `bisher` (so far) are the
 * modifying tools the run already called successfully: without them the model answered
 * the order with “I changed nothing in this turn” — true for the turn, false for the run,
 * which had called seven to fourteen tools (finding D17).
 */
export function repairInstruction(issues: BuildIssue[], bisher: readonly string[] = []): string {
  const lines = issues.map((i) => `- ${i.message}`).join('\n');
  const stand =
    bisher.length > 0
      ? `\n\nAlready saved in this run: ${zusammenfassen(bisher)}. That belongs in your final ` +
        'answer, even if the repair itself changes nothing more.'
      : '';
  return (
    'The built app still has the following problems. Fix them with the available tools ' +
    '(e.g. add_element/update_element/update_page; design hints about the page structure are best ' +
    'fixed with ONE layout_page call per affected page):\n' +
    lines +
    '\nIf everything is correct, answer briefly without further tool calls.' +
    // ADR 0129, finding L3: without this sentence the final answer reports **only** on the
    // repair. In runs 26–29 it said, four times in essence, “the inconsistent heights
    // are fixed” — not a word about the detail card that was the point. Whoever gave the order reads
    // an answer about something they never asked for and does not know whether their matter is done.
    // The repair is a side service; it belongs at the back.
    '\n\nIn your final answer, name FIRST what you built for the original request (element, ' +
    'ref name, where it sits) — and only after that what you repaired in addition. The request is ' +
    'the main thing, the repair a side matter.' +
    stand
  );
}

/** `layout_page ×3, update_element` — tool names with count, in the order of the run. */
export function zusammenfassen(namen: readonly string[]): string {
  const zahl = new Map<string, number>();
  for (const n of namen) zahl.set(n, (zahl.get(n) ?? 0) + 1);
  return [...zahl].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(', ');
}
