import type { BAU } from '../de/bau.js';

/** Server texts, group `bau` (ADR 0592, AP9) — English, the same keys as `de/bau.ts`. */
export const BAU_EN: Record<keyof typeof BAU, string> = {
  'bau.serverHinweis': '— Note from the server —',
  'bau.aenderungenGespeichertEine':
    'This run saved 1 change ({{liste}}). It can be rolled back at the checkpoint.',
  'bau.aenderungenGespeichertMehrere':
    'This run saved {{n}} changes ({{liste}}). They can be rolled back at the checkpoint.',
  // ── Confirmation requests, effects of automations, acceptance check ──
  'bau.bestaetigungKopf': '— Confirmation needed (from the server, not from the assistant) —',
  'bau.bestaetigungZeile': '• {{beschreibung}} → reply with: {{wort}} {{code}}',
  'bau.bestaetigungOhneLoeschen': 'Without this reply nothing is deleted.',
  'bau.bestaetigungOhne': 'Without this reply nothing happens.',
  'bau.wortLoeschen': 'DELETE',
  'bau.wortAusfuehren': 'RUN',
  'bau.wortAktivieren': 'ACTIVATE',
  'bau.wortAendern': 'CHANGE',
  'bau.wortVerschieben': 'SHIFT',
  'bau.wortSenden': 'SEND',
  'bau.keineBestaetigung':
    'No confirmation was requested in this run — there is no code, and nothing is waiting for your consent. Ask the assistant to carry out the step now.',
  'bau.loeschenDatensatz': 'Delete record from "{{collection}}": {{keys}}',
  'bau.loeschenDatensaetze': 'Delete {{n}} records from "{{collection}}": {{keys}}',
  'bau.anlegenDatensaetze': 'Create in "{{collection}}": {{n}} record(s)',
  'bau.aendernDatensaetze': 'Change in "{{collection}}": {{n}} record(s)',
  'bau.datumVerschieben': 'Shift all date values of the app by {{tage}} days',
  'bau.demoLoeschen': 'Delete {{n}} demo records of the app ({{liste}})',
  'bau.aktionAusfuehren': 'Run action "{{name}}" — {{gruende}}',
  'bau.aktionAusfuehrenMit': 'Run action "{{name}}" with {{params}} — {{gruende}}',
  'bau.grundLoescht': 'deletes records',
  'bau.grundAussen': 'acts outside ({{step}})',
  'bau.grundSql': 'writes authored SQL',
  'bau.grundAdmin': 'marked by the admin as needing confirmation',
  'bau.grundTeilAktion': 'calls a sub-action that cannot be checked',
  'bau.grundWorkflow': 'starts a workflow on completion',
  'bau.grundApp': 'in this app the assistant asks before every action',
  'bau.grundUnbekannt': 'contains an unclassified step ({{step}})',
  'bau.opBenannt': '"{{op}}"',
  'bau.opUnbenannt': 'a connector operation',
  'bau.grundOpSchreibt': 'writes through the operation {{op}}',
  'bau.grundOpLoescht': 'deletes through the operation {{op}}',
  'bau.grundOpPost':
    'calls {{op}} not via GET, and no human has confirmed that this POST only reads — counts as acting outside',
  'bau.grundOpMethode': '{{op}} or its connector overrides the method — counts as acting outside',
  'bau.grundOpAus': 'calls {{op}} on a switched-off connector',
  'bau.grundOpUngueltig':
    'calls {{op}} on a connector whose descriptor is invalid (field: {{feld}}) — a run does not load it like this',
  'bau.grundOpUnklar': 'calls {{op}}, whose effect cannot be determined',
  'bau.quelleSendet':
    'Data source that sends on EVERY page view — without anyone clicking and without a human having confirmed that the call only reads: {{quellen}}. Better: keep it as an operation of the connector and confirm "reads only" there.',
  'bau.seiteNeuErzeugenEins':
    'Regenerate page "{{titel}}" (/{{slug}}): its element is replaced by the generated page for "{{collection}}"',
  'bau.seiteNeuErzeugenMehrere':
    'Regenerate page "{{titel}}" (/{{slug}}): its {{n}} elements are replaced by the generated page for "{{collection}}"',
  'bau.kontoEndet':
    'Caution: this change ends the connected account of the connector — the refresh token is deleted and, where a revocation address was recorded on connecting, revoked at the provider. Only a human in the browser can connect again afterwards.',
  'bau.aktionDeaktivieren': 'Deactivate action "{{name}}" (#{{id}})',
  'bau.elementLoeschen': 'Delete element {{typ}} #{{id}} from page #{{seite}}',
  'bau.elementLoeschenRef': 'Delete element {{typ}} #{{id}} ("{{ref}}") from page #{{seite}}',
  'bau.seiteLoeschen': 'Delete page "{{titel}}" (/{{slug}}) permanently',
  'bau.seiteLoeschenUnterseiten':
    'Delete page "{{titel}}" (/{{slug}}) with {{n}} subpage(s) permanently',
  'bau.variableEntfernen': 'Remove app variable {{key}}',
  'bau.aktionEinschalten':
    'Switch on action "{{name}}" (#{{id}}) — it runs without a human\'s click ({{von}}) and {{wirkung}}. You are responsible for its runs.',
  'bau.aktionEingeschaltetLassen':
    'Keep action "{{name}}" (#{{id}}) switched on with new steps — it runs without a human\'s click ({{von}}) and {{wirkung}}. You are responsible for its runs.',
  'bau.workflowEinschalten':
    'Switch on workflow "{{name}}" (#{{id}}) — it runs without a human\'s click ({{wann}}) and acts outside: {{wirkung}}. You are responsible for its runs.',
  'bau.workflowEingeschaltetLassen':
    'Keep workflow "{{name}}" (#{{id}}) switched on with new steps — it runs without a human\'s click ({{wann}}) and acts outside: {{wirkung}}. You are responsible for its runs.',
  'bau.workflowPollEinschalten':
    'Switch on workflow "{{name}}" (#{{id}}) with a poll trigger — polls the operation "{{operation}}" of connector #{{connector}} every {{sekunden}} s, {{zustellung}}, at most {{max}} per poll; first poll: {{erster}}. {{aussen}}Delivery at least once; you are responsible for its runs.',
  'bau.pollJeStapel': 'one run per batch',
  'bau.pollJeElement': 'one run per item',
  'bau.pollErsterAlles': 'everything there is',
  'bau.pollErsterAbJetzt': 'from now on',
  'bau.pollAussen': 'Its steps act outside: {{wirkung}}. ',
  'bau.vonWebhook': 'through its webhook',
  'bau.vonWorkflow': 'called by workflow #{{id}}',
  'bau.vonAktion': 'called by action #{{id}}',
  'bau.wannZeitplan': 'on a schedule',
  'bau.wannAbruf': 'at the pace of a poll',
  'bau.wannEreignis': 'on an event',
  'bau.opEine': 'an operation',
  'bau.liestFremdesSystem': 'reads a foreign system without a human through {{op}}',
  'bau.liestFremdeDb': 'reads a foreign database without a human (connection #{{id}})',
  'bau.nichtLesbarerSchritt': 'contains an unreadable step',
  'bau.folgeWorkflowAussen':
    'follow-up workflow "{{name}}" (#{{id}}), which itself acts outside: {{wirkung}}',
  'bau.folgeWorkflowDaten': 'follow-up workflow "{{name}}" (#{{id}}), which only writes records',
  'bau.loestAus': 'triggers: {{folge}}',
  'bau.wirktNachAussen': 'acts outside: {{gruende}}',
  'bau.loestFolgeAus':
    'triggers {{folge}} — a human can change the steps in the editor or filter the follow-up workflow to specific actions in the workflow editor (subscription filter actionId)',
  'bau.undVerbinder': '; and ',
  'bau.operationenAendern':
    'Change the operations of the REST API "{{name}}" (#{{id}}): {{teile}}{{bestaetigung}}',
  'bau.opNeu': 'new {{op}}',
  'bau.opGeaendert': 'changed {{op}}{{weg}}{{wirkung}}',
  'bau.opVorher': ' (before {{methode}} {{pfad}})',
  'bau.opWirkungGeaendert': ' — EFFECT CHANGED: {{vorher}} → {{nachher}}',
  'bau.opEntfernt': 'removed {{op}}',
  'bau.opLeseBestaetigung':
    ' — CONFIRMED THAT THESE POST CALLS ONLY READ (a page sends them on every view): {{keys}}',
  'bau.abnahmeKopf': '— Platform acceptance check (desktop and tablet) —',
  'bau.abnahmeNichtAngesehen': '- {{ziel}}: not looked at ({{fehler}})',
  'bau.abnahmeOhneBefund': '- {{ziel}}: looked at, no findings',
  'bau.abnahmeNeu': 'new after the rework: {{befunde}}',
  'bau.abnahmeAusgelassen': '- not looked at (more than {{max}} pages changed): {{seiten}}',
  'bau.befundLeerflaeche': 'empty space',
  'bau.befundDoppeltesScrollen': 'double scrolling',
  'bau.befundInnenVerdeckt': 'content behind an inner scroll edge',
  'bau.befundKleinesZiel': 'buttons too small on tablet',
  'bau.befundKleinesFeld': 'small input fields on tablet (platform size)',
  'bau.befundWortumbruch': 'line break in the middle of a word',
  'bau.befundAngeschnitten': 'cut-off buttons',
  'bau.befundSpaltenVerborgen': 'key columns only in the detail row',
  'bau.befundSpaltenEingeklappt': 'columns in the detail row',
  'bau.befundQuelleGescheitert': 'data source failed',
  'bau.befundKonsolenfehler': 'errors in the browser console',
  'bau.befundApiFehler': 'failed API call',
  'bau.befundNichtFertig': 'page did not report "ready" (measurement may be incomplete)',
};
