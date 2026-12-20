import type { ASSISTENT } from '../de/assistent.js';

/** Server texts, group `assistent` (ADR 0592) — English, the same keys as `de/assistent.ts`. */
export const ASSISTENT_EN: Record<keyof typeof ASSISTENT, string> = {
  'assistent.heuteStandUeberfaellig': 'overdue',
  'assistent.heuteStandHeute': 'due today',
  'assistent.heuteStandBald': 'due soon',
  'assistent.heuteArtAufgabe': 'Task',
  'assistent.heuteArtVorschlag': 'Proposal for you to decide on',
  'assistent.heuteArtNotiz': 'Task from a note',
  'assistent.heuteArtErinnerung': 'Reminder you set for yourself',
  'assistent.heuteVorschlag': 'An agent proposes: “{{titel}}”',
  'assistent.heuteNeu': '{{n}} new',
  'assistent.heuteGeaendert': '{{n}} changed',
  'assistent.heuteGeloescht': '{{n}} deleted',
  'assistent.heuteMasseEine': 'Bulk change: {{datensaetze}} records changed in {{tabellen}} table',
  'assistent.heuteMasseMehrere':
    'Bulk change: {{datensaetze}} records changed in {{tabellen}} tables',

  'assistent.routineEintrag': 'entry',
  'assistent.routineEintraege': 'entries',
  'assistent.routineTeil': '{{ziel}}: {{anzahl}} {{einheit}}',
  'assistent.routineTeilMitKennzahlen': '{{ziel}}: {{anzahl}} {{einheit}} ({{kennzahlen}})',
  'assistent.routineMeldung': '{{titel}} — {{teile}}',
  'assistent.routineKeinProbelauf': 'No trial run yet.',
  'assistent.routineNichtsZuMelden': 'Nothing to report today.',
  'assistent.routineNachsehenGescheitert': 'Check failed: {{fehler}}',
  'assistent.routineNachsehenFehlt': 'Routine “{{titel}}” could not check',
  'assistent.routineZugangFehlt': 'The assistant’s access is missing',
  'assistent.routineAntwortUnerwartet': 'Unexpected answer while checking',
  'assistent.routineProbelaufOhneDaten':
    'The trial run did not query any data — so Morfira has nothing to repeat. Word the routine more precisely (which app, which table).',

  'assistent.ausgabegrenze':
    '— The answer ended at the model’s output limit and is incomplete. Please ask a narrower question. —',
  'assistent.antwortUnvollstaendig': 'The answer to this question is therefore incomplete.',
  'assistent.schritteAufgebraucht':
    'I could not finish the question within the allotted number of steps. Please ask a narrower question.',
  'assistent.keineVorlageAngelegt':
    '— Note from Morfira: no proposal was created with this answer; there is no card below it. If you wanted a change, please ask again. —',
  'assistent.schritteAufgebrauchtMitVorlage':
    'I have proposed “{{aktion}}”. Nothing has been changed yet; you decide on the card below this answer. The allotted number of steps did not allow for more.',
};
