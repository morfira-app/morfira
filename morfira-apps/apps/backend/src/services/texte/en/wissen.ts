import type { WISSEN } from '../de/wissen.js';

/** Server texts, group `wissen` (ADR 0592) — English, the same keys as `de/wissen.ts`. */
export const WISSEN_EN: Record<keyof typeof WISSEN, string> = {
  // Findings of the profiler
  'wissen.befundFormat':
    '{{abweichend}} of {{gesamt}} values in "{{feld}}" have a different form than the rest (the usual one is e.g. {{beispiel}}).',
  'wissen.befundLuecken':
    'In "{{feld}}", {{fehlend}} of {{spanne}} numbers between {{von}} and {{bis}} are missing.',
  'wissen.befundDatum': '{{n}} of {{gesamt}} entries carry the same date in "{{feld}}": {{datum}}.',
  'wissen.befundKuerzel': '"{{feld}}" contains codes without an explained meaning: {{kuerzel}}.',
  'wissen.befundNegativ':
    '{{n}} of {{gesamt}} values in "{{feld}}" are negative ({{anteil}}), the rest are not.',
  'wissen.befundDoppelt':
    'In "{{feld}}" almost every value is unique, but {{n}} occur more than once — e.g. {{beispiele}}.',
  'wissen.befundDuenn': '"{{feld}}" is empty in {{leer}} of {{gesamt}} entries ({{anteil}}).',
  'wissen.zitat': '"{{wert}}"',

  // Substitute question and note title
  'wissen.ersatzFrage': '{{befund}} What is behind this?',
  'wissen.titelFormat': 'Spellings',
  'wissen.titelLuecken': 'Gaps in the numbering',
  'wissen.titelDatum': 'Cluster of one date',
  'wissen.titelKuerzel': 'Meaning of the codes',
  'wissen.titelNegativ': 'Negative values',
  'wissen.titelDoppelt': 'Duplicate entries',
  'wissen.titelDuenn': 'When it gets filled',

  // Origin line under an interview note
  'wissen.interviewHerkunft':
    '> From the interview on {{tag}} with {{person}}. The question was: "{{frage}}"',
};
