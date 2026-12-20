import type { ReactNode } from 'react';
import type { Application } from '@morfira/types';

import type { EditableWorkflowStep } from '../workflow-steps.js';

/** Shared building blocks of the workflow step field components (registry: `./index.ts`). */
export const inputCls =
  'w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
export const monoCls = `${inputCls} font-mono`;

/** Named choice option of the admin list endpoints (actions/workflows/reports/connectors). */
export interface NamedOption {
  id: number;
  name: string;
}

/** Contract of every type field component — the dispatcher always passes all three props. */
export interface WorkflowStepFieldsProps {
  step: EditableWorkflowStep;
  apps: Application[];
  update: (patch: Partial<EditableWorkflowStep>) => void;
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
