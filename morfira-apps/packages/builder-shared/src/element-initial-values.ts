import type { ElementValue } from '@morfira/types';

/**
 * The initial value of an input element — **one** calculation for browser and server (ADR 0161).
 *
 * An input field only registers its value once it is mounted in the browser. On the first load of a
 * page the server therefore knew no element value, and the deferred reload deliberately sent it
 * empty (ADR 0097). A source on `${page.elements.window.value}` fetched nothing although the
 * selection visibly showed “24 Stunden” (24 hours): the chart of the Core console overview stayed empty until
 * somebody changed the time window, and the maintenance page of the Knowledge app did not filter by
 * “90 Tagen” (90 days). Now the server prefills the missing values with exactly what the element is about to
 * register — calculated here, so that there are not two interpretations of the same default.
 *
 * **Limit:** only a **non-empty** value is prefilled. An empty field lets dependent sources keep
 * waiting — otherwise `/traces/${page.elements.tr_id.value}` would query `/traces/` on opening
 * and get the list instead of a tree, and a detail query without an identifier would show an error.
 */

/** Resolves a token text against the respective context (browser: `ctx.resolve`, server: `resolveTokens`). */
export type ResolveToken = (template: string) => string;

const FEHLENDER_PARAMETER = /\$\{params\.[A-Za-z0-9_]+\}/g;

/**
 * Removes `${params.<name>}` that are left over after resolution. A missing URL parameter is not a
 * typo but the normal case (the page was opened without `?vid=`). Other unresolved
 * tokens stay in place — they rather point to an error and should be visible (rule 15i).
 */
export function withoutMissingParams(resolved: string): string {
  return resolved.replace(FEHLENDER_PARAMETER, '');
}

/** A default text, resolved — empty if none is configured or the parameter is missing. */
export function resolveDefaultText(resolve: ResolveToken, template: unknown): string {
  return typeof template === 'string' && template !== ''
    ? withoutMissingParams(resolve(template))
    : '';
}

/** The value that the date picker registers — including year, month and day for `${page.elements.x.year}`. */
export function dateElementValue(value: string): ElementValue {
  const d = value ? new Date(value) : new Date();
  return {
    value,
    _type: 'date',
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
  };
}

type Config = Record<string, unknown>;
type Builder = (config: Config, resolve: ResolveToken) => ElementValue;

const textValue =
  (type: string): Builder =>
  (config, resolve) => ({
    value: resolveDefaultText(resolve, config['defaultValue']),
    _type: type,
  });

/**
 * Per element type, the form in which it registers its initial value. An entry here is a
 * promise: the component registers the **same** value on mounting — the guard
 * `element-initial-values.test.tsx` renders each one and compares.
 */
const BUILDERS: Record<string, Builder> = {
  input: textValue('text'),
  'number-input': textValue('number'),
  'json-field': textValue('json'),
  datepicker: (config, resolve) =>
    dateElementValue(resolveDefaultText(resolve, config['defaultValue'])),
  dropdown: (config, resolve) => {
    const value = resolveDefaultText(resolve, config['defaultValue']);
    // The server knows the label only from fixed options — dynamic ones are loaded by the element only
    // after mounting, and that is exactly how it registers them.
    const options = Array.isArray(config['staticData']) ? config['staticData'] : [];
    const option = options.find(
      (o): o is { value: unknown; label: unknown } =>
        !!o && typeof o === 'object' && (o as { value?: unknown }).value === value
    );
    return {
      value,
      _type: 'select',
      ...(option && option.label !== undefined ? { label: option.label as string } : {}),
    };
  },
  toggle: (config) => ({
    value:
      config['defaultOn'] === true ? (config['onValue'] ?? 'true') : (config['offValue'] ?? ''),
    _type: 'toggle',
  }),
  'date-range': (config, resolve) => {
    const from = resolveDefaultText(resolve, config['defaultFrom']);
    const to = resolveDefaultText(resolve, config['defaultTo']);
    return { value: { from, to }, from, to, _type: 'date-range' };
  },
  'transfer-list': (config) => ({ value: config['defaultSelected'] ?? [], _type: 'transfer-list' }),
};

/** The element types that register an initial value from their configuration. */
export const ELEMENT_TYPES_WITH_INITIAL_VALUE: readonly string[] = Object.keys(BUILDERS);

/** The initial value of an element — `undefined` for types that derive none from the configuration. */
export function initialElementValue(
  elementType: string,
  config: Config | null | undefined,
  resolve: ResolveToken
): ElementValue | undefined {
  const build = BUILDERS[elementType];
  return build ? build(config ?? {}, resolve) : undefined;
}

/** Does the value carry something? Empty means: dependent sources keep waiting (see limit above). */
export function isInitialValueSet(value: ElementValue): boolean {
  const v = value.value;
  if (typeof v === 'string') return v !== '';
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).some((part) => part !== '' && part != null);
  }
  return v !== null && v !== undefined;
}

export interface ElementWithInitialValue {
  element_type: string;
  ref_name: string | null;
  config: Config | null;
}

/**
 * The prefill for a page: non-empty initial values of the elements whose value is still missing.
 * **What is already there wins** — if the browser sends a value (even a cleared one), it is the
 * user's input, not the default.
 */
export function initialValuesFor(
  elements: readonly ElementWithInitialValue[],
  present: Readonly<Record<string, unknown>>,
  resolve: ResolveToken
): Record<string, ElementValue> {
  const out: Record<string, ElementValue> = {};
  for (const el of elements) {
    if (!el.ref_name || el.ref_name in present || el.ref_name in out) continue;
    const value = initialElementValue(el.element_type, el.config, resolve);
    if (value && isInitialValueSet(value)) out[el.ref_name] = value;
  }
  return out;
}
