import type { SolverModelStructure } from '@morfira/zod-schemas';

/**
 * Templates of the model workshop.
 *
 * **A template is a pre-filled model of the same language** — not a second path beside the
 * free form. Whoever chooses one gets a structure that they can unfold and keep writing.
 * Two separate worlds (templates here, free form there) would have meant double engines, double prompts
 * and double help — and the template would be worthless at the first special requirement.
 *
 * The selection covers the cases that actually occur in mid-sized businesses; it is deliberately short.
 * A template collection that lists every textbook case hides the three that matter.
 */

export interface SolverModelTemplate {
  key: string;
  /** i18n key of the label — the server delivers technology, not language (rule 15g). */
  labelKey: string;
  structure: SolverModelStructure;
}

const limits = { maxVariables: 50_000, maxConstraints: 50_000, maxBytes: 262_144 };

/**
 * Assignment: each job to exactly one machine, capacity per machine respected, value maximized.
 * The most common real case — and the one for which `assignment` and `min_cost_flow` are exact.
 */
const assignment: SolverModelStructure = {
  parameters: [
    {
      key: 'orders',
      kind: 'rows',
      description: 'Die zuzuordnenden Aufträge.',
      required: true,
      fields: { id: 'text', duration: 'number', value: 'number' },
      maxRows: 5000,
    },
    {
      key: 'machines',
      kind: 'rows',
      description: 'Die verfügbaren Maschinen oder Personen.',
      required: true,
      fields: { id: 'text', capacity: 'number' },
      maxRows: 500,
    },
  ],
  variables: [
    {
      key: 'assign',
      kind: 'binary',
      over: ['orders', 'machines'],
      description: 'Auftrag läuft auf Maschine.',
    },
  ],
  constraints: [
    {
      name: 'one_machine_per_order',
      form: 'exactly_one',
      variable: 'assign',
      groupBy: ['orders'],
      description: 'Jeder Auftrag geht an genau eine Maschine.',
    },
    {
      name: 'capacity_per_machine',
      form: 'sum_at_most',
      terms: [{ variable: 'assign', weight: 'duration' }],
      groupBy: ['machines'],
      limit: 'capacity',
      description: 'Die belegte Zeit je Maschine bleibt in der Kapazität.',
    },
  ],
  objective: { direction: 'max', terms: [{ variable: 'assign', weight: 'value' }] },
  limits,
};

/**
 * Selection under a limit (knapsack): what do we take along if the budget does not
 * cover everything? Project selection, order quantity, tour loading.
 */
const knapsack: SolverModelStructure = {
  parameters: [
    {
      key: 'items',
      kind: 'rows',
      description: 'Die zur Auswahl stehenden Posten.',
      required: true,
      fields: { id: 'text', cost: 'number', benefit: 'number' },
      maxRows: 10_000,
    },
    {
      key: 'budget',
      kind: 'number',
      description: 'Die Obergrenze, die nicht überschritten werden darf.',
      unit: '€',
      required: true,
      min: 0,
    },
  ],
  variables: [
    { key: 'take', kind: 'binary', over: ['items'], description: 'Posten wird gewählt.' },
  ],
  constraints: [
    {
      name: 'within_budget',
      form: 'sum_at_most',
      terms: [{ variable: 'take', weight: 'cost' }],
      groupBy: [],
      limit: 'budget',
      description: 'Die Summe der Kosten bleibt im Budget.',
    },
  ],
  objective: { direction: 'max', terms: [{ variable: 'take', weight: 'benefit' }] },
  limits,
};

/**
 * Transport: from which warehouse to which customer, as cheaply as possible — with limited stock
 * and demand to be met. The classic flow problem.
 */
const transport: SolverModelStructure = {
  parameters: [
    {
      key: 'sources',
      kind: 'rows',
      description: 'Lager mit verfügbarem Bestand.',
      required: true,
      fields: { id: 'text', stock: 'number' },
      maxRows: 500,
    },
    {
      key: 'sinks',
      kind: 'rows',
      description: 'Abnehmer mit Bedarf.',
      required: true,
      fields: { id: 'text', demand: 'number' },
      maxRows: 5000,
    },
  ],
  variables: [
    {
      key: 'ship',
      kind: 'continuous',
      over: ['sources', 'sinks'],
      min: 0,
      description: 'Gelieferte Menge.',
    },
  ],
  constraints: [
    {
      name: 'stock_per_source',
      form: 'sum_at_most',
      terms: [{ variable: 'ship' }],
      groupBy: ['sources'],
      limit: 'stock',
      description: 'Kein Lager liefert mehr, als es hat.',
    },
    {
      name: 'demand_per_sink',
      form: 'sum_at_least',
      terms: [{ variable: 'ship' }],
      groupBy: ['sinks'],
      limit: 'demand',
      description: 'Jeder Bedarf wird gedeckt.',
    },
  ],
  objective: { direction: 'min', terms: [{ variable: 'ship' }] },
  limits,
};

export const SOLVER_MODEL_TEMPLATES: SolverModelTemplate[] = [
  { key: 'assignment', labelKey: 'solverModels.templates.assignment', structure: assignment },
  { key: 'knapsack', labelKey: 'solverModels.templates.knapsack', structure: knapsack },
  { key: 'transport', labelKey: 'solverModels.templates.transport', structure: transport },
];
