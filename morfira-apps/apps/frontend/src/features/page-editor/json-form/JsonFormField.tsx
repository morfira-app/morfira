import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordSchemas } from '../table-config/use-table-config.js';
import { useEditorStore } from '../editor-store.js';
import { fieldsFromModel, fitsForm, type ItemField, type JsonForm } from './json-forms.js';

/**
 * A `json` field of the properties panel (ADR 0621): rows of inputs where the field has a form,
 * the JSON text as the way out — and as the only way where it has none.
 *
 * Two rules hold for both:
 * - **Nothing invalid is stored.** The text field used to write unparsable text into the
 *   configuration as a string; the element then got a text where it expected a list. Now the last
 *   valid state stays, and the field says so.
 * - **Nothing is lost.** The form shows a value only if it has the shape the form writes; keys it
 *   does not know stay in the entry.
 */

const inputCls =
  'min-w-0 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400';
const linkCls = 'text-[11px] text-gray-500 dark:text-gray-400 hover:underline';
const iconBtnCls =
  'shrink-0 w-6 h-6 flex items-center justify-center rounded text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-30';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const PLACEHOLDER = /\$\{[^}]+\}/;

interface Props {
  form?: JsonForm | undefined;
  value: unknown;
  onChange: (value: unknown) => void;
  fieldKey: string;
  placeholder?: string | undefined;
}

export default function JsonFormField({ form, value, onChange, fieldKey, placeholder }: Props) {
  const { t } = useTranslation();
  const fits = form !== undefined && fitsForm(form, value);
  const [asText, setAsText] = useState(!fits);

  if (!form || asText || !fits) {
    return (
      <div>
        <JsonTextField
          value={value}
          onChange={onChange}
          fieldKey={fieldKey}
          placeholder={placeholder}
        />
        {form && fits && (
          <button
            type="button"
            onClick={() => setAsText(false)}
            className={`mt-1 ${linkCls}`}
            data-testid={`cfg-${fieldKey}-as-form`}
          >
            {t('jsonForm.asForm')}
          </button>
        )}
      </div>
    );
  }

  return (
    <div data-testid={`cfg-${fieldKey}`}>
      {form.kind === 'objects' && <ObjectsEditor form={form} value={value} onChange={onChange} />}
      {form.kind === 'values' && <ValuesEditor of={form.of} value={value} onChange={onChange} />}
      {form.kind === 'pairs' && <PairsEditor value={value} onChange={onChange} />}
      <button
        type="button"
        onClick={() => setAsText(true)}
        className={`mt-1 ${linkCls}`}
        data-testid={`cfg-${fieldKey}-as-json`}
      >
        {t('jsonForm.asJson')}
      </button>
    </div>
  );
}

// ── The text field ─────────────────────────────────────────────────────────────────────────────

const toText = (value: unknown): string =>
  typeof value === 'string' ? value : value !== undefined ? JSON.stringify(value, null, 2) : '';

function JsonTextField({ value, onChange, fieldKey, placeholder }: Omit<Props, 'form'>) {
  const { t } = useTranslation();
  const [text, setText] = useState(() => toText(value));
  const [invalid, setInvalid] = useState(false);
  const emitted = useRef<unknown>(value);

  // Another element, an undo, a change from elsewhere: take the new value over. Not while typing —
  // what was emitted comes back as the same value.
  useEffect(() => {
    if (same(value, emitted.current)) return;
    emitted.current = value;
    setText(toText(value));
    setInvalid(false);
  }, [value]);

  const write = (next: string) => {
    setText(next);
    let parsed: unknown;
    try {
      parsed = JSON.parse(next);
    } catch {
      // Empty clears the field; a placeholder is a value of its own (`${page.elements.x.value}`).
      if (next.trim() !== '' && !PLACEHOLDER.test(next)) {
        setInvalid(true);
        return;
      }
      parsed = next;
    }
    setInvalid(false);
    emitted.current = parsed;
    onChange(parsed);
  };

  return (
    <>
      <textarea
        data-testid={`cfg-${fieldKey}`}
        value={text}
        onChange={(e) => write(e.target.value)}
        rows={4}
        spellCheck={false}
        placeholder={placeholder ?? '[]'}
        aria-invalid={invalid || undefined}
        className={`w-full font-mono resize-none ${inputCls} ${
          invalid ? 'border-red-400 dark:border-red-500 focus:ring-red-400' : ''
        }`}
      />
      {invalid && (
        <p role="alert" className="mt-0.5 text-[11px] leading-snug text-red-600 dark:text-red-400">
          {t('jsonForm.invalid')}
        </p>
      )}
    </>
  );
}

// ── Rows that are edited as a draft ────────────────────────────────────────────────────────────

/**
 * Rows live as a draft in the editor: a row just added is empty and must not be written as an
 * empty entry. `toValue` drops what is empty; the draft is rebuilt only when the value changes from
 * outside.
 */
function useRows<Row>(
  value: unknown,
  toRows: (value: unknown) => Row[],
  toValue: (rows: Row[]) => unknown,
  onChange: (value: unknown) => void
) {
  const [rows, setRows] = useState<Row[]>(() => toRows(value));
  const emitted = useRef<unknown>(value);
  useEffect(() => {
    if (same(value, emitted.current)) return;
    emitted.current = value;
    setRows(toRows(value));
    // `toRows` is a pure function of the editor — only the value decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const write = (next: Row[]) => {
    setRows(next);
    const out = toValue(next);
    emitted.current = out;
    onChange(out);
  };
  return { rows, write };
}

function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

function RowButtons({
  index,
  count,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const n = index + 1;
  return (
    <span className="flex shrink-0">
      <button
        type="button"
        className={iconBtnCls}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
        aria-label={t('jsonForm.up', { n })}
      >
        ↑
      </button>
      <button
        type="button"
        className={iconBtnCls}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
        aria-label={t('jsonForm.down', { n })}
      >
        ↓
      </button>
      <button
        type="button"
        className={iconBtnCls}
        onClick={onRemove}
        aria-label={t('jsonForm.remove', { n })}
      >
        ✕
      </button>
    </span>
  );
}

function AddButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="self-start text-xs text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 disabled:no-underline"
      data-testid="json-form-add"
    >
      + {t('jsonForm.add')}
    </button>
  );
}

function Empty() {
  const { t } = useTranslation();
  return <p className="text-xs text-gray-400 dark:text-gray-500">{t('jsonForm.empty')}</p>;
}

/** A number as soon as the text is one; until then (and for a placeholder) the text as typed. */
const numberOrText = (raw: string): string | number =>
  /^-?\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;

// ── A list of entries ──────────────────────────────────────────────────────────────────────────

type Entry = Record<string, unknown>;
const isEmptyEntry = (entry: Entry) => Object.keys(entry).length === 0;

function ObjectsEditor({
  form,
  value,
  onChange,
}: {
  form: Extract<JsonForm, { kind: 'objects' }>;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { rows, write } = useRows<Entry>(
    value,
    (v) => (Array.isArray(v) ? (v as Entry[]).map((e) => ({ ...e })) : []),
    (list) => {
      const filled = list.filter((e) => !isEmptyEntry(e));
      return filled.length > 0 ? filled : '';
    },
    onChange
  );
  const { t } = useTranslation();
  /** Rows whose “more” is open. A row that moves keeps nothing — it is closed again. */
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const set = (i: number, key: string, next: unknown) =>
    write(
      rows.map((row, j) => {
        if (j !== i) return row;
        const copy = { ...row };
        // An emptied field is no field: `"color": ""` would say something else than no color.
        if (next === '' || next === undefined) delete copy[key];
        else copy[key] = next;
        return copy;
      })
    );
  const main = form.fields.filter((f) => !f.more);
  const more = form.fields.filter((f) => f.more);

  return (
    <div className="flex flex-col gap-1.5">
      {rows.length === 0 && <Empty />}
      {rows.length === 0 && form.prefill === 'record-schema' && (
        <RecordSchemaPrefill onFill={(entries) => write(entries)} />
      )}
      {rows.map((row, i) => (
        <div
          key={i}
          className="rounded border border-gray-200 dark:border-gray-700 p-1.5 flex items-start gap-1"
          data-testid="json-form-row"
        >
          <div className="flex flex-1 min-w-0 flex-wrap items-center gap-1">
            {main.map((field) => (
              <EntryInput
                key={field.key}
                field={field}
                index={i}
                value={row[field.key]}
                onChange={(next) => set(i, field.key, next)}
              />
            ))}
            {more.length > 0 && (
              <button
                type="button"
                className={linkCls}
                aria-expanded={open.has(i)}
                onClick={() =>
                  setOpen((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(i)) next.add(i);
                    return next;
                  })
                }
                data-testid="json-form-more"
              >
                {open.has(i)
                  ? t('jsonForm.less')
                  : t('jsonForm.more', { n: more.filter((f) => row[f.key] !== undefined).length })}
              </button>
            )}
            {open.has(i) &&
              more.map((field) => (
                <EntryInput
                  key={field.key}
                  field={field}
                  index={i}
                  value={row[field.key]}
                  onChange={(next) => set(i, field.key, next)}
                />
              ))}
          </div>
          <RowButtons
            index={i}
            count={rows.length}
            onMove={(to) => {
              setOpen(new Set());
              write(moved(rows, i, to));
            }}
            onRemove={() => {
              setOpen(new Set());
              write(rows.filter((_, j) => j !== i));
            }}
          />
        </div>
      ))}
      <AddButton
        onClick={() => write([...rows, {}])}
        disabled={form.max !== undefined && rows.length >= form.max}
      />
    </div>
  );
}

function EntryInput({
  field,
  index,
  value,
  onChange,
}: {
  field: ItemField;
  index: number;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const label = t(`jsonForm.col.${field.key}`);
  const shown = value === undefined || value === null ? '' : String(value);
  const common = {
    'aria-label': `${label} ${index + 1}`,
    title: label,
    'data-field': field.key,
  };
  const width = field.wide ? 'w-full' : 'flex-1 basis-[45%]';

  if (field.kind === 'boolean') {
    return (
      <label className="flex shrink-0 items-center gap-1 text-xs text-content-muted">
        <input
          type="checkbox"
          checked={value === true}
          // Unset is the absent key — `"required": false` would only repeat the default.
          onChange={(e) => onChange(e.target.checked ? true : undefined)}
          data-field={field.key}
        />
        {label}
      </label>
    );
  }
  if (field.kind === 'tri') {
    return (
      <select
        {...common}
        value={value === true ? 'true' : value === false ? 'false' : ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}
        className={`${inputCls} ${width}`}
      >
        <option value="">
          {label}: {t('jsonForm.auto')}
        </option>
        <option value="true">
          {label}: {t('jsonForm.yes')}
        </option>
        <option value="false">
          {label}: {t('jsonForm.no')}
        </option>
      </select>
    );
  }
  if (field.kind === 'list') {
    return (
      <ListInput
        value={value}
        onChange={onChange}
        label={label}
        index={index}
        fieldKey={field.key}
        className={`${inputCls} ${width}`}
      />
    );
  }
  if (field.kind === 'select') {
    const options = field.options ?? [];
    return (
      <select
        {...common}
        value={shown}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} ${width}`}
      >
        <option value="">{label} —</option>
        {/* A stored value outside the list stays selectable — otherwise opening would drop it. */}
        {shown !== '' && !options.includes(shown) && <option value={shown}>{shown}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind === 'color') {
    return (
      <span className={`flex items-center gap-1 ${width}`}>
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(shown) ? shown : '#6366f1'}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} ${index + 1} (${t('jsonForm.picker')})`}
          className="shrink-0 w-6 h-6 rounded border border-gray-200 dark:border-gray-700 cursor-pointer p-0.5"
        />
        <input
          {...common}
          type="text"
          value={shown}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label}
          className={`${inputCls} flex-1 font-mono`}
        />
      </span>
    );
  }
  return (
    <input
      {...common}
      type="text"
      inputMode={field.kind === 'number' ? 'decimal' : undefined}
      value={shown}
      onChange={(e) =>
        onChange(field.kind === 'number' ? numberOrText(e.target.value) : e.target.value)
      }
      placeholder={label}
      className={`${inputCls} ${width}`}
    />
  );
}

const splitList = (text: string): string[] =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');

/**
 * Plain values typed with commas. The text is the input's own: writing the parsed list back into
 * the field would swallow the comma just typed.
 */
function ListInput({
  value,
  onChange,
  label,
  index,
  fieldKey,
  className,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  label: string;
  index: number;
  fieldKey: string;
  className: string;
}) {
  const stored = Array.isArray(value) ? value.map((v) => String(v)) : [];
  const [text, setText] = useState(() => stored.join(', '));
  const key = JSON.stringify(stored);
  useEffect(() => {
    // The row moved, or the value changed from outside: show what is stored.
    setText((current) => (same(splitList(current), stored) ? current : stored.join(', ')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <input
      type="text"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const list = splitList(e.target.value);
        onChange(list.length > 0 ? list : undefined);
      }}
      placeholder={label}
      aria-label={`${label} ${index + 1}`}
      title={label}
      data-field={fieldKey}
      className={className}
    />
  );
}

/**
 * “Take the fields from the data model” — for an empty list of a form that writes into a table
 * with a stored model. Whoever wants to change three fields does not have to type the other ten.
 */
function RecordSchemaPrefill({ onFill }: { onFill: (entries: Record<string, unknown>[]) => void }) {
  const { t } = useTranslation();
  const { selectedElementId, elements } = useEditorStore();
  const config = elements.find((e) => e.id === selectedElementId)?.config as
    | { collection?: unknown }
    | undefined;
  const collection = typeof config?.collection === 'string' ? config.collection.trim() : '';
  const schemas = useRecordSchemas(collection !== '');
  const fields = schemas?.find((s) => s.collection === collection)?.fields ?? [];
  if (fields.length === 0) return null;
  return (
    <button
      type="button"
      onClick={() => onFill(fieldsFromModel(fields))}
      className="self-start text-xs text-blue-600 dark:text-blue-400 hover:underline"
      data-testid="json-form-prefill"
    >
      {t('jsonForm.prefill', { n: fields.length })}
    </button>
  );
}

// ── A list of plain values ─────────────────────────────────────────────────────────────────────

function ValuesEditor({
  of,
  value,
  onChange,
}: {
  of: 'text' | 'number' | 'color';
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const { rows, write } = useRows<string>(
    value,
    (v) => (Array.isArray(v) ? v.map((item) => String(item)) : []),
    (list) => {
      const filled = list.map((s) => s.trim()).filter((s) => s !== '');
      if (filled.length === 0) return '';
      return of === 'number' ? filled.map(numberOrText) : filled;
    },
    onChange
  );
  return (
    <div className="flex flex-col gap-1">
      {rows.length === 0 && <Empty />}
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-1" data-testid="json-form-row">
          {of === 'color' && (
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(row) ? row : '#6366f1'}
              onChange={(e) => write(rows.map((r, j) => (j === i ? e.target.value : r)))}
              aria-label={`${t('jsonForm.entry', { n: i + 1 })} (${t('jsonForm.picker')})`}
              className="shrink-0 w-6 h-6 rounded border border-gray-200 dark:border-gray-700 cursor-pointer p-0.5"
            />
          )}
          <input
            type="text"
            inputMode={of === 'number' ? 'decimal' : undefined}
            value={row}
            onChange={(e) => write(rows.map((r, j) => (j === i ? e.target.value : r)))}
            aria-label={t('jsonForm.entry', { n: i + 1 })}
            className={`${inputCls} flex-1 ${of === 'color' ? 'font-mono' : ''}`}
          />
          <RowButtons
            index={i}
            count={rows.length}
            onMove={(to) => write(moved(rows, i, to))}
            onRemove={() => write(rows.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      <AddButton onClick={() => write([...rows, ''])} />
    </div>
  );
}

// ── Name → value ───────────────────────────────────────────────────────────────────────────────

type Pair = [name: string, value: string];

function PairsEditor({ value, onChange }: { value: unknown; onChange: (value: unknown) => void }) {
  const { t } = useTranslation();
  const { rows, write } = useRows<Pair>(
    value,
    (v) =>
      v !== null && typeof v === 'object' && !Array.isArray(v)
        ? Object.entries(v as Record<string, unknown>).map(([k, x]): Pair => [k, String(x)])
        : [],
    (list) => {
      const out: Record<string, string> = {};
      // A row without a name is not written; of two rows with the same name the lower one wins,
      // as it would in the JSON text.
      for (const [name, x] of list) if (name.trim() !== '') out[name.trim()] = x;
      return Object.keys(out).length > 0 ? out : '';
    },
    onChange
  );
  const set = (i: number, part: 0 | 1, next: string) =>
    write(
      rows.map((row, j): Pair => (j !== i ? row : part === 0 ? [next, row[1]] : [row[0], next]))
    );
  return (
    <div className="flex flex-col gap-1">
      {rows.length === 0 && <Empty />}
      {rows.map(([name, x], i) => (
        <div key={i} className="flex items-center gap-1" data-testid="json-form-row">
          <input
            type="text"
            value={name}
            onChange={(e) => set(i, 0, e.target.value)}
            placeholder={t('jsonForm.name')}
            aria-label={`${t('jsonForm.name')} ${i + 1}`}
            data-field="name"
            className={`${inputCls} w-2/5 font-mono`}
          />
          <input
            type="text"
            value={x}
            onChange={(e) => set(i, 1, e.target.value)}
            placeholder={t('jsonForm.value')}
            aria-label={`${t('jsonForm.value')} ${i + 1}`}
            data-field="value"
            className={`${inputCls} flex-1 font-mono`}
          />
          <button
            type="button"
            className={iconBtnCls}
            onClick={() => write(rows.filter((_, j) => j !== i))}
            aria-label={t('jsonForm.remove', { n: i + 1 })}
          >
            ✕
          </button>
        </div>
      ))}
      <AddButton onClick={() => write([...rows, ['', '']])} />
    </div>
  );
}
