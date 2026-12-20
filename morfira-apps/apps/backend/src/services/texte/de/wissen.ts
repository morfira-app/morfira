/**
 * Server texts, group `wissen` (ADR 0592) — German. The interview of the knowledge base (ADR 0351):
 * the findings of the profiler, which the person reads and the model quotes in its question, the
 * substitute question and title, and the origin line under an interview note. Keys start with
 * `wissen.`.
 */
export const WISSEN = {
  // ── Findings of the profiler (interview-profile.ts) ──────────────────────────────────────────
  'wissen.befundFormat':
    '{{abweichend}} von {{gesamt}} Werten in „{{feld}}“ haben eine andere Form als die übrigen (üblich ist etwa {{beispiel}}).',
  'wissen.befundLuecken':
    'In „{{feld}}“ fehlen {{fehlend}} von {{spanne}} Nummern zwischen {{von}} und {{bis}}.',
  'wissen.befundDatum':
    '{{n}} von {{gesamt}} Einträgen tragen in „{{feld}}“ dasselbe Datum, den {{datum}}.',
  'wissen.befundKuerzel': '„{{feld}}“ enthält Kürzel ohne erklärte Bedeutung: {{kuerzel}}.',
  'wissen.befundNegativ':
    '{{n}} von {{gesamt}} Werten in „{{feld}}“ sind negativ ({{anteil}}), die übrigen nicht.',
  'wissen.befundDoppelt':
    'In „{{feld}}“ ist fast jeder Wert einmalig, {{n}} aber kommen mehrfach vor — etwa {{beispiele}}.',
  'wissen.befundDuenn': '„{{feld}}“ ist bei {{leer}} von {{gesamt}} Einträgen leer ({{anteil}}).',
  'wissen.zitat': '„{{wert}}“',

  // ── Substitute question and note title when the model wrote none (interview.ts) ─────────────
  'wissen.ersatzFrage': '{{befund}} Was steckt dahinter?',
  'wissen.titelFormat': 'Schreibweisen',
  'wissen.titelLuecken': 'Lücken in der Nummerierung',
  'wissen.titelDatum': 'Häufung eines Datums',
  'wissen.titelKuerzel': 'Bedeutung der Kürzel',
  'wissen.titelNegativ': 'Negative Werte',
  'wissen.titelDoppelt': 'Doppelte Einträge',
  'wissen.titelDuenn': 'Wann es gefüllt wird',

  // ── The origin line under an interview note — note content, in the language of who answers ──
  'wissen.interviewHerkunft':
    '> Aus dem Interview vom {{tag}} mit {{person}}. Gefragt war: „{{frage}}“',
} as const;
