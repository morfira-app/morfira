import { describe, expect, it } from 'vitest';

import { variablenFuerAuslieferung } from '../services/stand-erhalten.js';

/**
 * The variable rule of a release (ADR 0451): values belong to the operator, keys and
 * descriptions to the bundle. Against Postgres the same path runs in `werk-abgleich-pg.test.ts`.
 */
const v = (key: string, value: string, description?: string) => ({
  key,
  value,
  ...(description ? { description } : {}),
});
const ist = (key: string, value: string) => ({ key, value, description: null });

describe('variablenFuerAuslieferung', () => {
  it('mit voriger Auslieferung: geändert bleibt, unangetastet folgt dem Bündel', () => {
    const { variablen, behalten } = variablenFuerAuslieferung(
      [v('COLLECTION', 'wissen'), v('ORDNER', 'Muster', 'neu beschrieben'), v('SETUP', '')],
      [ist('COLLECTION', 'firma'), ist('ORDNER', 'Vorlagen'), ist('SETUP', '@env/x')],
      [v('COLLECTION', 'wissen'), v('ORDNER', 'Vorlagen'), v('SETUP', '')],
      []
    );
    expect(variablen).toEqual([
      v('COLLECTION', 'firma'),
      v('ORDNER', 'Muster', 'neu beschrieben'),
      v('SETUP', '@env/x'),
    ]);
    expect(behalten).toEqual(['COLLECTION', 'SETUP']);
  });

  it('ohne vorige Auslieferung (Bestand): die alte Regel der Seeds — nur leer ausgelieferte bleiben', () => {
    const { variablen, behalten } = variablenFuerAuslieferung(
      [v('ADRESSE', 'http://core-backend:8000'), v('SETUP', '')],
      [ist('ADRESSE', 'http://alt:8000'), ist('SETUP', '@env/x')],
      null,
      []
    );
    expect(variablen).toEqual([v('ADRESSE', 'http://core-backend:8000'), v('SETUP', '@env/x')]);
    expect(behalten).toEqual(['SETUP']);
  });

  it('eine neue Variable des Bündels kommt mit ihrem Wert; die Schalter des Betreibers bleiben', () => {
    const { variablen, behalten } = variablenFuerAuslieferung(
      [v('NEU', '1')],
      [ist('AGENT_TOOLS_ENABLED', 'true'), ist('WEG', 'x')],
      [],
      ['AGENT_TOOLS_ENABLED']
    );
    expect(variablen).toEqual([v('NEU', '1'), v('AGENT_TOOLS_ENABLED', 'true')]);
    expect(behalten).toEqual(['AGENT_TOOLS_ENABLED']);
  });
});
