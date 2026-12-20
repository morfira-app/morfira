import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls } from './shared.js';

/**
 * The task contract of a `user_interaction` step as a list:
 * per field key, label, kind (view/change/fill in), type, origin and required.
 * Limits, choice values and a grid's columns are behind “mehr” (more). The state remains a
 * JSON text in the step (like `columns`), so that loading and saving take one path; if it is at the moment
 * not valid JSON, the editor shows the text instead of the list.
 */

export interface TaskFieldDraft {
  key: string;
  label?: string;
  mode: 'show' | 'edit' | 'fill';
  type?: string;
  from?: string;
  help?: string;
  required?: boolean;
  options?: string[];
  min?: number | undefined;
  max?: number | undefined;
  pattern?: string;
  columns?: unknown[];
  allowAddRows?: boolean;
  allowDeleteRows?: boolean;
}

const MODES = ['show', 'edit', 'fill'] as const;
const TYPES = ['text', 'textarea', 'number', 'date', 'select', 'checkbox', 'file', 'rows'] as const;

export function parseTaskFields(text: string): TaskFieldDraft[] | null {
  if (!text.trim()) return [];
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? (v as TaskFieldDraft[]) : null;
  } catch {
    return null;
  }
}

function withoutEmpty(f: TaskFieldDraft): TaskFieldDraft {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === undefined || (Array.isArray(v) && v.length === 0)) continue;
    out[k] = v;
  }
  return out as unknown as TaskFieldDraft;
}

export default function TaskFieldsEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (text: string) => void;
}) {
  const { t } = useTranslation();
  const parsed = parseTaskFields(value);
  const [raw, setRaw] = useState(parsed === null);
  const [open, setOpen] = useState<number | null>(null);

  if (raw || parsed === null) {
    return (
      <Field label={t('workflows.step.taskFields')}>
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={8}
          spellCheck={false}
          className={`${monoCls} resize-y`}
          data-testid="task-fields-json"
        />
        {parsed !== null && (
          <button
            type="button"
            onClick={() => setRaw(false)}
            className="mt-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
          >
            {t('workflows.step.taskFieldsAsList')}
          </button>
        )}
      </Field>
    );
  }

  const fields = parsed;
  const write = (next: TaskFieldDraft[]) =>
    onChange(next.length ? JSON.stringify(next.map(withoutEmpty), null, 2) : '');
  const patch = (i: number, p: Partial<TaskFieldDraft>) =>
    write(fields.map((f, j) => (j === i ? { ...f, ...p } : f)));

  return (
    <div className="flex flex-col gap-1.5" data-testid="task-fields-editor">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
          {t('workflows.step.taskFields')}
        </span>
        <button
          type="button"
          onClick={() => setRaw(true)}
          className="text-[11px] text-gray-500 dark:text-gray-400 hover:underline"
        >
          {t('workflows.step.taskFieldsAsJson')}
        </button>
      </div>
      {fields.length === 0 && (
        <p className="text-xs text-gray-400 dark:text-gray-500">
          {t('workflows.step.taskFieldsEmpty')}
        </p>
      )}
      {fields.map((f, i) => (
        <div
          key={i}
          className="rounded border border-gray-200 dark:border-gray-700 p-1.5 flex flex-col gap-1"
        >
          <div className="flex gap-1">
            <input
              value={f.key}
              onChange={(e) => patch(i, { key: e.target.value })}
              placeholder={t('workflows.step.taskFieldKey')}
              aria-label={t('workflows.step.taskFieldKey')}
              className={`${monoCls} flex-1 min-w-0`}
            />
            <select
              value={f.mode}
              onChange={(e) => patch(i, { mode: e.target.value as TaskFieldDraft['mode'] })}
              aria-label={t('workflows.step.taskFieldMode')}
              className={`${inputCls} w-24`}
            >
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`workflows.step.taskMode.${m}`)}
                </option>
              ))}
            </select>
            <select
              value={f.type ?? 'text'}
              onChange={(e) => patch(i, { type: e.target.value })}
              aria-label={t('workflows.step.taskFieldType')}
              className={`${inputCls} w-24`}
            >
              {TYPES.map((ty) => (
                <option key={ty} value={ty}>
                  {t(`workflows.step.taskType.${ty}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-1">
            <input
              value={f.label ?? ''}
              onChange={(e) => patch(i, { label: e.target.value })}
              placeholder={t('workflows.step.taskFieldLabel')}
              aria-label={t('workflows.step.taskFieldLabel')}
              className={`${inputCls} flex-1 min-w-0`}
            />
            <input
              value={f.from ?? ''}
              onChange={(e) => patch(i, { from: e.target.value })}
              placeholder={t('workflows.step.taskFieldFrom')}
              aria-label={t('workflows.step.taskFieldFrom')}
              className={`${monoCls} flex-1 min-w-0`}
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
            {f.mode !== 'show' && (
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={!!f.required}
                  onChange={(e) => patch(i, { required: e.target.checked })}
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                {t('workflows.step.taskFieldRequired')}
              </label>
            )}
            <button
              type="button"
              onClick={() => setOpen(open === i ? null : i)}
              className="text-blue-600 dark:text-blue-400 hover:underline"
            >
              {open === i ? t('workflows.step.taskFieldLess') : t('workflows.step.taskFieldMore')}
            </button>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() =>
                i > 0 &&
                write(
                  fields.map((x, j) => (j === i - 1 ? fields[i]! : j === i ? fields[i - 1]! : x))
                )
              }
              disabled={i === 0}
              aria-label={t('workflows.step.taskFieldUp')}
              className="px-1 disabled:opacity-30"
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => write(fields.filter((_, j) => j !== i))}
              aria-label={t('workflows.step.taskFieldRemove')}
              className="px-1 text-gray-400 hover:text-red-500"
            >
              ✕
            </button>
          </div>
          {open === i && (
            <div className="flex flex-col gap-1 pt-1 border-t border-gray-100 dark:border-gray-700">
              <input
                value={f.help ?? ''}
                onChange={(e) => patch(i, { help: e.target.value })}
                placeholder={t('workflows.step.taskFieldHelp')}
                aria-label={t('workflows.step.taskFieldHelp')}
                className={inputCls}
              />
              {f.type === 'select' && (
                <input
                  value={(f.options ?? []).join(', ')}
                  onChange={(e) =>
                    patch(i, {
                      options: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder={t('workflows.step.taskFieldOptions')}
                  aria-label={t('workflows.step.taskFieldOptions')}
                  className={inputCls}
                />
              )}
              {f.type === 'number' && (
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={f.min ?? ''}
                    onChange={(e) =>
                      patch(i, { min: e.target.value === '' ? undefined : Number(e.target.value) })
                    }
                    placeholder={t('workflows.step.taskFieldMin')}
                    aria-label={t('workflows.step.taskFieldMin')}
                    className={inputCls}
                  />
                  <input
                    type="number"
                    value={f.max ?? ''}
                    onChange={(e) =>
                      patch(i, { max: e.target.value === '' ? undefined : Number(e.target.value) })
                    }
                    placeholder={t('workflows.step.taskFieldMax')}
                    aria-label={t('workflows.step.taskFieldMax')}
                    className={inputCls}
                  />
                </div>
              )}
              {(f.type ?? 'text') === 'text' && (
                <input
                  value={f.pattern ?? ''}
                  onChange={(e) => patch(i, { pattern: e.target.value })}
                  placeholder={t('workflows.step.taskFieldPattern')}
                  aria-label={t('workflows.step.taskFieldPattern')}
                  className={monoCls}
                />
              )}
              {f.type === 'rows' && <RowsColumns field={f} onChange={(p) => patch(i, p)} />}
            </div>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => write([...fields, { key: '', mode: 'fill', type: 'text' }])}
        className="self-start text-xs text-blue-600 dark:text-blue-400 hover:underline"
      >
        + {t('workflows.step.taskFieldAdd')}
      </button>
    </div>
  );
}

/** Columns and switches of a `rows` field — the columns as JSON, as with the previous grid. */
function RowsColumns({
  field,
  onChange,
}: {
  field: TaskFieldDraft;
  onChange: (p: Partial<TaskFieldDraft>) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(field.columns ? JSON.stringify(field.columns, null, 2) : '');
  const [bad, setBad] = useState(false);
  return (
    <>
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value.trim()) {
            setBad(false);
            onChange({ columns: [] });
            return;
          }
          try {
            const v = JSON.parse(e.target.value) as unknown;
            if (!Array.isArray(v)) throw new Error('no array');
            setBad(false);
            onChange({ columns: v });
          } catch {
            setBad(true);
          }
        }}
        rows={4}
        spellCheck={false}
        aria-label={t('workflows.step.interactionColumns')}
        placeholder={'[\n  { "key": "rabatt", "additional": true, "inputType": "number" }\n]'}
        className={`${monoCls} resize-y${bad ? ' border-red-400' : ''}`}
      />
      <div className="flex gap-3 text-xs text-gray-600 dark:text-gray-300">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={field.allowAddRows !== false}
            onChange={(e) => onChange({ allowAddRows: e.target.checked })}
            className="h-3.5 w-3.5 accent-blue-600"
          />
          {t('workflows.step.allowAddRows')}
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={field.allowDeleteRows !== false}
            onChange={(e) => onChange({ allowDeleteRows: e.target.checked })}
            className="h-3.5 w-3.5 accent-blue-600"
          />
          {t('workflows.step.allowDeleteRows')}
        </label>
      </div>
    </>
  );
}
