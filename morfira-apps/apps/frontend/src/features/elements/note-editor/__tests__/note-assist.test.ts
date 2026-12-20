// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  assistReplacement,
  assistTarget,
  completedBody,
  openQuestionsSection,
  parseQuestionList,
} from '../note-assist.js';

/** AI help in the note editor (ADR 0343): what is worked on and what stands there afterwards. */

describe('assistTarget', () => {
  const doc = '---\nstatus: offen\n---\n# Titel\n\nText.\n';

  it('nimmt die Markierung, wenn es eine gibt', () => {
    const from = doc.indexOf('Text');
    expect(assistTarget(doc, from, from + 5)).toEqual({
      from,
      to: from + 5,
      text: 'Text.',
      selection: true,
    });
  });

  it('nimmt sonst den Text ohne YAML-Kopf — Eigenschaften sind Daten, kein Fließtext', () => {
    const target = assistTarget(doc, 0, 0)!;
    expect(target.text).toBe('# Titel\n\nText.\n');
    expect(target.from).toBe(doc.indexOf('# Titel'));
    expect(target.selection).toBe(false);
  });

  it('gibt bei leerem Text nichts zurück', () => {
    expect(assistTarget('---\na: 1\n---\n', 0, 0)).toBeNull();
    expect(assistTarget('Text', 1, 1)).not.toBeNull();
  });
});

describe('assistReplacement', () => {
  const target = { from: 0, to: 6, text: 'Alt.\n\n', selection: false };

  it('ersetzt den Bereich und behält den Zeilenumbruch am Ende', () => {
    expect(assistReplacement('smooth', target, 'Neu.')).toBe('Neu.\n');
  });

  it('hängt bei „Was fehlt?" die Fragen als offene Aufgaben an', () => {
    expect(assistReplacement('gaps', target, '- Wer?\n2. Bis wann?\n* [ ] Wo?')).toBe(
      'Alt.\n\n## Offene Fragen\n\n- [ ] Wer?\n- [ ] Bis wann?\n- [ ] Wo?\n'
    );
    expect(openQuestionsSection('\n\n')).toBe('');
  });
});

describe('Vervollständigen (M8b)', () => {
  it('liest die Fragen aus „Was fehlt?" — mit und ohne Aufzählung und Kästchen', () => {
    expect(parseQuestionList('- Wie viel?\n* [ ] Wann?\n\n2) Wer?\nOhne Zeichen?')).toEqual([
      'Wie viel?',
      'Wann?',
      'Wer?',
      'Ohne Zeichen?',
    ]);
  });

  it('hängt nur beantwortete Fragen an, in den Worten der Person, unter „Nachgefragt"', () => {
    const neu = completedBody(
      '# Anfahrt\n\nPauschal.\n\n\n',
      [
        { question: ' Wie hoch? ', answer: '  35 €  ' },
        { question: 'Wochenende?', answer: '   ' },
      ],
      new Date('2026-10-29T12:00:00Z')
    );
    expect(neu).toBe('# Anfahrt\n\nPauschal.\n\n## Nachgefragt (29.10.2026)\n\n**Wie hoch?**\n35 €\n');
    expect(completedBody('# X', [{ question: 'F?', answer: '' }], new Date())).toBe('# X');
  });
});


/** “Weiterschreiben” (continue writing, ADR 0520): the target is the caret, what is sent is the text before it. */
describe('Weiterschreiben (ADR 0520)', () => {
  it('setzt an der Schreibmarke an und schickt den Text davor ohne YAML-Kopf', async () => {
    const { continueTarget } = await import('../note-assist.js');
    const doc = '---\nstatus: offen\n---\nErster Absatz.\n\nZweiter';
    const r = continueTarget(doc, doc.length);
    expect(r?.target).toEqual({ from: doc.length, to: doc.length, text: '', selection: true });
    expect(r?.context).toBe('Erster Absatz.\n\nZweiter');
    expect(continueTarget('---\nstatus: offen\n---\n', 5)).toBeNull();
  });

  it('die Fortsetzung bekommt den Abstand, den die Stelle braucht', async () => {
    const { continuationInsert } = await import('../note-assist.js');
    expect(continuationInsert('Ein Satz', 'geht weiter.')).toBe(' geht weiter.');
    expect(continuationInsert('Ein Satz ', 'geht weiter.')).toBe('geht weiter.');
    expect(continuationInsert('Absatz.\n\n', 'Neuer Absatz.')).toBe('Neuer Absatz.\n');
    expect(continuationInsert('Einleitung:', '- Punkt eins')).toBe('\n- Punkt eins');
    expect(continuationInsert('Text', '  ')).toBe('');
  });
});
