import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { istSchrittFehler, schrittFehlerSatz } from '../../shared/schritt-fehler-satz.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { jsonError } from '../../json-editor/JsonEditor.js';
import { useDialogPrefill } from '../dialog-prefill-context.js';
import { erlaubteWerte, regelPflicht, regelVerstoesse, regelWerte } from './fachregeln.js';
import { feldVorgabe } from './feld-vorgabe.js';
import type { CollectionRule, CollectionTransitions } from '@morfira/zod-schemas';
import {
  auswahlBeschriftungen,
  completeFormFields,
  formCreatesRecords,
  formFieldIsOpen,
  missingFormFields,
  type RowPersonRule,
} from '@morfira/builder-shared';
import { useAkzent } from '../akzent.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';
import {
  feldBreiteVoll,
  feldZusatz,
  formularAbschnitte,
  formularArt,
  type FeldZusatz,
  type FormularArt,
} from './formular-raster.js';
import {
  AUSWAHL_G2,
  EINGABE_G2,
  EINZEILIG_G2,
  FORM_CLIP,
  FORMULAR_LEISTE,
  GRUPPE_TITEL_G2,
  KNOPF_G2,
  LOESCHEN_G2,
  MELDUNG_ERFOLG_G2,
  MELDUNG_FEHLER_G2,
  PFLICHT_G2,
  ZWEI_SPALTEN,
} from './formular-optik.js';
import type { ElementProps } from '../registry.js';
import { useReferenceOptions } from '../reference-options.js';
import { useEigeneKarte, useAufKarteMitInnenabstand } from '../abschnitt.js';
// The form of the selection values lies with the table building block, because it arose there
// (ADR 0072). Only the type and a **pure** function are imported — no UI. If a
// third user came along, both would belong in a shared module.
import {
  fromDatetimeLocal,
  optionsFromValue,
  toDatetimeLocal,
  type OptionsSourceDef,
} from '../table/table-edit.js';

/**
 * Where a selection field takes its values from.
 *
 * `ref` reads the rows of another element of the page (the table's form, ADR 0072) — good
 * if the list is visible anyway, and without an additional fetch.
 *
 * `source` is a **dedicated** data source. It is the route for administration forms: there the
 * model list should not have to stand on the agents page just so that one field can read it. It is loaded
 * server-side via `…/field-options`; the source itself **never** travels over the wire, the
 * server reads it from the stored configuration.
 *
 * Both set: `source` wins — it is the more explicit entry.
 */
interface FieldOptionsSource extends Partial<OptionsSourceDef> {
  valueField: string;
  labelField?: string;
  source?: Record<string, unknown>;
}
import { useElementValue, usePageValuesVersion } from '../../page-context/use-element-value.js';

const JsonEditor = lazy(() => import('../../json-editor/JsonEditor.js'));

type FieldType =
  | 'text'
  | 'number'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'select'
  | 'multiselect'
  | 'textarea'
  | 'password'
  | 'json'
  | 'reference';

interface FormField {
  name: string;
  label?: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  /**
   * Meaning of the stored values from the data model (`fields[].valueMeanings`, ADR 0245). Short entries
   * label the choice — `in_arbeit` reads "In Arbeit" as in the table's badge (BA18); the stored value
   * stays the code.
   */
  valueMeanings?: Record<string, string>;
  /**
   * Selection values from **live data** instead of a fixed list (A7): the rows of
   * another page element, mapped through value and display field.
   *
   * The same form the table has long used for inline editing and column filters
   * (`edit.optionsSource`, ADR 0072) — no second vocabulary for the same thing. Without it, every
   * administration form had only a free-text field (“Name aus der Modell-Liste” — name from the model list): the
   * user had to know the value and type it without error, and a typo was noticed only at
   * the remote system. If the source is missing or delivers nothing, `options` stays valid.
   */
  optionsSource?: FieldOptionsSource;
  placeholder?: string;
  /**
   * Explanation below the field — format, example, effect.
   *
   * Without it the explanation migrates into the label (“Zuständig (z. B. agent:recherche)” — responsible (e.g. agent:recherche)),
   * and the label is then neither short nor complete: in the Core Console,
   * 103 of 203 fields carried their explanation in parentheses. A place of its own keeps both clean.
   */
  helpText?: string;
  /** Target collection + display field for `type: 'reference'` (from the collection schema). */
  reference?: { collection: string; display?: string };
  /**
   * Default on **create** (ADR 0273) — a value or a token template (`${sys.TODAY}`,
   * `${page.elements.auftrag.value.record_key}`). Token defaults stay live: if the
   * value behind them changes, the field follows, as long as the user has not changed it themselves.
   */
  defaultValue?: unknown;
  /** Default of the data model (`fields[].default`) — applies if `defaultValue` is missing. */
  default?: unknown;
  /** Value bounds of the data model (ADR 0300) — become input bounds of the browser. */
  min?: number | string;
  max?: number | string;
  maxLength?: number;
  /** Unit of the data model (`fields[].unit`, ADR 0245) — on the right in the field from generation 2 (ADR 0485). */
  unit?: string;
  /**
   * Addition on the right in the field (`€`, `km`, `Std.`) — explicit, hence in every generation (ADR 0485).
   * Empty: none, not even the one from the data model.
   */
  suffix?: string;
  /** Full width in the two-column form — `false` keeps a long field half width (ADR 0485). */
  fullWidth?: boolean;
}

/**
 * A bound as an attribute of the input (ADR 0300): number and date unchanged, a point in time in the
 * local-time form of `datetime-local`. The check itself is done by the server — this is the help
 * while typing (arrow keys, date picker), not a bound.
 */
function inputBound(type: FieldType, bound: number | string | undefined): string | undefined {
  if (bound === undefined || bound === '') return undefined;
  if (type !== 'datetime') return String(bound);
  const d = new Date(String(bound));
  if (Number.isNaN(d.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface RecordFormConfig {
  collection?: string;
  title?: string;
  submitLabel?: string;
  successMessage?: string;
  /**
   * Explicit field list; if empty, the form generates itself from the collection schema. An entry
   * says only what it wants to differ: a plain name takes everything else from the data model, and a
   * required field the list leaves out is asked for on create anyway (ADR 0641).
   */
  fields?: Array<FormField | string>;
  /** Element refs to reload after a successful save (e.g. the table showing the collection).
   * Accepts a string[] or a comma-separated string (config_schema text field). */
  reloadRefs?: string[] | string;
  /** Clear the form after a successful create (ignored in edit mode). */
  clearOnSuccess?: boolean;
  /**
   * Event after a successful save or delete (ADR 0304) — e.g. the `closeEvent` of the
   * dialog the form stands in. Until then only a submit action closed its dialog.
   */
  successEvent?: string;
  /** Offer a delete button while editing an existing record. */
  allowDelete?: boolean;
  /**
   * Display only (ADR 0335): fields disabled, no save, no delete. This is how the page load delivers
   * the form on a page that the viewer may only read (`lesendeKonfig`).
   */
  readOnly?: boolean;
  /**
   * `column` one column, `grid` fixed grid of `gridCols`, `auto` short fields in pairs as soon as the
   * field area is wide enough (ADR 0485). Without a value from look generation 2 on `auto`, otherwise `column`.
   */
  layout?: 'column' | 'grid' | 'auto';
  gridCols?: number;
  /** Subheadings: `[{ "field": "strasse", "title": "Anschrift" }]` — before the field (ADR 0485). */
  groups?: Array<{ field: string; title: string }>;
  /**
   * Submit target action instead of the app record store: if `submitActionId` is set, this
   * action runs on submitting, with the field values (+ page `params`) as `params` — so a form can serve any external API
   * (e.g. Morfira Core's admin API via `http_request`), not just a collection.
   */
  submitActionId?: number;
  /**
   * Fixed extra `params` for the submit action, in addition to the field values (token-resolved via
   * `ctx.resolve`, e.g. `${params.x}`/`${app.y}`). Merged **last** and override a
   * form field of the same name — for pinned values such as the fragment instance parameter `resource`
   * (actions in fragments: a shared `crud::create` action whose target resource is chosen by the reference).
   */
  submitParams?: Record<string, string>;
  /**
   * Pass all field values as **one** JSON `param` (under this name) to the submit action, instead of each
   * field individually. This is how a **typed** form drives a **generic** action that inserts the body via
   * `bodyJson: {"$fromJson": "${params.<name>}"}` — core of the reusable CRUD fragment:
   * one shared `create` action serves every resource, the body comes per instance from its fields.
   */
  submitAsBody?: string;
  /**
   * Edit flow: without data-source prefill, prefill the fields from the page `params` (query string)
   * — a table row action navigates here with the row values. `password` fields
   * stay empty (write-only). The submit action additionally receives the page `params` (e.g. `${params.id}`).
   */
  prefillFromParams?: boolean;
  /**
   * F8 — Editing in the drawer without GET-one: fills the fields from the row that the opening
   * table row action handed as event `payload` to the enclosing `dialog`. Unlike
   * `prefillFromParams`, **nested dict/list values** survive this way too (they land in the `json` field).
   */
  prefillFromDialog?: boolean;
  /**
   * Show action result: after a successful `submitActionId` run, display the value from the action `vars`
   * under `resultField` (dot path, e.g. `result.body.key`) prominently — for “create + show generated
   * token/secret/id” flows (the token is returned once). Without `resultField`: all `vars` as JSON.
   */
  showResult?: boolean;
  resultField?: string;
  resultLabel?: string;
}

/** A reference to this record (delete warning, ADR 0030). */
interface IncomingReference {
  collection: string;
  field: string;
  count: number;
  examples: string[];
}

interface SchemaResponse {
  collection: string;
  fields: FormField[];
  /** Rules and status chains of the table (ADR 0405/0406) — the form computes them in advance. */
  rules?: CollectionRule[];
  transitions?: CollectionTransitions;
  /** Who sees and changes which rows — a new row names its person by itself (ADR 0627). */
  rowAccess?: RowPersonRule;
}

/**
 * record-form (A1): a declarative create/edit form that writes a record into the App-Record-Store
 * **without a built action** (`POST /api/apps/:appId/records/:collection`). It generates its fields
 * from the collection's typed schema (Schema-Driven) unless an explicit `fields` list overrides it —
 * and even then it takes from the schema what the list leaves open.
 * Bound to a `record` data source it pre-fills from the first row → edit mode (`record_key`); without
 * one it is a create form. The server validates against the schema (required/unique).
 */
export default function RecordFormElement({ element, initialData, appId, pageId }: ElementProps) {
  // The element's own card — from look generation 2 on, from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element, 'formular');
  // If the form stands without a card of its own on a card that already indents (in the tab, from
  // generation 2 on), its own inner padding is dropped — except for the space for the focus ring (ADR 0483).
  const eingerueckt = useAufKarteMitInnenabstand() && !karte.aktiv;
  const cfg = element.config as unknown as RecordFormConfig;
  const { t } = useTranslation();
  const ctx = usePageContext();
  const akzent = useAkzent();
  // From look generation 2 on: fields side by side, groups, unit in the field, sticky bar (ADR 0485).
  const generation = useOptikGeneration();
  const g2 = generation >= 2;
  const wurzel = useRef<HTMLDivElement>(null);
  const { triggerReloadMany } = useReloadContext();
  const dialogPrefill = useDialogPrefill();
  const collection = cfg.collection ?? '';

  // Edit mode is driven by the pre-fill row from the element's (optional) record data source.
  const existing = (Array.isArray(initialData) ? initialData[0] : null) as Record<
    string,
    unknown
  > | null;
  // The clicked row of a dialog (`prefillFromDialog`) carries its key along: without it
  // the form filled in the values but created a **new** record on saving (ADR 0272).
  const dialogKey = cfg.prefillFromDialog ? dialogPrefill.payload?.['record_key'] : undefined;
  const recordKey =
    existing && typeof existing['record_key'] === 'string'
      ? (existing['record_key'] as string)
      : typeof dialogKey === 'string' && dialogKey !== ''
        ? dialogKey
        : undefined;
  const isEdit = recordKey !== undefined;

  // Field source: explicit config override, else the collection schema fetched at runtime.
  const hasExplicitFields = Array.isArray(cfg.fields) && cfg.fields.length > 0;
  // A choice of its own list without labels takes them from the data model (BA18) — the schema is then
  // needed even where the form submits through an action.
  const brauchtBeschriftung =
    hasExplicitFields &&
    cfg.fields!.some(
      (f) =>
        typeof f === 'object' &&
        (f.type === 'select' || f.type === 'multiselect') &&
        !f.optionsSource &&
        f.valueMeanings === undefined
    );
  // An entry that does not say what the field is takes it from the data model (ADR 0641).
  const brauchtFelder = hasExplicitFields && cfg.fields!.some(formFieldIsOpen);
  const { data: schema, isLoading: modellLaedt } = useQuery({
    queryKey: ['record-schema', appId, collection],
    queryFn: () =>
      api.get<{ data: SchemaResponse }>(
        `/api/apps/${appId}/records/${encodeURIComponent(collection)}/schema`
      ),
    select: (r) => r.data,
    // With a field list of its own, the schema is needed only for the rules — and they apply only where the
    // form itself writes into the table, not through an action — and for what the list leaves open.
    enabled:
      collection.length > 0 &&
      (!hasExplicitFields || !cfg.submitActionId || brauchtBeschriftung || brauchtFelder),
  });
  const regeln = useMemo(
    () => (cfg.submitActionId ? [] : (schema?.rules ?? [])),
    [cfg.submitActionId, schema]
  );
  const ketten = cfg.submitActionId ? undefined : schema?.transitions;
  // The configured fields. As long as the data model has to say what they are, there are none: text
  // boxes that turn into choices a moment later would take the typed value with them.
  // Until then the form cannot be sent either: without fields nothing is missing, and an empty record
  // (or an action without its values) would go out.
  const wartetAufModell = modellLaedt && (brauchtFelder || !hasExplicitFields);
  const eigeneFelder = useMemo<FormField[]>(() => {
    if (wartetAufModell) return [];
    if (!hasExplicitFields) return schema?.fields ?? [];
    return mitBeschriftungAusSchema(
      completeFormFields<FormField>(cfg.fields!, schema?.fields),
      schema?.fields
    );
  }, [hasExplicitFields, wartetAufModell, cfg.fields, schema]);
  // What the list leaves out although no record comes into being without it (ADR 0641).
  const ergaenzteFelder = useMemo<FormField[]>(
    () =>
      hasExplicitFields && !isEdit && formCreatesRecords(cfg, element.data_source)
        ? missingFormFields(cfg.fields!, schema)
        : [],
    [hasExplicitFields, isEdit, cfg, element.data_source, schema]
  );
  // On create, auto fields are missing (ADR 0259): the database assigns the value — an input field
  // for it would be a required entry nobody has to make. On editing they are there.
  const fields = useMemo<FormField[]>(
    () =>
      isEdit
        ? eigeneFelder
        : [...eigeneFelder, ...ergaenzteFelder].filter(
            (f) => !(f as FormField & { auto?: unknown }).auto
          ),
    [isEdit, eigeneFelder, ergaenzteFelder]
  );

  const [values, setValues] = useState<Record<string, unknown>>({});
  // The values of the loaded record — a status chain starts from them, not from what was typed.
  const [ausgang, setAusgang] = useState<Record<string, unknown>>({});
  // Defaults on create (ADR 0273). Recomputed on every value change on the page — a
  // default like `${page.elements.auftrag_wahl.value.record_key}` thus follows the selection.
  const seitenVersion = usePageValuesVersion();
  const vorgaben = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = feldVorgabe(f, ctx.resolve);
      if (v !== undefined) out[f.name] = v;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, seitenVersion]);
  // Last set defaults: only a field that still carries exactly them follows on a change —
  // what the user typed overrides no default.
  const gesetzteVorgaben = useRef<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<string | null>(null); // displayed action result (showResult)
  // References to the record to be deleted — set means: warning stands, user decides.
  const [incoming, setIncoming] = useState<IncomingReference[] | null>(null);
  // Missing required fields (generation 2): framed in red, the first gets focus — the message in the
  // bar names them, the field shows where.
  const [fehlend, setFehlend] = useState<ReadonlySet<string>>(new Set());
  const [fokusAufFehlendes, setFokusAufFehlendes] = useState(false);
  useEffect(() => {
    if (!fokusAufFehlendes) return;
    setFokusAufFehlendes(false);
    wurzel.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fokusAufFehlendes]);

  // (Re)seed the field values from the pre-fill row (data source) — or, if configured, from the
  // page `params` (edit flow: a table row navigates with its values as query params).
  const dialogRow = cfg.prefillFromDialog ? dialogPrefill.payload : null;
  const startwerte = (von: readonly FormField[]): Record<string, unknown> => {
    const params = (ctx.getTree().params ?? {}) as Record<string, unknown>;
    // Prefill source for a data field: dialog payload (F8) > data-source row (record store) > param.
    const raw = (name: string): unknown =>
      dialogRow
        ? dialogRow[name]
        : existing
          ? existing[name]
          : cfg.prefillFromParams
            ? params[name]
            : undefined;
    const seed: Record<string, unknown> = {};
    for (const f of von) {
      const empty = f.type === 'boolean' ? false : ''; // boolean default false (not '') ⇒ valid submit
      // `password` fields are NEVER prefilled (write-only secret) — leaving empty = unchanged.
      if (f.type === 'password') seed[f.name] = '';
      // Show `json` fields as formatted text in the editor (object/array → pretty JSON).
      else if (f.type === 'json') {
        const v = raw(f.name);
        seed[f.name] = v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2);
      } else {
        const v = raw(f.name);
        // On create (no row, no record) the field's default applies (ADR 0273).
        const vorgabe = !dialogRow && !existing ? vorgaben[f.name] : undefined;
        const wert = v != null ? v : vorgabe !== undefined ? vorgabe : empty;
        // A stored point in time (`…Z`) in the local-time form of `datetime-local` (ADR 0408) —
        // otherwise the field stayed empty on editing or showed the UTC hour.
        seed[f.name] =
          f.type === 'datetime' && typeof wert === 'string' && wert !== ''
            ? toDatetimeLocal(wert) || wert
            : wert;
      }
    }
    return seed;
  };
  useEffect(() => {
    const seed = startwerte(fields);
    gesetzteVorgaben.current = !dialogRow && !existing ? { ...vorgaben } : {};
    setValues(seed);
    setAusgang(recordKey !== undefined ? seed : {});
    setMessage('');
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordKey, eigeneFelder.length, cfg.prefillFromParams, cfg.prefillFromDialog, dialogRow]);

  // The added fields arrive with the data model, possibly after the first keystroke: only they are
  // seeded then — a fresh seed of the whole form would take what has been typed with it.
  const ergaenzteNamen = ergaenzteFelder.map((f) => f.name).join(' ');
  useEffect(() => {
    if (ergaenzteFelder.length === 0) return;
    setValues((prev) => ({ ...startwerte(ergaenzteFelder), ...prev }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ergaenzteNamen]);

  // Live defaults (ADR 0273): if a default changes, every field that still carries the old one
  // follows. Only on create — a loaded record belongs to the record.
  const vorgabenSchluessel = JSON.stringify(vorgaben);
  useEffect(() => {
    if (isEdit || dialogRow) return;
    const alt = gesetzteVorgaben.current;
    setValues((prev) => {
      let geaendert = false;
      const next = { ...prev };
      for (const [name, neu] of Object.entries(vorgaben)) {
        const bisher = prev[name];
        const unberuehrt = bisher === undefined || bisher === '' || bisher === alt[name];
        if (unberuehrt && bisher !== neu) {
          next[name] = neu;
          geaendert = true;
        }
      }
      return geaendert ? next : prev;
    });
    gesetzteVorgaben.current = { ...vorgaben };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vorgabenSchluessel]);

  // Rules of the table (ADR 0405): required if … — the star follows the inputs.
  const regelWerteJetzt = useMemo(() => regelWerte(fields, values), [fields, values]);
  const pflichtDurchRegel = useMemo(
    () => regelPflicht(regeln, regelWerteJetzt),
    [regeln, regelWerteJetzt]
  );

  const setField = (name: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    if (fehlend.has(name)) {
      setFehlend((prev) => {
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
    }
  };

  const afterSuccess = useCallback(() => {
    const raw = cfg.reloadRefs;
    const refs = Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    if (refs.length > 0) triggerReloadMany(refs, ctx.getTree().page.elements);
    if (cfg.successEvent) {
      ctx.bus.emit('custom', {
        name: cfg.successEvent,
        ...(element.ref_name ? { source: element.ref_name } : {}),
      });
    }
  }, [cfg.reloadRefs, cfg.successEvent, triggerReloadMany, ctx, element.ref_name]);

  const submit = async () => {
    setError('');
    setMessage('');
    setResult(null);
    const missing = fields.filter(
      (f) =>
        (f.required || pflichtDurchRegel.has(f.name)) &&
        (values[f.name] === undefined || values[f.name] === '')
    );
    setFehlend(new Set(missing.map((f) => f.name)));
    if (missing.length > 0) {
      if (g2) setFokusAufFehlendes(true);
      setError(
        t('recordForm.requiredMissing', {
          fields: missing.map((f) => f.label ?? f.name).join(', '),
        })
      );
      return;
    }
    // Validate `json` fields before sending and parse them into an object (broken JSON blocks the submit).
    const badJson = fields.filter(
      (f) => f.type === 'json' && jsonError(String(values[f.name] ?? '')) !== null
    );
    if (badJson.length > 0) {
      setError(
        t('recordForm.invalidJson', { fields: badJson.map((f) => f.label ?? f.name).join(', ') })
      );
      return;
    }
    // Name violated rules before the server rejects — with the admin's message (ADR 0405).
    const verstoesse = regelVerstoesse(regeln, regelWerteJetzt);
    if (verstoesse.length > 0) {
      setError(
        t('recordForm.ruleBroken', { messages: verstoesse.map((r) => r.message).join(' · ') })
      );
      return;
    }
    const data: Record<string, unknown> = {};
    for (const f of fields) {
      // write-only secret: do NOT send an empty password field ⇒ existing value stays unchanged.
      if (f.type === 'password' && (values[f.name] === '' || values[f.name] === undefined))
        continue;
      if (f.type === 'json') {
        const txt = String(values[f.name] ?? '').trim();
        if (txt === '') continue; // empty optional JSON field ⇒ do not send
        data[f.name] = JSON.parse(txt); // send as object/array (validated above)
        continue;
      }
      // Send time with offset (ADR 0408): `datetime-local` knows no time zone.
      if (f.type === 'datetime' && typeof values[f.name] === 'string' && values[f.name] !== '') {
        data[f.name] = fromDatetimeLocal(String(values[f.name])) || values[f.name];
        continue;
      }
      data[f.name] = values[f.name];
    }
    setBusy(true);
    try {
      if (cfg.submitActionId) {
        // Form → action: field values + page params as string-typed action params (token scope).
        const pageParams = (ctx.getTree().params ?? {}) as Record<string, unknown>;
        const merged = { ...pageParams, ...data };
        const params: Record<string, string> = {};
        if (cfg.submitAsBody) {
          // Bundle typed fields as ONE JSON param → drives a generic, shared $fromJson action.
          params[cfg.submitAsBody] = JSON.stringify(data);
        } else {
          // Serialize object/array values (e.g. from a `json` field) as JSON instead of `[object Object]`
          // — the target action can insert them again as a nested object via `bodyJson`+`$fromJson`.
          for (const [k, v] of Object.entries(merged))
            params[k] = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
        }
        // Pinned extra params last (authoritative). `${row.X}` resolves from the dialog row (edit-in-
        // drawer: the resource `id` to be edited thus travels separately from the body into the update action).
        for (const [k, v] of Object.entries(cfg.submitParams ?? {})) {
          const rowKey = /^\$\{row\.([a-zA-Z0-9_]+)\}$/.exec(v)?.[1];
          if (rowKey && dialogRow) {
            const rv = (dialogRow as Record<string, unknown>)[rowKey];
            params[k] = rv == null ? '' : String(rv);
          } else {
            params[k] = ctx.resolve(v);
          }
        }
        const run = await api.post<{
          data: {
            status: string;
            error?: string;
            errorInfo?: unknown;
            vars?: Record<string, unknown>;
            events?: Array<{ eventName: string; payload?: unknown }>;
          };
        }>(`/api/apps/${appId}/actions/${cfg.submitActionId}/run`, { params });
        // Rejected on the merits (step `reject`, ADR 0387): only the message, inputs stay —
        // not “Die Aktion ist fehlgeschlagen” (the action failed) before it, and no “Gespeichert” (saved).
        if (run.data.status === 'rejected') {
          setError(run.data.error || t('recordForm.saveFailed'));
          return;
        }
        // Make action errors (e.g. http_request expectOk → API 4xx) visible in the form.
        if (run.data.status !== 'success') {
          const info = istSchrittFehler(run.data.errorInfo) ? run.data.errorInfo : null;
          const reason = run.data.error ? schrittFehlerSatz(run.data.error, info, t) : '';
          // What the data model has against the entries reads the same whether the form saves by
          // itself or through an action (ADR 0641).
          if (info?.issues && reason) {
            setError(`${t('errors.code.VALIDATION_FAILED.message')} ${reason}`);
            return;
          }
          throw new Error(reason || t('recordForm.saveFailed'));
        }
        // Pass events of the action on to the page — as `runElementServerAction` does for
        // buttons. Without that, no dialog closed after saving: the documented pattern
        // (“the submit action emits the `closeEvent`”) never reached the bus, every edit
        // window stayed open, and the user did not know whether it was saved.
        for (const evt of run.data.events ?? []) {
          ctx.bus.emit('custom', {
            name: evt.eventName,
            payload: evt.payload,
            ...(element.ref_name ? { source: element.ref_name } : {}),
          });
        }
        // Show action result (e.g. a token generated once): value from the vars under resultField.
        if (cfg.showResult) {
          const vars = run.data.vars ?? {};
          const val = cfg.resultField
            ? (cfg.resultField
                .split('.')
                .reduce<unknown>(
                  (o, k) =>
                    o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined,
                  vars
                ) ?? '')
            : vars;
          setResult(typeof val === 'string' ? val : JSON.stringify(val, null, 2));
        }
      } else {
        await api.post(`/api/apps/${appId}/records/${encodeURIComponent(collection)}`, {
          ...(recordKey ? { recordKey } : {}),
          data,
        });
      }
      setMessage(cfg.successMessage ?? t('recordForm.saved'));
      if (!isEdit && cfg.clearOnSuccess) {
        // Cleared means: back to the defaults (ADR 0273) — on the construction site the chosen
        // order stays, and the next booking starts again with today and 8 hours.
        const cleared: Record<string, unknown> = {};
        for (const f of fields) cleared[f.name] = vorgaben[f.name] ?? '';
        gesetzteVorgaben.current = { ...vorgaben };
        setValues(cleared);
      }
      afterSuccess();
    } catch (err) {
      // Translated with the field findings, not the server's raw English message.
      setError(apiErrorLine(err, t));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Delete with a preceding reference warning (ADR 0030): if something points to this record,
   * the user gets to see the count and decides. **Advisory, not blocking** — the
   * record store enforces no referential integrity, and a cleanup delete must remain
   * possible. If the check itself fails, it deletes as before: a warning that cannot be
   * fetched must not prevent the operation.
   */
  const remove = async (skipReferenceCheck = false) => {
    if (!recordKey) return;
    setError('');
    setBusy(true);
    try {
      if (!skipReferenceCheck) {
        try {
          const res = await api.get<{ data: IncomingReference[] }>(
            `/api/apps/${appId}/records/${encodeURIComponent(collection)}/${encodeURIComponent(recordKey)}/references`
          );
          if (res.data.length > 0) {
            setIncoming(res.data);
            setBusy(false);
            return;
          }
        } catch {
          // Check not available → delete as before (see comment above).
        }
      }
      setIncoming(null);
      await api.delete(
        `/api/apps/${appId}/records/${encodeURIComponent(collection)}/${encodeURIComponent(recordKey)}`
      );
      setMessage(t('recordForm.deleted'));
      afterSuccess();
    } catch (err) {
      setError(apiErrorLine(err, t));
    } finally {
      setBusy(false);
    }
  };

  // Without a collection the form is unconfigured only if it also has no action submit target.
  if (!collection && !cfg.submitActionId && !cfg.readOnly) {
    return (
      <div className="p-3 text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg">
        {t('recordForm.noCollection')}
      </div>
    );
  }

  // Structure (ADR 0485): kind, sections, width per field — pure in `formular-raster.ts`.
  const art = formularArt(cfg.layout, generation);
  const abschnitte = formularAbschnitte(fields, cfg.groups);
  const mitGruppen = abschnitte.some((a) => a.titel !== null);

  // The field as the rules currently show it: star for “Pflicht, wenn …” (required if …), for a status chain only
  // the previous value and its next steps (ADR 0406).
  const mitRegeln = (f: FormField): FormField => {
    const erlaubt = f.type === 'select' ? erlaubteWerte(f, ketten, ausgang[f.name]) : f.options;
    return {
      ...f,
      ...(pflichtDurchRegel.has(f.name) ? { required: true } : {}),
      ...(erlaubt ? { options: erlaubt } : {}),
    };
  };

  const feld = (f: FormField) => (
    <FieldControl
      key={f.name}
      field={mitRegeln(f)}
      value={values[f.name]}
      disabled={busy || cfg.readOnly === true}
      appId={appId}
      pageId={pageId}
      elementId={element.id}
      onChange={(v) => setField(f.name, v)}
      g2={g2}
      voll={feldBreiteVoll(f, art)}
      zusatz={feldZusatz(f, generation)}
      {...(g2 && fehlend.has(f.name) ? { ungueltig: true } : {})}
    />
  );

  const rasterStil =
    art === 'raster' ? { gridTemplateColumns: `repeat(${cfg.gridCols ?? 2}, minmax(0, 1fr))` } : {};
  const leer = fields.length === 0 && !modellLaedt && (
    <p className="text-xs text-gray-400 dark:text-gray-500">{t('recordForm.noFields')}</p>
  );

  const warnung = incoming !== null && (
    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-900/20">
      <p className="mb-1 font-medium text-amber-900 dark:text-amber-200">
        {t('recordForm.referencedTitle')}
      </p>
      <ul className="mb-2 list-inside list-disc text-amber-900 dark:text-amber-200">
        {incoming.map((r) => (
          <li key={`${r.collection}.${r.field}`}>
            {t('recordForm.referencedBy', {
              count: r.count,
              collection: r.collection,
              field: r.field,
            })}
          </li>
        ))}
      </ul>
      <p className="mb-2 text-amber-900 dark:text-amber-200">{t('recordForm.referencedHint')}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setIncoming(null)}
          disabled={busy}
          className="rounded border border-amber-400 px-3 py-1 text-sm text-amber-900 disabled:opacity-50 dark:border-amber-600 dark:text-amber-200"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          data-testid="record-delete-anyway"
          onClick={() => void remove(true)}
          disabled={busy}
          className="rounded bg-red-600 px-3 py-1 text-sm text-white hover:bg-red-700 disabled:opacity-50"
        >
          {t('recordForm.deleteAnyway')}
        </button>
      </div>
    </div>
  );
  const ergebnis = result !== null && (
    <div
      data-testid="record-result"
      className="mt-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-2"
    >
      {cfg.resultLabel && (
        <div className="text-xs font-medium text-amber-700 dark:text-amber-300 mb-1">
          {cfg.resultLabel}
        </div>
      )}
      <code className="block text-xs break-all whitespace-pre-wrap text-gray-800 dark:text-gray-100 select-all">
        {result}
      </code>
    </div>
  );
  const absendeText = cfg.submitLabel ?? (isEdit ? t('recordForm.update') : t('recordForm.create'));

  // ── Generation 2: header, scrolling field area, sticky save bar (ADR 0485) ──────────────────
  if (g2) {
    // In the tab the tab's card already indents (ADR 0483): no border of its own, tighter spacing —
    // only room for the focus ring.
    const seitlich = eingerueckt ? 'px-0.5' : 'px-4';
    return (
      <div
        ref={wurzel}
        data-testid="record-form"
        data-formular-aufbau={art}
        className={`flex max-h-full min-h-0 flex-col ${FORM_CLIP} ${karte.flaeche}`}
        {...karte.attribut}
      >
        {cfg.title && (
          <div
            className={`shrink-0 ${eingerueckt ? 'pb-2' : 'border-b border-edge py-3'} ${seitlich}`}
          >
            <h3 className={karte.titel('text-sm font-semibold text-content-strong')}>
              {cfg.title}
            </h3>
          </div>
        )}
        {/* The field area scrolls, header and bar stay. `@container/formular`: the number of columns
        depends on the width of this area, not on the window. */}
        <div
          className={`@container/formular min-h-0 shrink overflow-y-auto ${eingerueckt ? 'pb-3' : `pb-4 ${cfg.title ? 'pt-1' : ''}`} ${seitlich}`}
        >
          {leer}
          {abschnitte.map((a, i) => (
            <FormularAbschnittG2
              key={a.felder[0]?.name ?? i}
              titel={a.titel}
              erster={i === 0}
              eingerueckt={eingerueckt}
              art={art}
              rasterStil={rasterStil}
            >
              {a.felder.map(feld)}
            </FormularAbschnittG2>
          ))}
          {warnung}
          {ergebnis}
        </div>
        <div
          data-formular-leiste=""
          className={`${FORMULAR_LEISTE} ${eingerueckt ? 'px-0.5 pb-1 pt-3' : 'px-4 py-3'}`}
        >
          {cfg.readOnly ? (
            <p className="text-xs text-content-faint" data-testid="record-readonly">
              {t('recordForm.readOnly')}
            </p>
          ) : (
            <>
              {cfg.allowDelete && isEdit && (
                <button
                  type="button"
                  onClick={() => void remove()}
                  disabled={busy}
                  className={`${KNOPF_G2} px-2.5 ${LOESCHEN_G2}`}
                >
                  <Trash2 size={16} aria-hidden />
                  {t('recordForm.delete')}
                </button>
              )}
              <p
                role={error ? 'alert' : 'status'}
                className={`min-w-0 flex-1 text-[13px] leading-5 ${error ? MELDUNG_FEHLER_G2 : MELDUNG_ERFOLG_G2}`}
              >
                {error || message}
              </p>
              <button
                type="button"
                data-testid="record-submit"
                onClick={() => void submit()}
                disabled={busy || wartetAufModell}
                className={`${KNOPF_G2} border-[var(--accent-linie,var(--app-accent,#2563eb))] px-3.5 ${akzent('knopf')}`}
              >
                <Check size={16} aria-hidden />
                {absendeText}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // ── Generation 1: as before. New, but only with an explicit setting: `layout: 'auto'`, groups,
  // `fields[].fullWidth`/`suffix` (ADR 0485) — without them the DOM is the old one. ───────────────────
  const isGrid = art === 'raster';
  const istAuto = art === 'auto';

  // `max-h-full overflow-y-auto`: if the form has more fields than its grid cell is tall,
  // it scrolls within itself. Before, the cell cut off the rest — including the submit button —, and in
  // inspection mode it protruded over the elements below (ADR 0261). Without a fixed height of the
  // parent (dialog, container) the limit does not apply and the form grows as before.
  return (
    <div
      data-testid="record-form"
      className={`flex max-h-full flex-col gap-3 overflow-y-auto ${eingerueckt ? 'p-0.5' : 'p-4'} ${karte.flaeche} ${istAuto ? '@container/formular' : ''}`.trimEnd()}
      {...karte.attribut}
    >
      {cfg.title && (
        <h3 className={karte.titel('text-sm font-semibold text-gray-800 dark:text-gray-100')}>
          {cfg.title}
        </h3>
      )}
      <div
        className={
          istAuto
            ? `grid grid-cols-1 gap-3 ${ZWEI_SPALTEN}`
            : isGrid
              ? 'grid gap-3'
              : 'flex flex-col gap-3'
        }
        style={rasterStil}
      >
        {leer}
        {mitGruppen
          ? abschnitte.map((a, i) => (
              <Fragment key={a.felder[0]?.name ?? i}>
                {a.titel !== null && (
                  <h4
                    className={`${isGrid || istAuto ? 'col-span-full ' : ''}pt-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400`}
                  >
                    {a.titel}
                  </h4>
                )}
                {a.felder.map(feld)}
              </Fragment>
            ))
          : fields.map(feld)}
      </div>

      {cfg.readOnly ? (
        <p className="pt-1 text-xs text-content-faint" data-testid="record-readonly">
          {t('recordForm.readOnly')}
        </p>
      ) : (
        // Finger size (44 px) like the card buttons (ADR 0390): forms are submitted on the tablet.
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            data-testid="record-submit"
            onClick={() => void submit()}
            disabled={busy || wartetAufModell}
            className={`min-h-11 px-4 py-2 ${akzent('knopf')} text-sm rounded-lg transition-colors disabled:opacity-50`}
          >
            {absendeText}
          </button>
          {cfg.allowDelete && isEdit && (
            <button
              type="button"
              onClick={() => void remove()}
              disabled={busy}
              className="min-h-11 px-4 py-2 bg-white dark:bg-gray-800 text-red-600 dark:text-red-400 text-sm rounded-lg border border-red-300 dark:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-50"
            >
              {t('recordForm.delete')}
            </button>
          )}
          {message && <span className="text-xs text-green-600 dark:text-green-400">{message}</span>}
          {error && <span className="text-xs text-red-500 dark:text-red-400">{error}</span>}
        </div>
      )}

      {warnung}
      {ergebnis}
    </div>
  );
}

/**
 * A section of the form (generation 2): subheading and the grid of its fields, marked up as a
 * group so that a screen reader names the heading on entering.
 */
function FormularAbschnittG2({
  titel,
  erster,
  eingerueckt,
  art,
  rasterStil,
  children,
}: {
  titel: string | null;
  erster: boolean;
  eingerueckt: boolean;
  art: FormularArt;
  rasterStil: CSSProperties;
  children: ReactNode;
}) {
  const id = useId();
  const raster =
    art === 'auto'
      ? `grid grid-cols-1 gap-3 ${ZWEI_SPALTEN}`
      : art === 'raster'
        ? 'grid gap-3'
        : 'flex flex-col gap-3';
  // Without a heading the first section begins with spacing from the header; with a heading it carries it.
  // In the tab, room for the focus ring is enough.
  const oben = titel === null && erster ? (eingerueckt ? 'pt-0.5' : 'pt-3') : '';
  return (
    <div
      {...(titel !== null ? { role: 'group', 'aria-labelledby': id } : {})}
      className={erster ? '' : 'mt-1'}
    >
      {titel !== null && (
        <h4 id={id} className={GRUPPE_TITEL_G2}>
          {titel}
        </h4>
      )}
      <div className={`${raster} ${oben}`.trim()} style={rasterStil}>
        {children}
      </div>
    </div>
  );
}

/** The input field without focus color — that comes from the accent (`akzent('fokus')`, ADR 0475). */
const INPUT_BASIS =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 disabled:opacity-50';

function FieldControl({
  field,
  value,
  disabled,
  appId,
  pageId,
  elementId,
  onChange,
  g2 = false,
  voll = false,
  zusatz,
  ungueltig,
}: {
  field: FormField;
  value: unknown;
  disabled: boolean;
  /** For fields that reload at runtime (reference selection). */
  appId: number;
  pageId: number;
  elementId: number;
  onChange: (value: unknown) => void;
  /** Look of look generation 2 (ADR 0485). */
  g2?: boolean;
  /** Full row in the two- or multi-column form. */
  voll?: boolean;
  /** Unit on the right in the field and the label for it (`formular-raster.ts`). */
  zusatz?: FeldZusatz;
  /** Required field empty on submit (generation 2 only). */
  ungueltig?: boolean;
}) {
  const label = zusatz?.beschriftung ?? field.label ?? field.name;
  const str = value === undefined || value === null ? '' : String(value);
  // The label belongs to the field: screen readers announce it, and a click puts the cursor inside.
  const controlId = useId();
  const akzent = useAkzent();
  const basis = g2 ? EINGABE_G2 : INPUT_BASIS;
  const inputCls = `${basis} ${akzent('fokus')}`;
  const einzeilig = g2 ? `${inputCls} ${EINZEILIG_G2}` : inputCls;
  const ungueltigAttr = ungueltig ? ({ 'aria-invalid': true } as const) : {};
  const einheit = zusatz?.zusatz ?? null;
  const breite = voll ? 'col-span-full ' : '';

  if (field.type === 'boolean') {
    return (
      <label
        {...(g2 ? { 'data-feld': field.name } : {})}
        className={
          g2
            ? `${breite}flex min-h-9 items-center gap-2 self-end text-sm text-content-strong max-lg:min-h-11`
            : `${breite}flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200`
        }
      >
        <input
          type="checkbox"
          data-testid={`field-${field.name}`}
          checked={value === true || value === 'true'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className={
            g2
              ? `h-4 w-4 rounded border-edge-strong ${akzent('haken')}`
              : 'rounded border-gray-300 dark:border-gray-600'
          }
          {...ungueltigAttr}
        />
        {label}
        {field.required && <span className={g2 ? PFLICHT_G2 : 'text-red-500'}>*</span>}
        {field.helpText && (
          <span
            className={
              g2
                ? 'block text-[13px] text-content-muted'
                : 'block text-xs text-gray-400 dark:text-gray-500'
            }
          >
            {field.helpText}
          </span>
        )}
      </label>
    );
  }

  const eingabe =
    field.type === 'reference' ? (
      <ReferenceFieldControl
        id={controlId}
        field={field}
        value={str}
        disabled={disabled}
        appId={appId}
        onChange={onChange}
        g2={g2}
        {...(ungueltig ? { ungueltig } : {})}
      />
    ) : field.type === 'json' ? (
      <JsonFieldControl name={field.name} value={str} onChange={onChange} />
    ) : field.type === 'multiselect' ? (
      <MultiSelectFieldControl
        id={controlId}
        field={field}
        value={value}
        disabled={disabled}
        onChange={onChange}
        className={g2 ? `${inputCls} py-1` : inputCls}
        appId={appId}
        pageId={pageId}
        elementId={elementId}
        {...(ungueltig ? { ungueltig } : {})}
      />
    ) : field.type === 'select' ? (
      <SelectFieldControl
        id={controlId}
        field={field}
        value={str}
        disabled={disabled}
        onChange={onChange}
        className={einzeilig}
        appId={appId}
        pageId={pageId}
        elementId={elementId}
        g2={g2}
        {...(ungueltig ? { ungueltig } : {})}
      />
    ) : field.type === 'textarea' ? (
      <textarea
        id={controlId}
        data-testid={`field-${field.name}`}
        value={str}
        disabled={disabled}
        placeholder={field.placeholder}
        rows={3}
        maxLength={field.maxLength}
        onChange={(e) => onChange(e.target.value)}
        className={g2 ? `${inputCls} min-h-[72px] py-2` : inputCls}
        {...ungueltigAttr}
      />
    ) : (
      <input
        id={controlId}
        data-testid={`field-${field.name}`}
        type={
          field.type === 'number'
            ? 'number'
            : field.type === 'date'
              ? 'date'
              : field.type === 'datetime'
                ? 'datetime-local'
                : field.type === 'password'
                  ? 'password'
                  : 'text'
        }
        autoComplete={field.type === 'password' ? 'new-password' : undefined}
        min={inputBound(field.type, field.min)}
        max={inputBound(field.type, field.max)}
        maxLength={field.type === 'text' ? field.maxLength : undefined}
        value={str}
        disabled={disabled}
        placeholder={field.placeholder}
        onChange={(e) =>
          onChange(
            field.type === 'number' ? e.target.valueAsNumber || e.target.value : e.target.value
          )
        }
        // With a unit right-aligned (mockup) and with room for it — the width follows its length.
        className={einheit ? `${einzeilig} ${g2 ? 'text-right' : ''}`.trimEnd() : einzeilig}
        {...(einheit
          ? {
              style: { paddingRight: `calc(${einheit.length}ch + 1.25rem)` },
              'aria-describedby': `${controlId}-einheit`,
            }
          : {})}
        {...ungueltigAttr}
      />
    );

  return (
    <div
      className={g2 ? `${breite}flex min-w-0 flex-col gap-[5px]` : `${breite}flex flex-col gap-1`}
      {...(g2 ? { 'data-feld': field.name } : {})}
    >
      <label
        htmlFor={field.type === 'json' ? undefined : controlId}
        className={
          g2
            ? 'text-[13px] font-medium text-content-strong'
            : 'text-xs font-medium text-gray-600 dark:text-gray-300'
        }
      >
        {label}
        {field.required && <span className={g2 ? PFLICHT_G2 : 'text-red-500'}> *</span>}
      </label>
      {einheit ? (
        <div className="relative">
          {eingabe}
          <span
            id={`${controlId}-einheit`}
            className={
              g2
                ? 'pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[13px] text-content-subtle'
                : 'pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-gray-500 dark:text-gray-400'
            }
          >
            {einheit}
          </span>
        </div>
      ) : (
        eingabe
      )}
      {field.helpText && (
        <p
          className={
            g2 ? 'text-[13px] text-content-muted' : 'text-xs text-gray-400 dark:text-gray-500'
          }
        >
          {field.helpText}
        </p>
      )}
    </div>
  );
}

/**
 * Selection from generation 2 on: the native `<select>` without a system arrow, with an arrow of its own — so it stands as
 * tall and framed as the input next to it (Chrome ignores `line-height` on the `<select>`, it takes the height
 * itself). The list itself stays the system's; a control of its own is a project of its own
 * (ADR 0485).
 */
function AuswahlHuelle({ g2, children }: { g2: boolean; children: ReactNode }) {
  if (!g2) return <>{children}</>;
  return (
    <div className="relative">
      {children}
      <ChevronDown
        size={16}
        aria-hidden
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-content-subtle"
      />
    </div>
  );
}
/**
 * Reference field in the record-form (ADR 0030, field type `reference`): offers the records of the
 * target collection for selection, instead of having an ID typed in — exactly the gain for which the
 * type exists. The `record_key` is stored, the `display` field is shown.
 */
function ReferenceFieldControl({
  id,
  field,
  value,
  disabled,
  appId,
  onChange,
  g2 = false,
  ungueltig,
}: {
  /** Identifier for the field's label. */
  id?: string;
  field: FormField;
  value: string;
  disabled: boolean;
  appId: number;
  onChange: (value: unknown) => void;
  g2?: boolean;
  ungueltig?: boolean;
}) {
  const { t } = useTranslation();
  const fokus = useAkzent()('fokus');
  const inputCls = g2
    ? `${EINGABE_G2} ${fokus} ${EINZEILIG_G2} ${AUSWAHL_G2}`
    : `${INPUT_BASIS} ${fokus}`;
  const target = field.reference?.collection ?? '';
  const display = field.reference?.display ?? '';

  const { options, isLoading } = useReferenceOptions(appId, target, display);

  // A value that the selection does not know (target deleted or from an import) must not
  // silently disappear — it stays visible as an entry of its own.
  const known = options.some((o) => o.key === value);

  return (
    <AuswahlHuelle g2={g2}>
      <select
        id={id}
        data-testid={`field-${field.name}`}
        value={value}
        disabled={disabled || isLoading}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
        {...(ungueltig ? { 'aria-invalid': true } : {})}
      >
        <option value="" />
        {value !== '' && !known && <option value={value}>{value}</option>}
        {options.map((opt) => (
          <option key={opt.key} value={opt.key}>
            {opt.label}
          </option>
        ))}
        {!isLoading && options.length === 0 && target !== '' && (
          <option value="" disabled>
            {t('recordForm.referenceEmpty', { collection: target })}
          </option>
        )}
      </select>
    </AuswahlHuelle>
  );
}

/** JSON field in the record-form: CodeMirror editor (lazy) + inline parse error; value stays text. */
function JsonFieldControl({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string;
  onChange: (value: unknown) => void;
}) {
  const err = jsonError(value);
  return (
    <div className="flex flex-col gap-1" data-testid={`field-${name}`}>
      <Suspense
        fallback={
          <div className="h-32 rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800" />
        }
      >
        <JsonEditor value={value} onChange={onChange} height="140px" />
      </Suspense>
      {err && <span className="text-xs text-red-500 dark:text-red-400">{err}</span>}
    </div>
  );
}

/**
 * Selection field of a form: fixed list (`options`) **or** the rows of another
 * page element (`optionsSource`).
 *
 * As a component of its own, not as a hook in the field renderer: `useElementValue` subscribes to exactly one
 * element, and the renderer runs per field — a hook there would violate the rules of hooks as soon as
 * the field list changes. The same reason the table building block has `EditSelectField`.
 */
/**
 * The selection values of a form field — from a fixed list, another element or a
 * data source of its own.
 *
 * As a hook, because single and multiple selection need the same resolution: a second copy would be
 * the place where the two drift apart.
 */
function useFieldOptions(
  field: FormField,
  appId: number,
  pageId: number,
  elementId: number
): { value: string; label: string }[] {
  const src = field.optionsSource;
  const ausDatenquelle = Boolean(src?.source);
  // Both hooks always run — only the query is switched off if there is nothing to fetch.
  const quelle = useElementValue(ausDatenquelle ? null : (src?.ref ?? null));
  const { data: geladen } = useQuery({
    queryKey: ['field-options', appId, pageId, elementId, field.name],
    queryFn: () =>
      api.post<{ data: { options: { value: string; label: string }[] } }>(
        `/api/apps/${appId}/pages/${pageId}/elements/${elementId}/field-options`,
        { field: field.name }
      ),
    enabled: ausDatenquelle && Number.isFinite(appId) && Number.isFinite(pageId),
    staleTime: 30_000,
    select: (r) => r.data.options,
  });

  if (ausDatenquelle) return geladen ?? [];
  if (src?.ref) {
    return optionsFromValue(quelle, {
      ref: src.ref,
      valueField: src.valueField,
      ...(src.labelField !== undefined ? { labelField: src.labelField } : {}),
    });
  }
  // The fixed list reads like the table's badge: a short meaning from the data model, else the value.
  const labels = auswahlBeschriftungen(field.valueMeanings);
  return (field.options ?? []).map((o) => ({ value: o, label: labels[o] ?? o }));
}

/**
 * An explicit field list does not repeat the data model: a field without `valueMeanings` of its own takes
 * those of the same-named field of the table schema (BA18). Its own entry wins — even an empty one.
 */
function mitBeschriftungAusSchema(
  felder: FormField[],
  schemaFelder: readonly FormField[] | undefined
): FormField[] {
  if (!schemaFelder?.length) return felder;
  const bedeutung = new Map(schemaFelder.map((f) => [f.name, f.valueMeanings]));
  return felder.map((f) => {
    const vm = f.valueMeanings === undefined ? bedeutung.get(f.name) : undefined;
    return vm ? { ...f, valueMeanings: vm } : f;
  });
}

function SelectFieldControl({
  id,
  field,
  value,
  disabled,
  onChange,
  className,
  appId,
  pageId,
  elementId,
  g2 = false,
  ungueltig,
}: {
  /** Identifier for the field's label. */
  id?: string;
  field: FormField;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  className?: string;
  appId: number;
  pageId: number;
  elementId: number;
  g2?: boolean;
  ungueltig?: boolean;
}) {
  const options = useFieldOptions(field, appId, pageId, elementId);

  return (
    <AuswahlHuelle g2={g2}>
      <select
        id={id}
        data-testid={`field-${field.name}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={g2 ? `${className ?? ''} ${AUSWAHL_G2}` : className}
        {...(ungueltig ? { 'aria-invalid': true } : {})}
      >
        <option value="" />
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </AuswahlHuelle>
  );
}

/**
 * Multiple selection of a form (A8) — the same option sources as the single selection.
 *
 * The value is an **array**, not comma-separated text: the form serializes object and
 * array values as JSON anyway, and the target action takes them up again with `$fromJson`. A
 * string would have had to be split by the remote system first — and Core expects `list[str]` for `skills` and
 * `collections` explicitly.
 *
 * Until now a raw JSON text field stood there: whoever wanted to assign a knowledge base to an agent
 * had to type `["wissen"]` and know the names by heart. A typo was noticed only at
 * Core's validation, and so was a forgotten square bracket.
 */
function MultiSelectFieldControl({
  id,
  field,
  value,
  disabled,
  onChange,
  className,
  appId,
  pageId,
  elementId,
  ungueltig,
}: {
  /** Identifier for the field's label. */
  id?: string;
  field: FormField;
  value: unknown;
  disabled?: boolean;
  onChange: (value: unknown) => void;
  className?: string;
  appId: number;
  pageId: number;
  elementId: number;
  ungueltig?: boolean;
}) {
  const options = useFieldOptions(field, appId, pageId, elementId);
  const gewaehlt = Array.isArray(value) ? value.map((v) => String(v)) : [];

  return (
    <select
      id={id}
      multiple
      data-testid={`field-${field.name}`}
      value={gewaehlt}
      disabled={disabled}
      size={Math.min(Math.max(options.length, 3), 8)}
      onChange={(e) => onChange(Array.from(e.target.selectedOptions, (o) => o.value))}
      className={`${className ?? ''} h-auto`}
      {...(ungueltig ? { 'aria-invalid': true } : {})}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}
