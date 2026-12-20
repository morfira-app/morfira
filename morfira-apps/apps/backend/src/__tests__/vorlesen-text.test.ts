import { describe, it, expect } from 'vitest';

import {
  TEIL_HOECHSTENS,
  aufbereiten,
  inSaetze,
  ohneMarkdown,
  ordinalEn,
  ordnungszahl,
  vorleseTeile,
} from '../services/transkription/vorlesen-text.js';

/**
 * Text preparation for reading aloud (ADR 0575). The cases come from spike V10: espeak-ng read
 * `09:00 Uhr` as "neun Uhr null null Uhr", `28.11.2026` as "achtundzwanzig Punkt elf Punkt …",
 * `1.250,00 Euro` as "… Komma null null Euro" and `AN-2026-0317` with the word "an".
 */

describe('aufbereiten — Zahlenformate, wie ein Mensch sie vorliest', () => {
  it('Uhrzeit ohne „null null“ und ohne doppeltes „Uhr“', () => {
    expect(aufbereiten('um 09:00 Uhr')).toBe('um 9 Uhr');
    expect(aufbereiten('um 10:30 Uhr')).toBe('um 10 Uhr 30');
    expect(aufbereiten('ab 14:15')).toBe('ab 14 Uhr 15');
    expect(aufbereiten('um 08:05:00')).toBe('um 8 Uhr 5');
  });

  it('Datum als Ordnungszahl mit Monatsnamen — auch ISO und ohne Jahr', () => {
    expect(aufbereiten('seit dem 28.11.2026 offen')).toBe(
      'seit dem achtundzwanzigsten November 2026 offen'
    );
    expect(aufbereiten('am 01.12. gestellt')).toBe('am ersten Dezember gestellt');
    expect(aufbereiten('fällig 2026-12-03')).toBe('fällig dritten Dezember 2026');
    expect(aufbereiten('vom 15. Oktober')).toBe('vom fünfzehnten Oktober');
    expect(aufbereiten('bis zum 31.12.2026')).toBe('bis zum einunddreißigsten Dezember 2026');
    // Not a date: stays as it is.
    expect(aufbereiten('Version 3.14.')).toBe('Version 3.14.');
  });

  it('Ordnungszahlen 1–31', () => {
    expect([1, 2, 3, 7, 8, 11, 19, 20, 21, 30].map(ordnungszahl)).toEqual([
      'ersten',
      'zweiten',
      'dritten',
      'siebten',
      'achten',
      'elften',
      'neunzehnten',
      'zwanzigsten',
      'einundzwanzigsten',
      'dreißigsten',
    ]);
  });

  it('Beträge ohne „Komma null null“, Cent als Zahl', () => {
    expect(aufbereiten('über 1.250,00 Euro')).toBe('über 1250 Euro');
    expect(aufbereiten('über 980,50 Euro')).toBe('über 980 Euro 50');
    expect(aufbereiten('Summe 12.480,30 €')).toBe('Summe 12480 Euro 30');
    expect(aufbereiten('netto 7.900,00 EUR')).toBe('netto 7900 Euro');
    expect(aufbereiten('18% mehr')).toBe('18 Prozent mehr');
  });

  it('Kennungen: Buchstaben einzeln, Jahr, Nummer ohne führende Nullen', () => {
    expect(aufbereiten('RE-2026-0099')).toBe('R E 2026 Nummer 99');
    expect(aufbereiten('Angebot AN-2026-0317')).toBe('Angebot A N 2026 Nummer 317');
    expect(aufbereiten('Kunde K-1015')).toBe('Kunde K 1015');
    expect(aufbereiten('Auftrag A-1042')).toBe('Auftrag A 1042');
  });

  it('Abkürzungen ausgeschrieben, damit sie weder buchstabiert noch Satzende werden', () => {
    expect(aufbereiten('z. B. Nr. 4, ca. 3 Stück, bzw. mehr')).toBe(
      'zum Beispiel Nummer 4, circa 3 Stück, beziehungsweise mehr'
    );
  });
});

describe('ohneMarkdown — was nicht in den Ton gehört', () => {
  it('Hervorhebung, Code, Links, Überschriften und Listen', () => {
    expect(
      ohneMarkdown(
        '## Offene Rechnungen\n- **RE-1** ist _überfällig_\n- siehe [Liste](https://x.test/a)\n- `K-1` prüfen'
      )
    ).toBe('Offene Rechnungen. RE-1 ist überfällig. siehe Liste. K-1 prüfen.');
  });

  it('nackte Adressen werden „ein Link“; snake_case bleibt heil', () => {
    expect(ohneMarkdown('Mehr unter https://example.test/x?y=1 und in feld_name.')).toBe(
      'Mehr unter ein Link und in feld_name.'
    );
  });

  it('Tabellen Zeile für Zeile, jede Zelle mit ihrer Spaltenüberschrift', () => {
    const md = '| Nr | Betrag |\n|---|---:|\n| RE-1 | 100 Euro |\n| RE-2 | 200 Euro |';
    expect(ohneMarkdown(md)).toBe('Nr RE-1, Betrag 100 Euro. Nr RE-2, Betrag 200 Euro.');
  });

  it('Codeblöcke werden genannt, nicht vorgelesen', () => {
    expect(ohneMarkdown('Vorher.\n```sql\nSELECT 1;\n```\nNachher.')).toBe(
      'Vorher. Hier folgt ein Codeblock, den ich nicht vorlese. Nachher.'
    );
  });
});

describe('vorleseTeile — erst ein Satz, dann größere Stücke', () => {
  it('teilt an Satzenden, nicht an Ordnungszahlen oder Abkürzungen', () => {
    expect(inSaetze('Ich habe es am dritten Dezember angelegt. Danach? Fertig!')).toEqual([
      'Ich habe es am dritten Dezember angelegt.',
      'Danach?',
      'Fertig!',
    ]);
  });

  it('der erste Teil ist ein einzelner Satz, die übrigen werden bis zur Grenze zusammengelegt', () => {
    const teile = vorleseTeile(
      'Es liegen drei Rechnungen vor. Die erste ist RE-2026-0099. Die zweite ist RE-2026-0095. Mehr nicht.'
    );
    expect(teile[0]).toBe('Es liegen drei Rechnungen vor.');
    expect(teile).toHaveLength(2);
    expect(teile[1]).toBe(
      'Die erste ist R E 2026 Nummer 99. Die zweite ist R E 2026 Nummer 95. Mehr nicht.'
    );
  });

  it('kein Teil länger als die Grenze, auch bei einem sehr langen Satz', () => {
    const lang = `Am Anfang ${'steht ein Wort, '.repeat(60)}und am Ende ein Punkt.`;
    const teile = vorleseTeile(`${lang} ${lang}`);
    expect(teile.length).toBeGreaterThan(2);
    for (const t of teile) expect(t.length).toBeLessThanOrEqual(TEIL_HOECHSTENS);
    // Nothing is lost: all words appear in the parts.
    expect(teile.join(' ').split(/\s+/).length).toBe(
      aufbereiten(ohneMarkdown(`${lang} ${lang}`)).split(/\s+/).length
    );
  });

  it('leerer oder nur aus Markdown bestehender Text ergibt keine Teile', () => {
    expect(vorleseTeile('')).toEqual([]);
    expect(vorleseTeile('---\n\n')).toEqual([]);
  });
});

describe('English — the same places, read the English way (voice en_US-ljspeech)', () => {
  const en = (text: string) => aufbereiten(text, 'en');

  it('ordinal words for calendar days', () => {
    expect(ordinalEn(1)).toBe('first');
    expect(ordinalEn(3)).toBe('third');
    expect(ordinalEn(12)).toBe('twelfth');
    expect(ordinalEn(20)).toBe('twentieth');
    expect(ordinalEn(21)).toBe('twenty-first');
    expect(ordinalEn(30)).toBe('thirtieth');
    expect(ordinalEn(31)).toBe('thirty-first');
  });

  it('dates: ISO and day-first with dots, month name and ordinal', () => {
    expect(en('due 2026-12-03')).toBe('due December third, 2026');
    expect(en('open since 28.11.2026')).toBe('open since November twenty-eighth, 2026');
    expect(en('on 01.12. sent')).toBe('on December first sent');
    expect(en('Version 3.14.')).toBe('Version 3.14.');
  });

  it('times without "zero zero"', () => {
    expect(en('at 09:00')).toBe("at 9 o'clock");
    expect(en("at 09:00 o'clock")).toBe("at 9 o'clock");
    expect(en('at 10:30')).toBe('at 10 30');
    expect(en('at 08:05:00')).toBe('at 8 oh 5');
  });

  it('amounts in euros, with and without cents, symbol before or after', () => {
    expect(en('for €1,250.00')).toBe('for 1250 euros');
    expect(en('for 980.50 €')).toBe('for 980 euros and 50 cents');
    expect(en('net 7,900.00 EUR')).toBe('net 7900 euros');
    expect(en('EUR 12')).toBe('12 euros');
    expect(en('only 1 euro')).toBe('only 1 euro');
    expect(en('18% more')).toBe('18 percent more');
  });

  it('identifiers with "number", abbreviations written out', () => {
    expect(en('Quote AN-2026-0317')).toBe('Quote A N 2026 number 317');
    expect(en('Customer K-1015')).toBe('Customer K 1015');
    expect(en('e.g. No. 4, approx. 3 pcs. etc.')).toBe(
      'for example number 4, approximately 3 pieces et cetera'
    );
  });

  it('what is left out is named in English', () => {
    expect(ohneMarkdown('Before.\n```sql\nSELECT 1;\n```\nMore at https://x.test/a', 'en')).toBe(
      'Before. Here is a code block, which I will not read aloud. More at a link.'
    );
  });

  it('parts: the first sentence alone, prepared in English', () => {
    expect(
      vorleseTeile('There are two invoices. The first is RE-2026-0099. That is all.', 'en')
    ).toEqual(['There are two invoices.', 'The first is R E 2026 number 99. That is all.']);
  });

  it('German stays the default', () => {
    expect(vorleseTeile('Um 09:00 Uhr.')).toEqual(['Um 9 Uhr.']);
  });
});
