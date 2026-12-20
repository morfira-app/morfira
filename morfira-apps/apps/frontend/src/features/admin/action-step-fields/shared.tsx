import type { ReactNode } from 'react';
import type { ConnectorType } from '@morfira/zod-schemas';

import SqlPopupField from '../../sql/SqlPopupField.js';
import type { EditableStep } from '../action-steps.js';

/** Shared building blocks of the action step field components (registry: `./index.ts`). */
export const inputCls =
  'w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
export const monoCls = `${inputCls} font-mono`;

/** Named selection option of the admin list endpoints (actions/reports/connectors). */
export interface NamedOption {
  id: number;
  name: string;
}

/** A connector, as the action builder hands it in for selection. */
export interface ConnectorOption {
  id: number;
  name: string;
  type?: string;
  /** `remote` names its SQL dialect here (ADR 0205) — `connectionDialect` reads it. */
  config?: { dialect?: 'postgres' | 'mysql' | 'mssql' } | null;
}

/** Contract of every type field component — the dispatcher always passes all four props. */
export interface ActionStepFieldsProps {
  step: EditableStep;
  appId: number;
  connectors: ConnectorOption[];
  update: (patch: Partial<EditableStep>) => void;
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
      <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">{label}</label>
      {children}
    </div>
  );
}

export function Sql({
  label,
  value,
  onChange,
  appId,
  connectorType,
  connectorId,
  builder = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  appId: number;
  connectorType?: ConnectorType;
  connectorId?: number;
  builder?: boolean;
}) {
  return (
    <Field label={label}>
      <SqlPopupField
        appId={appId}
        value={value}
        onChange={onChange}
        builder={builder}
        {...(connectorType ? { connectorType } : {})}
        {...(connectorId ? { connectorId } : {})}
      />
    </Field>
  );
}

/** Short, gray explanatory text below the fields — the same style in almost every step form. */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-gray-400 dark:text-gray-500">{children}</p>;
}
