import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ReportAlign,
  ReportBlock,
  ReportBlockType,
  ReportCellFormat,
  ReportChartType,
  ReportColumnSummary,
} from '@morfira/zod-schemas';

/** Shared building blocks of the report block field components (registry: `./index.ts`). */
export const inputCls =
  'w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

export const ALIGNS: ReportAlign[] = ['left', 'center', 'right'];
export const CELL_FORMATS: ReportCellFormat[] = ['text', 'number', 'currency', 'date'];
export const SUMMARIES: ReportColumnSummary[] = ['none', 'sum', 'avg', 'count'];
export const CHART_TYPES: ReportChartType[] = ['bar', 'line', 'pie'];

/** A connector as the report builder hands it over for the data source selection. */
export interface ConnectorOption {
  id: number;
  name: string;
  type?: string;
  /** `remote` names its SQL dialect here (ADR 0205) — `connectionDialect` reads it. */
  config?: { dialect?: 'postgres' | 'mysql' | 'mssql' } | null;
}

/**
 * The block type behind a type key. `ReportBlock` is — unlike `EditableStep` in the
 * action builder — a **true** discriminated union; the field components therefore work on
 * their narrowed variant (`ReportBlockFieldsProps<BlockOf<'heading'>>`), not on the union.
 */
export type BlockOf<T extends ReportBlockType> = Extract<ReportBlock, { type: T }>;

/**
 * Contract of every type field component. The dispatcher always passes the same set of props; `B` narrows
 * the block to the variant that the respective component serves.
 */
export interface ReportBlockFieldsProps<B extends ReportBlock = ReportBlock> {
  block: B;
  appId: number;
  update: (patch: Record<string, unknown>) => void;
  /** Select another block by id (used by the columns editor to focus a freshly added child). */
  onSelectBlock?: (id: string) => void;
}

export function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">{label}</label>
      {children}
    </div>
  );
}

export function AlignField({
  value,
  onChange,
}: {
  value: ReportAlign;
  onChange: (v: ReportAlign) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={t('reports.field.align')} className="w-28">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ReportAlign)}
        className={inputCls}
      >
        {ALIGNS.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <Field label={t('reports.field.color')} className="w-20">
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded border border-gray-300 dark:border-gray-600"
      />
    </Field>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  className,
  optional,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  className?: string;
  /** Empty input clears the value (undefined) instead of forcing 0. */
  optional?: boolean;
}) {
  return (
    <Field label={label} {...(className !== undefined ? { className } : {})}>
      <input
        type="number"
        value={value ?? ''}
        onChange={(e) =>
          onChange(e.target.value === '' ? (optional ? undefined : 0) : Number(e.target.value))
        }
        className={inputCls}
      />
    </Field>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-sm text-gray-700 dark:text-gray-200">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** localizableString is edited as a plain string in v1. */
export function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
