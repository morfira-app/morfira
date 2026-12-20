import type { WorkflowStep, WorkflowStepType } from '@morfira/zod-schemas';
import type { WorkflowStepHandler } from './types.js';

/**
 * Workflow step-registry (Plugin-Architektur, analog Element-/Action-Step-Registry). A new
 * workflow step type is data: Zod schema (`workflowStepSchema` union) + registered handler.
 */
const handlers = new Map<WorkflowStepType, WorkflowStepHandler>();

export function registerWorkflowStep<S extends WorkflowStep>(
  type: S['type'],
  handler: WorkflowStepHandler<S>
): void {
  handlers.set(type, handler as WorkflowStepHandler);
}

export function getWorkflowStepHandler(type: WorkflowStepType): WorkflowStepHandler | undefined {
  return handlers.get(type);
}
