import type { BUDGET } from '../de/budget.js';

/** Server texts, group `budget` (ADR 0592) — English, the same keys as `de/budget.ts`. */
export const BUDGET_EN: Record<keyof typeof BUDGET, string> = {
  'budget.bereichInstanz': 'the whole instance',
  'budget.bereichApp': 'app #{{ref}}',
  'budget.bereichNutzer': 'cost bearer "{{ref}}"',
  'budget.bereichFunktion': 'function "{{ref}}"',
  'budget.bereichFunktionJeTraeger': 'function "{{ref}}" per cost bearer',
  'budget.bereichFunktionJeTraegerMit':
    'function "{{ref}}" per cost bearer (cost bearer "{{bearer}}")',
  'budget.standTokens': '{{used}} of {{limit}} tokens',
  'budget.standKosten': '{{tokens}}, {{used}} of {{limit}} {{currency}}{{ohneKurs}}',
  'budget.standOhneKurs': ' (excluding costs in {{waehrungen}} — no exchange rate maintained)',
  'budget.alarm':
    "AI quota for {{bereich}}: {{prozent}}% of today's quota used ({{stand}}). {{folge}} " +
    'Rules in the admin area under Operations → AI usage.',
  'budget.alarmFolgeGesperrt': 'AI calls in this area are rejected until midnight.',
  'budget.alarmFolgeNurWarnung': 'The rule does not block (warning only) — calls continue.',
  'budget.alarmFolgeSchwelleSperrt': 'At 100% AI calls in this area are rejected.',
  'budget.alarmFolgeSchwelleWarnung': 'At 100% it only warns.',
  'budget.sperrBis':
    'Further AI calls are only possible again tomorrow — or when an administrator raises the limit.',
  'budget.sperrAssistent': 'Your quota for the assistant today is used up ({{stand}}). {{bis}}',
  'budget.sperrFunktion':
    'Your quota for the function "{{ref}}" today is used up ({{stand}}). {{bis}}',
  'budget.sperrBereich': "Today's AI quota for {{bereich}} is used up ({{stand}}). {{bis}}",
  'budget.vorgabeInstallation':
    'Daily limit from the installation ({{tokens}} tokens): blocks when reached. Applies until someone changes this rule here.',
  'budget.vorgabeInstallationNurMessen':
    'From the installation: measures and warns, does not block. Applies until someone changes this rule here.',
};
