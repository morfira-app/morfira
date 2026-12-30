import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { localizeDeep } from '@morfira/token-resolver';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { AKTIONS_FELDER } from '../services/element-action-refs.js';

/**
 * Shipped bundles use the fields that the elements and the engine also read.
 *
 * The app schema only checks an element loosely — `config` is a free-form object. What is misnamed
 * there only shows up in the browser, and it does not look like an error there. In the Core console
 * (2026-09-17): a time-window select with `options` instead of `staticData` (only "— All —"), a
 * span tree with `titleColumn` instead of `labelField` (only a configuration hint), and on two
 * pages the heading and input field of the versions appeared twice in the layout. The same class
 * hits the **write paths**: a JSON body as a text template (`body: '{"value":"${params.value}"}'`)
 * looks right and breaks on any value with quotation marks, JSON or a line break — that is what
 * `bodyJson` is for (token resolution then serializes and escapes by itself).
 */

const bundlesDir = fileURLToPath(new URL('../../../../bundles/', import.meta.url));
const bundles = readdirSync(bundlesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => `${bundlesDir}${d.name}/${d.name}.json`)
  .filter((f) => existsSync(f));

type Element = {
  element_type: string;
  ref_name?: string | null;
  config?: Record<string, unknown>;
  data_source?: unknown;
};
type Seite = {
  slug: string;
  elements: Element[];
  layouts?: Record<string, { items?: { elementId: number }[] }>;
};

const seitenAus = (file: string): Seite[] =>
  (localizeDeep(JSON.parse(readFileSync(file, 'utf8')), 'de') as { pages: Seite[] }).pages;

describe.each(bundles.map((f) => [f.slice(bundlesDir.length), f]))('%s', (_name, file) => {
  const seiten = seitenAus(file);
  const elemente = seiten.flatMap((s) => s.elements.map((e) => ({ seite: s.slug, e })));

  it('führt kein Element zweimal im selben Layout', () => {
    const doppelt: string[] = [];
    for (const s of seiten) {
      for (const [name, layout] of Object.entries(s.layouts ?? {})) {
        const ids = (layout.items ?? []).map((i) => i.elementId);
        const mehrfach = ids.filter((id, i) => ids.indexOf(id) !== i);
        for (const id of new Set(mehrfach)) {
          doppelt.push(`${s.slug}/${name}: ${s.elements[id]?.ref_name ?? id}`);
        }
      }
    }
    expect(doppelt).toEqual([]);
  });

  it('nennt jeder Tabellen-Aktion, die eine Aktion ausführt, ihren Typ', () => {
    // Without `type`, a row action runs through no branch of `executeElementAction` — it can be
    // clicked and does nothing. That is how "Löschen" (delete) appeared on three pages of the Knowledge app.
    const ohneTyp: string[] = [];
    for (const { seite, e } of elemente) {
      const opts = (e.config?.['options'] ?? {}) as Record<string, unknown>;
      const aktionen = [
        ...((opts['rowActions'] as Record<string, unknown>[] | undefined) ?? []),
        ...((opts['headerActions'] as Record<string, unknown>[] | undefined) ?? []),
      ];
      for (const a of aktionen) {
        if (!a['type'] && ('_actionName' in a || 'actionId' in a))
          ohneTyp.push(`${seite}/${e.ref_name}: ${String(a['label'] ?? '?')}`);
      }
    }
    expect(ohneTyp).toEqual([]);
  });

  it('lädt nach einer Aktion nur Elemente der eigenen Seite neu', () => {
    // `reloadRefs` names ref names, and those only apply on the page where the action runs. In
    // the Knowledge app, "Meine Notizen" and "Gemeinsam" reloaded `notizliste` after deleting — an
    // element of the page "Notizen". The deleted row stayed, with no error and no message.
    const fremd: string[] = [];
    const sammle = (wert: unknown, gefunden: string[]): void => {
      if (Array.isArray(wert)) {
        for (const w of wert) sammle(w, gefunden);
        return;
      }
      if (!wert || typeof wert !== 'object') return;
      for (const [k, v] of Object.entries(wert)) {
        // The same rule for the building blocks from ADR 0197: Enter target, fields to clear, payload.
        if ((k === 'reloadRefs' || k === 'clearRefs') && Array.isArray(v))
          gefunden.push(...v.map(String));
        else if ((k === 'submitRef' || k === 'payloadRef') && typeof v === 'string')
          gefunden.push(v);
        else if (k === 'targetRefs' && typeof v === 'string')
          gefunden.push(
            ...v
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean)
          );
        else sammle(v, gefunden);
      }
    };
    for (const s of seiten) {
      const refs = new Set(s.elements.map((e) => e.ref_name).filter(Boolean));
      for (const e of s.elements) {
        const genannt: string[] = [];
        sammle(e.config, genannt);
        for (const ref of genannt) {
          if (!refs.has(ref)) fremd.push(`${s.slug}/${e.ref_name}: ${ref}`);
        }
      }
    }
    expect(fremd).toEqual([]);
  });

  it('gibt jeder Auswahl ihre Optionen (staticData oder Datenquelle)', () => {
    const leer = elemente
      .filter(({ e }) => e.element_type === 'dropdown' || e.element_type === 'multiselect')
      .filter(({ e }) => !Array.isArray(e.config?.['staticData']) && !e.data_source)
      .map(({ seite, e }) => `${seite}/${e.ref_name}`);
    expect(leer).toEqual([]);
  });

  it('nennt jedem Baum Beschriftung und Hierarchie (labelField + idField oder pathField)', () => {
    const halb = elemente
      .filter(({ e }) => e.element_type === 'tree')
      .filter(
        ({ e }) => !e.config?.['labelField'] || !(e.config?.['idField'] || e.config?.['pathField'])
      )
      .map(({ seite, e }) => `${seite}/${e.ref_name}`);
    expect(halb).toEqual([]);
  });

  it('lässt die Inline-Bearbeitung ihren Eingabetyp nennen (`inputType`, nicht `type`)', () => {
    const falsch: string[] = [];
    for (const { seite, e } of elemente) {
      const spalten = Array.isArray(e.config?.['columns']) ? e.config!['columns'] : [];
      for (const spalte of spalten as { field?: string; edit?: Record<string, unknown> }[]) {
        if (spalte?.edit && 'type' in spalte.edit)
          falsch.push(`${seite}/${e.ref_name}.${spalte.field}`);
      }
    }
    expect(falsch, 'edit.type wirkt nicht — das Feld heißt inputType').toEqual([]);
  });

  it('baut keinen JSON-Rumpf als Textvorlage (`bodyJson` statt `body`)', () => {
    const roh = schreibSchritte(file)
      .filter(({ step }) => {
        const body = step['body'];
        return typeof body === 'string' && body.trim().startsWith('{') && body.includes('${');
      })
      .map(({ action }) => action);
    expect(roh, 'JSON als Textvorlage zerbricht an Anführungszeichen/JSON/Umbrüchen').toEqual([]);
  });

  it('erklärt jede Seite — Überschrift und Hilfe', () => {
    // 32 pages, 0 with help: anyone using a finished app never saw an explanation. The
    // Markdown headers were developer texts ("Tages-Kosten-/Token-Limits mit Warnung &
    // Enforcement (ADR-013)") and carried outdated numbers ("62 Schlüssel, 11 Kategorien").
    // `meta.help` is the place for it: the Help menu shows it, and the user assistant
    // searches it.
    const ohne: string[] = [];
    for (const s of seiten) {
      const meta = (s as { meta?: { help?: string; heading?: string } }).meta ?? {};
      if (!meta.help?.trim()) ohne.push(`${s.slug}: keine Hilfe`);
      if (!meta.heading?.trim()) ohne.push(`${s.slug}: keine Überschrift`);
    }
    expect(ohne, 'Seiten ohne Erklärung').toEqual([]);
  });

  it('trägt keine Erklärung mehr in der Beschriftung', () => {
    // "Zuständig (z. B. agent:recherche oder human:anna)" is neither a good label nor
    // a good explanation. Since `fields[].helpText` there is a separate place for each.
    // A parenthetical that only makes a word more precise ("Profil (Markdown)") remains allowed — it
    // makes the label more exact instead of overloading it.
    const ueberladen: string[] = [];
    for (const { seite, e } of elemente) {
      // A fragment carries the fields of its forms in the **parameters**, not in an
      // element config. On the first attempt the guard missed exactly that: on the Budgets page
      // "Collection (Name)" was still there, while all the other labels had long been clean.
      const ausParams = ((e.config?.['params'] as { fields?: unknown } | undefined)?.fields ??
        []) as { name?: string; label?: string }[];
      const felder = [
        ...((e.config?.['fields'] ?? []) as { name?: string; label?: string }[]),
        ...(Array.isArray(ausParams) ? ausParams : []),
      ];
      if (!Array.isArray(felder)) continue;
      for (const f of felder) {
        const label = f?.label ?? '';
        if (!f?.name) continue;
        // Dash = appended sentence; parenthetical with more than two words = explanation.
        const langeKlammer = /\(([^)]*\s){2,}[^)]*\)/.test(label);
        if (label.includes(' — ') || langeKlammer) {
          ueberladen.push(`${seite}/${e.ref_name}.${f.name}: ${label}`);
        }
      }
    }
    expect(ueberladen, 'Erklärung gehört in helpText, nicht in die Beschriftung').toEqual([]);
  });

  it('lässt kein Fragment ohne Layout-Platz — es erschiene trotzdem', () => {
    // Taking an element out of the layout does **not** switch it off, and with a `fragment`
    // that becomes apparent: the server expands it into its own elements with their own positions from
    // the fragment definition. The info box on Budgets stayed visible that way and pushed itself
    // over the button — the layout entry was removed, the text was still there.
    //
    // Whoever wants to get rid of a fragment removes it; whoever wants to keep and hide it sets
    // `is_active` (the server only delivers active elements).
    const blind: string[] = [];
    for (const s of seiten) {
      const belegt = new Set(
        Object.values(s.layouts ?? {}).flatMap((l) => (l.items ?? []).map((i) => i.elementId))
      );
      const inFenstern = new Set<number>();
      for (const e of s.elements) {
        const kinder = (e.config as { children?: unknown } | undefined)?.children;
        if (Array.isArray(kinder))
          for (const k of kinder) if (typeof k === 'number') inFenstern.add(k);
      }
      s.elements.forEach((e, i) => {
        if (e.element_type === 'fragment' && !belegt.has(i) && !inFenstern.has(i)) {
          blind.push(`${s.slug}/${e.ref_name ?? i}`);
        }
      });
    }
    expect(blind, 'ein Fragment ohne Layout-Platz ist nicht aus, nur ohne Position').toEqual([]);
  });

  it('gibt jedem Fenster einen Platz im Layout', () => {
    // A `dialog` is an element like any other: without a layout entry it is not
    // rendered — and so it does not listen for the event with which a button wants to open it.
    // The button works, the event goes out, and nothing happens. That is exactly how the
    // Autonomy page stayed without its two windows on 2026-09-21, although every configuration was right.
    //
    // Conversely, the CONTENT of a window does NOT belong in the layout: the window shows it via
    // `children`, and an additional layout entry would put it on the page a second time.
    const heimatlos: string[] = [];
    for (const s of seiten) {
      const belegt = new Set(
        Object.values(s.layouts ?? {}).flatMap((l) => (l.items ?? []).map((i) => i.elementId))
      );
      s.elements.forEach((e, i) => {
        if (e.element_type === 'dialog' && !belegt.has(i)) {
          heimatlos.push(`${s.slug}/${e.ref_name ?? i}`);
        }
      });
    }
    expect(heimatlos, 'ein Fenster ohne Layout-Platz öffnet nie').toEqual([]);
  });

  it('lässt jedes Fenster auf ein echtes Kind zeigen', () => {
    // `children` carries the **index** of the element in the page list, not an ID. Whoever
    // inserts or removes an element shifts every reference behind it — and the
    // error stays silent: the window opens, it just has the wrong thing in it. On 2026-09-21
    // an inserted select field made both windows of the Autonomy page point to **themselves**;
    // the configuration looked unchanged and correct.
    //
    // What is checked is the obvious and unambiguous: in the valid range, not itself,
    // and no window as the content of a window.
    const falsch: string[] = [];
    for (const s of seiten) {
      s.elements.forEach((e, i) => {
        const kinder = kindIndizes(e.config);
        for (const k of kinder) {
          if (k < 0 || k >= s.elements.length) {
            falsch.push(`${s.slug}/${e.ref_name ?? i}: Kind ${JSON.stringify(k)} liegt außerhalb`);
          } else if (k === i) {
            falsch.push(`${s.slug}/${e.ref_name ?? i}: zeigt auf sich selbst`);
          } else if (s.elements[k]?.element_type === 'dialog') {
            falsch.push(
              `${s.slug}/${e.ref_name ?? i}: children ${k} ist selbst ein Fenster (${s.elements[k]?.ref_name})`
            );
          }
        }
      });
    }
    expect(falsch, 'Kind-Verweise zeigen ins Leere oder im Kreis').toEqual([]);
  });

  it('gibt jedem sichtbaren Element einen Platz im Layout', () => {
    // The rule so far applied only to windows and fragments — it applies to **everything**: an element
    // without a layout entry is not rendered, regardless of type. When catching up on the
    // Console gaps, four freshly appended tables stayed invisible this way; the
    // configuration was complete, the data source right, the page just did not show them.
    //
    // The one exception are elements that a window shows via `children`: an additional
    // layout entry would put them on the page a second time.
    const unsichtbar: string[] = [];
    for (const s of seiten) {
      const items = Object.values(s.layouts ?? {}).flatMap((l) => l.items ?? []);
      if (items.length === 0) continue; // Page without layout: everything flows in order
      const belegt = new Set(items.map((i) => i.elementId));
      const inFenstern = new Set(s.elements.flatMap((e) => kindIndizes(e.config)));
      s.elements.forEach((e, i) => {
        if (!belegt.has(i) && !inFenstern.has(i)) {
          unsichtbar.push(`${s.slug}/${e.ref_name ?? i} (${e.element_type})`);
        }
      });
    }
    expect(unsichtbar, 'ein Element ohne Layout-Platz wird nicht gerendert').toEqual([]);
  });

  it('lässt kein sichtbares Element von einem abhängen, das im Fenster steckt', () => {
    // An element in the window only renders while the window is open — and what does not render
    // publishes no value. A table on the page that reads `${page.elements.X.value}` of a
    // window child therefore stays **always empty**: if the window is closed, X does not exist; if
    // it is open, it covers the table.
    //
    // That is exactly what arose when moving the side sections: the agent ID moved into the
    // drawer, the memory table stayed on the page and kept reading it. The configuration
    // of both elements was unchanged and right.
    const kaputt: string[] = [];
    for (const s of seiten) {
      const items = Object.values(s.layouts ?? {}).flatMap((l) => l.items ?? []);
      if (items.length === 0) continue;
      const sichtbar = new Set(items.map((i) => i.elementId));
      const nurImFenster = new Set(
        s.elements
          .flatMap((e) => kindIndizes(e.config))
          .filter((i) => !sichtbar.has(i))
          .map((i) => s.elements[i]?.ref_name)
          .filter((r): r is string => Boolean(r))
      );
      if (nurImFenster.size === 0) continue;
      s.elements.forEach((e, i) => {
        if (!sichtbar.has(i)) return;
        const text = JSON.stringify(e);
        for (const ref of nurImFenster) {
          if (text.includes(`page.elements.${ref}`)) {
            kaputt.push(`${s.slug}/${e.ref_name ?? i} liest ${ref}, das nur im Fenster steht`);
          }
        }
      });
    }
    expect(kaputt, 'ein Wert aus dem Fenster erreicht die Seite nicht').toEqual([]);
  });

  it('macht eine gezeigte Aktiv-Spalte auch schaltbar', () => {
    // A table that only DISPLAYS "Aktiv" (active) is a dead end: the admin sees that a
    // plugin is off and has no way to switch it on. That was exactly the state in the
    // Core console — eleven tables showed the column, not a single one could change it. As a result
    // OCR (Core ADR-027) and the local embedder (ADR-023) could not be switched on there,
    // although Core offers a `PUT /{id}` with `active` for all of these resources.
    const stumm: string[] = [];
    for (const { seite, e } of elemente) {
      const spalten = Array.isArray(e.config?.['columns']) ? e.config!['columns'] : [];
      for (const spalte of spalten as { field?: string; edit?: { editable?: unknown } }[]) {
        const istAktivSpalte = spalte?.field === 'active' || spalte?.field === 'is_active';
        if (istAktivSpalte && !spalte.edit?.editable) {
          stumm.push(`${seite}/${e.ref_name}.${spalte.field}`);
        }
      }
    }
    expect(stumm, 'Aktiv anzeigen, ohne es schalten zu können, ist eine Sackgasse').toEqual([]);
  });

  it('nennt Aktionen beim Namen, nie bei der Kennung (`_saveActionName`, nicht `saveActionId`)', () => {
    // A bundle travels between instances; the ID of an action only applies in the database it
    // comes from. On import, `elementActionsToNames` only translates the name form — an
    // ID (or a name in the ID field) then points to nothing, and the editor reports "Speichern fehlgeschlagen"
    // (save failed) on every keystroke (found 2026-10-28 on the Suggestions page).
    const falsch = elemente.flatMap(({ seite, e }) =>
      AKTIONS_FELDER.filter(([idFeld]) => (e.config ?? {})[idFeld] !== undefined).map(
        ([idFeld, nameFeld]) => `${seite}/${e.ref_name}: ${idFeld} statt ${nameFeld}`
      )
    );
    expect(falsch).toEqual([]);
  });

  it('trägt auch in der Tiefe keine Aktions-Kennung (Seitenkopf, Zeilen- und Kopfaktionen)', async () => {
    // The header of a page keeps its action one level down (`primaryAction.actionId`) — the check
    // above does not look there, and exactly this place was forgotten in the transfer (ADR 0639).
    const { leftoverActionIds } = (await import(
      new URL('../../../../db/templates/bundle-checks.mjs', import.meta.url).href
    )) as { leftoverActionIds: (bundle: unknown) => string[] };
    expect(leftoverActionIds(JSON.parse(readFileSync(file, 'utf8')))).toEqual([]);
  });

  it('lässt jede Speicher-Aktion nur die Parameter nutzen, die ihr Element liefert', () => {
    const aktionen = aktionenAus(file);
    const falsch: string[] = [];
    for (const { seite, e } of elemente) {
      const name = saveActionName(e.config);
      if (!name) continue;
      const aktion = aktionen.get(name);
      if (!aktion) {
        falsch.push(`${seite}/${e.ref_name}: Aktion „${name}" fehlt im Bündel`);
        continue;
      }
      const erlaubt = PARAM_VERTRAG[e.element_type]?.(e.config ?? {});
      if (!erlaubt) continue; // Element without a known contract — nothing to check here
      for (const token of paramTokens(aktion)) {
        if (!erlaubt(token)) falsch.push(`${seite}/${e.ref_name} → ${name}: \${params.${token}}`);
      }
    }
    expect(
      falsch,
      'Der Parameter-Name entscheidet, ob der Wert ankommt — ein unbekannter bleibt als Text stehen'
    ).toEqual([]);
  });
});

/**
 * What an element passes to its save action — read off the callers of
 * `runElementServerAction`. The names are no coincidence and not interchangeable:
 *
 * The table prefixes its row fields with `row_` (`buildRowParams`) so that a column
 * named `status` does not overwrite the page's input field of the same name. The
 * `property-grid` knows no columns and simply sends `{ key, value }`. Both elements
 * therefore **cannot** share an action — that is exactly why saving every setting failed in the
 * Core console: the table called the property-grid's action, and `${params.key}`
 * stayed unreplaced. Core answered `404 Unknown setting '${params.key}'`, visible only
 * to someone who looks behind the interface.
 */
const PARAM_VERTRAG: Record<string, (config: Record<string, unknown>) => (t: string) => boolean> = {
  table: () => (t) => t.startsWith('row_') || t === 'field' || t === 'value',
  'property-grid': () => (t) => t === 'key' || t === 'value',
  'note-editor': (config) => {
    const wert = String(config['valueField'] ?? 'value');
    // `ai_assisted` only after text from the writing aid was taken over (ADR 0619) — otherwise
    // the placeholder stays unresolved, and `$fromJson` drops the key.
    return (t) => t === wert || t === 'id' || t === 'base_version' || t === 'ai_assisted';
  },
  spreadsheet: (config) => {
    const daten = String(config['saveDataParam'] ?? 'spreadsheet_data');
    return (t) => t === daten;
  },
};

/** `_saveActionName` sits directly in the config or under `options.editing`, depending on the element. */
function saveActionName(config: Record<string, unknown> | undefined): string | null {
  const direkt = config?.['_saveActionName'];
  if (typeof direkt === 'string') return direkt;
  const options = config?.['options'];
  const editing = asRecord(asRecord(options)?.['editing']);
  const verschachtelt = editing?.['_saveActionName'];
  return typeof verschachtelt === 'string' ? verschachtelt : null;
}

/** All `${params.X}` of an action — from URL, body, headers, SQL, whatever the step. */
function paramTokens(aktion: unknown): string[] {
  const treffer = JSON.stringify(aktion).matchAll(/\$\{params\.([a-zA-Z0-9_]+)\}/g);
  return [...new Set([...treffer].map((m) => m[1]!))];
}

function aktionenAus(file: string): Map<string, unknown> {
  const bundle = localizeDeep(JSON.parse(readFileSync(file, 'utf8')), 'de') as {
    actions?: { name: string; config?: unknown }[];
  };
  return new Map((bundle.actions ?? []).map((a) => [a.name, a.config]));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * All child references of an element — as indices into the element list of its page.
 *
 * Two forms: `config.children` (window, container, form) and `config.steps[].children`
 * (wizard). A guard that only knows the first reports the fields of a wizard as having no
 * layout place and does not see when their indices have slipped — that is exactly what happened on
 * 2026-09-21: the last step of the recipe wizard pointed to the wizard itself.
 */
function kindIndizes(config: unknown): number[] {
  const c = (config ?? {}) as { children?: unknown; steps?: unknown; tabs?: unknown };
  const zahlen = (x: unknown): number[] =>
    Array.isArray(x) ? x.filter((v): v is number => typeof v === 'number') : [];
  // Assistant steps and tabs carry their children per entry — as `remapElementChildren` converts
  // them on import.
  const ausEintraegen = (liste: unknown): number[] =>
    Array.isArray(liste)
      ? liste.flatMap((st) => zahlen((st as { children?: unknown })?.children))
      : [];
  return [...zahlen(c.children), ...ausEintraegen(c.steps), ...ausEintraegen(c.tabs)];
}

describe('Bündel-Änderungen lösen diese Wächter überhaupt aus', () => {
  it('führt bundles/** als Eingabe des Backend-Tests (turbo.json)', () => {
    // This file checks bundles — but lives in the backend package, and the bundles lie next to it.
    // Without the explicit entry, Turbo's input set ends at the package folder: a pure
    // bundle change then hits a valid cache, the test does NOT run, and the
    // gate reports green without having seen the change. Measured on 2026-09-21:
    // before `6 cached, 6 total (FULL TURBO)`, after that the backend test recomputes.
    const turbo = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../../turbo.json', import.meta.url)), 'utf8')
    ) as { tasks?: Record<string, { inputs?: string[] }> };
    const eingaben = turbo.tasks?.['@morfira/backend#test']?.inputs ?? [];
    expect(eingaben, 'turbo.json → @morfira/backend#test.inputs').toContain('../../bundles/**');
    expect(eingaben, 'ohne $TURBO_DEFAULT$ fielen die eigenen Quellen aus der Menge').toContain(
      '$TURBO_DEFAULT$'
    );
  });
});

/** All `http_request` steps of a bundle — including those of the fragment actions. */
function schreibSchritte(file: string): { action: string; step: Record<string, unknown> }[] {
  const bundle = localizeDeep(JSON.parse(readFileSync(file, 'utf8')), 'de') as {
    actions?: { name: string; config?: Record<string, unknown> }[];
    fragments?: {
      name: string;
      config?: { actions?: { name: string; config?: Record<string, unknown> }[] };
    }[];
  };
  const schritte = (name: string, config: Record<string, unknown> | undefined) => {
    const liste = (config?.['nodes'] ?? config?.['steps'] ?? []) as Record<string, unknown>[];
    return liste
      .filter((s) => s?.['type'] === 'http_request')
      .map((step) => ({ action: name, step }));
  };
  return [
    ...(bundle.actions ?? []).flatMap((a) => schritte(a.name, a.config)),
    ...(bundle.fragments ?? []).flatMap((f) =>
      (f.config?.actions ?? []).flatMap((a) => schritte(`${f.name}::${a.name}`, a.config))
    ),
  ];
}
