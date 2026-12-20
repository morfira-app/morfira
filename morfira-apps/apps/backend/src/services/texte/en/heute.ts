import type { HEUTE } from '../de/heute.js';

/** Server texts, group `heute` (ADR 0592) — English, the same keys as `de/heute.ts`. */
export const HEUTE_EN: Record<keyof typeof HEUTE, string> = {
  // Daily summary (push, mail, bell)
  'heute.zusammenfassungTitel': 'Today: {{kopf}}',
  'heute.kopfFaellig': '{{n}} due',
  'heute.kopfWartetEins': '{{n}} waiting',
  'heute.kopfWartetViele': '{{n}} waiting',
  'heute.kopfNeuesEins': 'New in {{n}} table',
  'heute.kopfNeuesViele': 'New in {{n}} tables',
  'heute.abschnittFaellig': 'Due:',
  'heute.abschnittWartet': 'Waiting for you:',
  'heute.abschnittNeu': 'New:',
  'heute.markeUeberfaellig': 'overdue',
  'heute.markeHeuteFaellig': 'due today',
  'heute.markeBis': 'by {{tag}}',
  'heute.restEintragEins': '– and {{n}} more',
  'heute.restEintragViele': '– and {{n}} more',
  'heute.restTabelleEins': '– and {{n}} more table',
  'heute.restTabelleViele': '– and {{n}} more tables',
  'heute.zahlNeu': '{{n}} new',
  'heute.zahlGeaendert': '{{n}} changed',
  'heute.zahlGeloescht': '{{n}} deleted',
  'heute.dasSystem': 'the system',
  'heute.masseEins':
    '– {{app}}: {{von}} changed {{datensaetze}} records in {{tabellen}} table (bulk change)',
  'heute.masseViele':
    '– {{app}}: {{von}} changed {{datensaetze}} records in {{tabellen}} tables (bulk change)',

  // Urgent items
  'heute.dringendSammelTitel': '{{n}} matters are overdue',
  'heute.dringendRest': '– and {{n}} more',
  'heute.dringendEinzelTitel': 'Overdue: {{titel}}',

  // Reminders
  'heute.erinnerungTitel': 'Reminder: {{text}}',
  'heute.erinnerungBedingungUnpruefbar':
    'The condition could not be checked — so I am reminding you anyway.',
  'heute.entfallLeer': '(empty)',
  'heute.entfallGleich': '{{feld}} is now "{{ist}}" — I was waiting for "{{soll}}"',
  'heute.entfallUngleich': '{{feld}} is now "{{ist}}" — I was waiting for anything but "{{soll}}"',

  // Handover
  'heute.uebergabeTitel': 'Handover from {{name}} — {{datum}}',
  'heute.uebergabeHinweis':
    '_Compiled by Morfira from "Today". Please add: what is the status, who is the contact, what is urgent?_',
  'heute.uebergabeFaellig': 'Due',
  'heute.uebergabeWartet': 'Waiting for a decision',
  'heute.uebergabeZurueckgestellt': 'Put off',
  'heute.uebergabeKommtWieder': '(returns on {{tag}})',
  'heute.uebergabeErinnerungen': 'Reminders',
  'heute.uebergabeRoutinen': 'Routines',
  'heute.uebergabePausiert': '(paused)',
  'heute.uebergabeWorkflows': 'I am responsible for (workflows)',
  'heute.uebergabeWorkflowAus': ', off',
  'heute.uebergabeZugaenge': 'I am responsible for (access of external agents)',
  'heute.uebergabeNichtsOffen': 'Nothing open.',
  'heute.taktTaeglich': 'daily',
  'heute.taktWerktags': 'on weekdays',
  'heute.taktWoechentlich': 'weekly',
  'heute.taktMonatlich': 'monthly',

  // Web push
  'heute.geraetAuf': 'on {{system}}',
  'heute.pushErloschen': 'expired ({{status}})',
  'heute.pushTestTitel': 'Test message from Morfira',
  'heute.pushTestText': 'Sent at {{zeit}}.',
  'heute.pushTestTextVerzoegert': 'Sent at {{zeit}}, {{sekunden}} s after the click.',
};
