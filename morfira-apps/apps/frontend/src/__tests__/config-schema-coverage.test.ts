import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ELEMENTE_MIT_LESEMODUS } from '@morfira/builder-shared';

/**
 * **What the renderer reads, the editor must offer.** A field that an element component
 * evaluates but that is not in the `config_schema` is a capability without controls: it works
 * if you write the config by hand, and is invisible in the properties panel. Nobody notices
 * it — the component works, after all, and the editor just shows one field fewer.
 *
 * On the first check three were missing: `text.style.customCss`/`style.padding`,
 * `record-form.showResult`/`resultField`/`resultLabel` and `button.action.params` (migration 132).
 *
 * **The guard is deliberately conservative.** It reads only what it can assign with certainty:
 *  - the **registry** decides which file belongs to which element type (the directory
 *    `input/` alone carries nine independent types — guessing by directory name produces
 *    false alarms);
 *  - per component only the interface **the config is cast to** counts (rule 16), not
 *    every interface in the file;
 *  - comments are removed before reading, otherwise words from running text become field names.
 * A guard with false alarms gets switched off — it would rather overlook a case than report
 * innocent ones.
 */

const HIER = dirname(fileURLToPath(import.meta.url));

/**
 * The schema export is **read, not imported**. It lies outside this package, and the
 * frontend image copies only `packages/` and `apps/frontend/` — an `import` from it compiles locally
 * without complaint and makes the image build fail (that is exactly what happened). During the test run the file is
 * there, in the image nobody needs it.
 */
const EXPORT_DATEI = join(HIER, '../../../../db/schema-export/config-schema.json');
const exportiert = JSON.parse(readFileSync(EXPORT_DATEI, 'utf-8')) as {
  fields: Array<{ scope: string; field_key: string }>;
};
const REGISTRY = join(HIER, '../features/elements/registry.ts');
const ELEMENTE = join(HIER, '../features/elements');

/** Deliberate exceptions — each with a reason, otherwise a silent toleration list grows here. */
const AUSNAHMEN: Record<string, string> = {
  // Before migration 017 the identifier lay at top level; the renderer still reads it as a fallback,
  // only `workflowSource` is maintained.
  'workflow-status.workflowId': 'Legacy-Rückfallebene, bewusst nicht mehr pflegbar',
  // `readOnly` is set only by the page load on a page for reading only (`lesendeKonfig`, ADR 0335).
  ...Object.fromEntries(
    [...ELEMENTE_MIT_LESEMODUS].map((typ) => [
      `${typ}.readOnly`,
      'Setzt der Seiten-Load (Schreibrecht an der Seite), kein Bau-Feld',
    ])
  ),
};

interface Registrierung {
  typ: string;
  datei: string;
}

/** `registerElement({ type: 'x', component: lazy(() => import('./x/XElement.js')) … })` */
function registrierungen(): Registrierung[] {
  const quelle = readFileSync(REGISTRY, 'utf-8');
  const out: Registrierung[] = [];
  for (const block of quelle.matchAll(/registerElement\(\{([\s\S]*?)\n\}\);/g)) {
    const typ = /type:\s*'([^']+)'/.exec(block[1] ?? '')?.[1];
    const pfad = /import\('\.\/([^']+)\.js'\)/.exec(block[1] ?? '')?.[1];
    if (typ && pfad) out.push({ typ, datei: join(ELEMENTE, `${pfad}.tsx`) });
  }
  return out;
}

function ohneKommentare(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Field keys of an interface body; nested objects as `parent.child`. */
function keys(rumpf: string, praefix = ''): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < rumpf.length) {
    const m = /(\w+)\??\s*:\s*/.exec(rumpf.slice(i));
    if (!m) break;
    const name = m[1] ?? '';
    let j = i + m.index + m[0].length;
    if (rumpf[j] === '{') {
      let tiefe = 1;
      let k = j + 1;
      while (k < rumpf.length && tiefe > 0) {
        if (rumpf[k] === '{') tiefe++;
        else if (rumpf[k] === '}') tiefe--;
        k++;
      }
      out.push(...keys(rumpf.slice(j + 1, k - 1), `${praefix}${name}.`));
      j = k;
    } else {
      out.push(`${praefix}${name}`);
      // Intersected types (`action: ElementActionDef & { params?: … }`) carry their additional fields
      // in the attached object literal. Without this branch the field would be called `params` instead of
      // `action.params` — a false alarm with a wrong name.
      const bisEnde = rumpf.slice(j).search(/;|\n\s*\w+\??\s*:/);
      const typteil = bisEnde === -1 ? rumpf.slice(j) : rumpf.slice(j, j + bisEnde);
      const anhang = /\{([^{}]*)\}/.exec(typteil);
      if (anhang?.[1]) out.push(...keys(anhang[1], `${praefix}${name}.`));
      // Jump behind the type: otherwise the loop finds the attachment's fields once more
      // — then `params` would stand next to `action.params`.
      j += typteil.length;
    }
    i = j;
  }
  return out;
}

/** The fields the component reads from its config — empty if the file is not readable. */
function gelesen(datei: string): string[] {
  let text: string;
  try {
    text = ohneKommentare(readFileSync(datei, 'utf-8'));
  } catch {
    return [];
  }
  const cast = /as unknown as (\w+)/.exec(text)?.[1];
  if (!cast) return []; // without a cast the assignment is not certain (rule 16 not applied)
  const rumpf = new RegExp(`interface ${cast}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(text)?.[1];
  return rumpf ? keys(rumpf) : [];
}

const schema = new Map<string, Set<string>>();
for (const f of exportiert.fields) {
  const typ = f.scope.replace(/^element\./, '');
  if (!schema.has(typ)) schema.set(typ, new Set());
  schema.get(typ)!.add(f.field_key);
}

describe('config_schema deckt ab, was die Element-Renderer lesen', () => {
  it('findet die Registrierungen und ihre Komponenten', () => {
    const alle = registrierungen();
    expect(alle.length).toBeGreaterThan(40);
    expect(alle.map((r) => r.typ)).toContain('text');
  });

  it('kennt jedes gelesene Feld auch im Schema', () => {
    const fehlend: string[] = [];
    for (const { typ, datei } of registrierungen()) {
      const bekannt = schema.get(typ);
      if (!bekannt) continue; // type without schema rows (e.g. purely static elements)
      for (const feld of gelesen(datei)) {
        const voll = `${typ}.${feld}`;
        // A parent node counts as covered if its children are in the schema: in code
        // `action: ElementActionDef & { … }` is a leaf, in the schema it is `action.type`,
        // `action.url` … — both describe the same field.
        const alsEltern = [...bekannt].some((k) => k.startsWith(`${feld}.`));
        if (!bekannt.has(feld) && !alsEltern && !AUSNAHMEN[voll]) fehlend.push(voll);
      }
    }
    expect([...new Set(fehlend)].sort()).toEqual([]);
  });

  it('zählt einen Eltern-Knoten als abgedeckt, wenn seine Kinder im Schema stehen', () => {
    const button = schema.get('button');
    expect(button).toBeDefined();
    expect(button!.has('action')).toBe(false);
    expect([...button!].some((k) => k.startsWith('action.'))).toBe(true);
  });

  it('liest verschachtelte Felder als `eltern.kind` — sonst wäre `style.color` ein Fehlalarm', () => {
    expect(keys('style?: { color?: string; align?: string };')).toEqual([
      'style.color',
      'style.align',
    ]);
  });

  it('liest Zusatzfelder aus verschnittenen Typen mit ihrem Eltern-Namen', () => {
    expect(keys('action: ElementActionDef & { params?: Record<string, string> };')).toEqual([
      'action',
      'action.params',
    ]);
  });

  it('ignoriert Wörter aus Kommentaren', () => {
    expect(keys(ohneKommentare('/** Hinweis: Flow: nein */\n  a?: string;'))).toEqual(['a']);
  });
});
