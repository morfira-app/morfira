// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  attachmentEmbed,
  attachmentFileName,
  headingsFromRows,
  indexPendingFromVars,
  isConflictError,
  noteHeader,
  titlesFromRows,
  versionFromVars,
} from '../NoteEditorElement.js';
import { MISSING_LINK, renderWikilinks, splitFrontmatter } from '../MarkdownPreview.js';

describe('titlesFromRows', () => {
  it('zieht die Titel aus den Zeilen eines anderen Elements', () => {
    const rows = [{ title: 'Alpha' }, { title: 'Beta' }];
    expect(titlesFromRows(rows, 'title')).toEqual(['Alpha', 'Beta']);
  });

  it('überspringt Zeilen ohne brauchbaren Titel', () => {
    const rows = [{ title: 'Alpha' }, { title: '' }, { title: null }, {}, null, 'text'];
    expect(titlesFromRows(rows, 'title')).toEqual(['Alpha']);
  });

  it('kommt mit fehlenden Daten zurecht', () => {
    expect(titlesFromRows(undefined, 'title')).toEqual([]);
    expect(titlesFromRows({ title: 'kein Array' }, 'title')).toEqual([]);
  });

  it('respektiert das konfigurierte Feld', () => {
    expect(titlesFromRows([{ name: 'Gamma' }], 'name')).toEqual(['Gamma']);
  });

  it('liest den Bestand, nicht nur die Auswahl', () => {
    // The editor prefers `rows` (all loaded rows) over `selectedRows` — suggestions should
    // offer all notes, even if nothing is marked at the moment.
    const value = { rows: [{ title: 'A' }, { title: 'B' }], selectedRows: [{ title: 'B' }] };
    const preferred = value.rows ?? value.selectedRows;
    expect(titlesFromRows(preferred, 'title')).toEqual(['A', 'B']);
  });
});

describe('renderWikilinks', () => {
  it('zeigt den Titel statt der Klammern', () => {
    expect(renderWikilinks('Siehe [[Projekt]].')).toBe('Siehe **Projekt**.');
  });

  it('bevorzugt den Anzeigetext eines Alias', () => {
    expect(renderWikilinks('Siehe [[Projekt|die Planung]].')).toBe('Siehe **die Planung**.');
  });

  it('behandelt mehrere Verweise in einer Zeile', () => {
    expect(renderWikilinks('[[A]] und [[B]]')).toBe('**A** und **B**');
  });

  it('lässt normalen Text unangetastet', () => {
    expect(renderWikilinks('Kein Verweis [hier] vorhanden')).toBe('Kein Verweis [hier] vorhanden');
  });
});

describe('versionFromVars — die Version nach dem Speichern', () => {
  it('liest sie aus der Antwort eines http_request (`resultKey` → `{ status, body }`)', () => {
    // Without this number the second automatic save sent the version from before the first,
    // and Core reported a conflict with the own state.
    const vars = { notiz: { status: 200, body: { id: 'n1', version: 7 } } };
    expect(versionFromVars(vars, 'version')).toBe(7);
  });

  it('nimmt sie auch direkt aus den Variablen oder aus einem Objekt ohne body', () => {
    expect(versionFromVars({ version: '4' }, 'version')).toBe(4);
    expect(versionFromVars({ notiz: { version: 5 } }, 'version')).toBe(5);
  });

  it('rät nicht: ohne Zahl gibt es keine Version', () => {
    expect(versionFromVars(undefined, 'version')).toBeNull();
    expect(versionFromVars({ notiz: { status: 204, body: '' } }, 'version')).toBeNull();
    expect(versionFromVars({ version: 'abc' }, 'version')).toBeNull();
  });
});

describe('isConflictError', () => {
  it('erkennt Cores Konfliktmeldung und den Status 409', () => {
    expect(isConflictError('HTTP 409: {"code":"NOTE_CONFLICT"}')).toBe(true);
    expect(isConflictError('Note changed meanwhile (conflict)')).toBe(true);
  });

  it('hält andere Fehler nicht für Konflikte', () => {
    expect(isConflictError('HTTP 500')).toBe(false);
    expect(isConflictError('Port 14090 unreachable')).toBe(false);
    expect(isConflictError(undefined)).toBe(false);
  });
});

describe('renderWikilinks mit Zielen (ADR 0225)', () => {
  const resolve = (title: string) => (title === 'Projekt' ? '?note_id=p1' : null);

  it('macht einen bekannten Titel zum Link auf die Notiz', () => {
    expect(renderWikilinks('Siehe [[Projekt]].', resolve)).toBe('Siehe [Projekt](?note_id=p1).');
    expect(renderWikilinks('[[Projekt|die Planung]]', resolve)).toBe('[die Planung](?note_id=p1)');
  });

  it('markiert einen Titel ohne Notiz, statt ins Leere zu verlinken', () => {
    expect(renderWikilinks('[[Gibt es nicht]]', resolve)).toBe(`[Gibt es nicht](${MISSING_LINK})`);
  });
});

describe('splitFrontmatter', () => {
  it('trennt den YAML-Kopf ab und liest Schlüssel und Wert', () => {
    const { properties, body } = splitFrontmatter(
      '---\nstatus: offen\nkunde: Bäckerei Schmidt\ntags: [kunde, handwerk]\n---\n# Titel\n'
    );
    expect(properties).toEqual([
      ['status', 'offen'],
      ['kunde', 'Bäckerei Schmidt'],
      ['tags', '[kunde, handwerk]'],
    ]);
    expect(body).toBe('# Titel\n');
  });

  it('lässt Text ohne Kopf und eine Trennlinie mitten im Text in Ruhe', () => {
    expect(splitFrontmatter('# Titel\n\n---\n\nText')).toEqual({
      properties: [],
      body: '# Titel\n\n---\n\nText',
    });
  });
});

describe('indexPendingFromVars — gespeichert, Suche folgt', () => {
  it('erkennt Cores index_error in der Antwort des Speicherns', () => {
    const vars = { notiz: { status: 200, body: { version: 4, index_error: 'embedder down' } } };
    expect(indexPendingFromVars(vars)).toBe(true);
  });

  it('meldet nichts, wenn alles aufbereitet ist', () => {
    expect(indexPendingFromVars({ notiz: { body: { version: 4, index_error: null } } })).toBe(
      false
    );
    expect(indexPendingFromVars(undefined)).toBe(false);
  });
});

describe('noteHeader', () => {
  const row = { title: 'Kunde', folder: 'Testlauf/Kunden', visibility: 'private' };

  it('zeigt Titel, Angaben und „privat"', () => {
    expect(
      noteHeader(row, { titleField: 'title', metaFields: 'folder', privateField: 'visibility' })
    ).toEqual({ title: 'Kunde', meta: ['Testlauf/Kunden'], isPrivate: true });
  });

  it('bleibt leer ohne Konfiguration und erkennt eine geteilte Notiz', () => {
    expect(noteHeader(row, {})).toEqual({ title: '', meta: [], isPrivate: false });
    expect(
      noteHeader({ ...row, visibility: 'shared' }, { privateField: 'visibility' }).isPrivate
    ).toBe(false);
  });
});

describe('attachmentFileName (ADR 0226)', () => {
  const jetzt = new Date(2026, 9, 5, 9, 7, 3);

  it('gibt einem Bild aus der Zwischenablage einen eigenen Namen', () => {
    // In the browser it is always called `image.png` — without a name of its own, each one replaced the previous.
    expect(attachmentFileName({ name: 'image.png', type: 'image/png' }, jetzt)).toBe(
      'bild-20261005-090703.png'
    );
    expect(attachmentFileName({ name: '', type: 'image/jpeg' }, jetzt)).toBe(
      'bild-20261005-090703.jpg'
    );
  });

  it('behält einen gewählten Namen und ersetzt nur, was Verweis oder Pfad bricht', () => {
    expect(
      attachmentFileName({ name: 'Angebot Schmidt.pdf', type: 'application/pdf' }, jetzt)
    ).toBe('Angebot Schmidt.pdf');
    expect(attachmentFileName({ name: 'a[1]|b#c^d/e.png', type: 'image/png' }, jetzt)).toBe(
      'a-1--b-c-d-e.png'
    );
  });

  it('setzt den Verweis in Obsidian-Schreibweise', () => {
    expect(attachmentEmbed('plan.pdf')).toBe('![[plan.pdf]]');
  });
});

describe('Abschnittsverweise (Wissen-Ausbau M12)', () => {
  const resolve = (title: string) => (title === 'Handbuch' ? '?note_id=1' : null);

  it('löst `[[Titel#Abschnitt]]` auf die Notiz auf, nicht auf „gibt es nicht"', () => {
    // With `section=`: the editor jumps to the section (Knowledge expansion M2).
    expect(renderWikilinks('[[Handbuch#Urlaub]]', resolve)).toBe(
      '[Handbuch › Urlaub](?note_id=1&section=Urlaub)'
    );
    expect(renderWikilinks('[[Handbuch#Urlaub|hier]]', resolve)).toBe(
      '[hier](?note_id=1&section=Urlaub)'
    );
    expect(renderWikilinks('[[Handbuch#Gehalt & Zulage]]', resolve)).toContain(
      'section=Gehalt%20%26%20Zulage'
    );
  });

  it('springt mit einem Verweis in die eigene Notiz an den Abschnitt', () => {
    expect(renderWikilinks('[[#Urlaub]]', resolve)).toBe('[Urlaub](?section=Urlaub)');
    // Without targets (pure view) it stays highlighted text.
    expect(renderWikilinks('[[#Urlaub]]')).toBe('**Urlaub**');
  });

  it('liest die Überschriften je Titel aus den Zeilen', () => {
    const rows = [
      { title: 'Handbuch', headings: ['Personal', 'Urlaub', 3] },
      { title: 'Ohne' },
      null,
    ];
    const map = headingsFromRows(rows, 'title', 'headings');
    expect(map.get('handbuch')).toEqual(['Personal', 'Urlaub']);
    expect(map.has('ohne')).toBe(false);
  });
});
