import type { TFunction } from 'i18next';

/**
 * Labels of the workflow displays (status matrix, log, "Meine Aufgaben" (My tasks), step choice):
 * the server delivers technology — type, status, table name —, the interface the language. Before,
 * raw values stood there (`set_subject`, `success`, `auftraege`).
 */

/** The step's own name, otherwise the name of its type ("Datensatz zuordnen" (assign record)). */
export function schrittName(step: { name?: string | null; type: string }, t: TFunction): string {
  if (step.name) return step.name;
  return t(`workflows.stepType.${step.type}`, step.type);
}

/** State of a run or step ("Erledigt" (done), "Wartet" (waiting) …); unknown values appear raw. */
export function zustandName(status: string, t: TFunction): string {
  return t(`element.workflowStatus.states.${status}`, status);
}

/** Table of a record reference: title of its page (from the server), otherwise the technical name. */
export function tabellenName(bezug: {
  collection: string;
  collectionLabel?: string | null;
}): string {
  return bezug.collectionLabel || bezug.collection;
}
