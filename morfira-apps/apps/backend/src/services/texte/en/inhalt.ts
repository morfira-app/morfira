import type { INHALT } from '../de/inhalt.js';

/** Server texts, group `inhalt` (ADR 0592) — English. */
export const INHALT_EN: Record<keyof typeof INHALT, string> = {
  'inhalt.crudLeer': 'Nothing recorded in “{{titel}}” yet.',
  'inhalt.crudDetails': 'Details',
  'inhalt.cockpitTitel': 'Agents',
  'inhalt.cockpitBeschreibung':
    'What the agents of this app did, what is waiting for a decision and what happens next by itself.',
  'inhalt.cockpitLaeufe': 'Runs (30 days)',
  'inhalt.cockpitWartet': 'Waiting for approval',
  'inhalt.cockpitEingriffe': 'Interventions',
  'inhalt.cockpitKosten': 'Cost',
  'inhalt.cockpitUebersicht': 'Agents',
  'inhalt.cockpitVerlauf': 'Runs per day',
  'inhalt.cockpitVerlaufLaeufe': 'Runs',
  'inhalt.cockpitVerlaufFehler': 'Failed',
  'inhalt.cockpitListe': 'Latest runs',
  'inhalt.cockpitListeLeer': 'No agent has run in the last 30 days.',
  'inhalt.cockpitSpalteBeginn': 'Started',
  'inhalt.cockpitSpalteAgent': 'Agent',
  'inhalt.cockpitSpalteStatus': 'Outcome',
  'inhalt.cockpitSpalteAusloeser': 'Trigger',
  'inhalt.cockpitSpalteWerkzeuge': 'Tools',
  'inhalt.cockpitSpalteFreigaben': 'Pending approvals',
  'inhalt.cockpitSpalteDauer': 'Duration (ms)',
  'inhalt.cockpitSpalteKosten': 'Cost',
  'inhalt.cockpitSpalteFrage': 'Task',
};
