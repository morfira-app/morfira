import type { TFunction } from 'i18next';

/** A usage that a change to the operations would break — like `OperationUsage` in the backend. */
export interface OperationUsage {
  /** Step (action/workflow, ADR 0440), data source (element/fragment/report, ADR 0443) or query trigger (ADR 0445). */
  art: 'action' | 'workflow' | 'element' | 'fragment' | 'report' | 'trigger';
  name: string;
  active: boolean;
  app?: string;
  /** Page of an element. */
  seite?: string;
  operation: string;
  problem: string;
  param?: string;
}

/** The usages from `details.operationUsages` of a rejection (`OPERATION_IN_USE`, ADR 0440). */
export function operationUsagesOf(details: unknown): OperationUsage[] {
  const u = (details as { operationUsages?: unknown } | null | undefined)?.operationUsages;
  return Array.isArray(u) ? (u as OperationUsage[]) : [];
}

/** A usage as a sentence: where, which operation, what no longer fits — translated. */
export function operationUsageText(u: OperationUsage, t: TFunction): string {
  const wo = t(`connectorOps.inUse.${u.art}`, {
    name: u.name,
    app: u.app ?? '',
    seite: u.seite ?? '',
  });
  const grund = t(`connectorOps.inUse.problem.${u.problem.replace('problems.', '')}`, {
    operation: u.operation,
    param: u.param ?? '',
  });
  return `${wo}${u.active ? '' : ` (${t('connectorOps.inUse.inactive')})`}: ${grund}`;
}
