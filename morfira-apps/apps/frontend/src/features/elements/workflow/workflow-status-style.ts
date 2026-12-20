/**
 * Shared status → Tailwind-badge mapping for the `workflow-status` / `workflow-trigger` page
 * elements (run + step states). Pure, so it stays testable and consistent across both elements.
 */
export function workflowStatusClass(status: string): string {
  switch (status) {
    case 'success':
    case 'completed':
      return 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300';
    case 'running':
    case 'pending':
      return 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300';
    case 'waiting':
      return 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300';
    case 'error':
    case 'failed':
      return 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300';
    case 'aborted':
    case 'skipped':
      return 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300';
    default:
      return 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300';
  }
}

/**
 * Color of a decision (key from `decisionKey`): approval green, rejection/return orange, expired
 * deadline red. Deliberately not the run color — a returned run ends technically in `success`, but
 * in business terms not with green.
 */
export function decisionClass(key: string): string {
  switch (key) {
    case 'approved':
    case 'released':
      return 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300';
    case 'rejected':
    case 'returned':
      return 'bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300';
    case 'overdue':
      return 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300';
    default:
      return 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300';
  }
}
