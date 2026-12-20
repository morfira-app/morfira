import { EditorView, WidgetType } from '@uiw/react-codemirror';

import {
  parseFrontmatter,
  removeProperty,
  setProperty,
  valueType,
  type Property,
} from './frontmatter-model.js';

/**
 * The YAML header of a note as a form (notebook editor, A6).
 *
 * Tags and aliases are chips, a date gets the calendar, yes/no a checkbox. Only the property that
 * was touched is written (`frontmatter-model.ts`) — the rest of the header stays character-exact.
 * What the form does not understand, it shows as raw text and does not change; that is what
 * Markdown mode is for.
 */

export interface PropertyLabels {
  title?: string;
  add?: string;
  remove?: string;
  name?: string;
  value?: string;
  addItem?: string;
  rawHint?: string;
}

export interface PropertiesWidgetOptions {
  editable: boolean;
  labels?: PropertyLabels;
  /** Suggestions for list properties like `tags`. */
  suggestions?: (key: string) => readonly string[];
}

/** After the rebuild back into this field — otherwise one would lose one's place when adding. */
let refocus: string | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
  name: K,
  cls?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(name);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class PropertiesWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly opts: PropertiesWidgetOptions
  ) {
    super();
  }

  override eq(other: PropertiesWidget) {
    return other.source === this.source && other.opts.editable === this.opts.editable;
  }

  override ignoreEvent() {
    return true;
  }

  override get estimatedHeight() {
    return 30 * Math.max(1, this.source.split('\n').length - 2) + 20;
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = el('div', 'cm-md-props');
    dom.contentEditable = 'false';
    this.fill(dom, view);
    return dom;
  }

  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    if (!dom.classList.contains('cm-md-props')) return false;
    this.fill(dom, view);
    return true;
  }

  /** Replace the header in the text — the body stays untouched, the change is as small as possible. */
  private write(view: EditorView, change: (text: string) => string): void {
    const doc = view.state.doc.toString();
    const alt = parseFrontmatter(doc);
    const next = change(doc);
    if (next === doc) return;
    const rumpf = doc.slice(alt?.length ?? 0);
    view.dispatch({
      changes: { from: 0, to: alt?.length ?? 0, insert: next.slice(0, next.length - rumpf.length) },
      userEvent: 'input',
    });
  }

  private fill(dom: HTMLElement, view: EditorView): void {
    const l = this.opts.labels ?? {};
    const props = parseFrontmatter(this.source)?.properties ?? [];
    dom.textContent = '';
    const liste = el('div', 'cm-md-props-grid');
    for (const p of props) liste.append(...this.row(view, p));
    dom.appendChild(liste);
    if (this.opts.editable) dom.appendChild(this.adder(view, l));
    if (refocus) {
      const feld = dom.querySelector<HTMLElement>(`[data-prop-focus="${CSS.escape(refocus)}"]`);
      refocus = null;
      feld?.focus();
    }
  }

  private row(view: EditorView, p: Property): HTMLElement[] {
    const l = this.opts.labels ?? {};
    const name = el('div', 'cm-md-props-key', p.key);
    const wert = el('div', 'cm-md-props-value');
    const editable = this.opts.editable;
    if (p.kind === 'raw') {
      const roh = el('code', 'cm-md-props-raw', p.value);
      if (l.rawHint) roh.title = l.rawHint;
      wert.appendChild(roh);
    } else if (p.kind === 'list') {
      for (const item of p.items) {
        const chip = el('span', 'cm-md-chip', item);
        if (editable) {
          const weg = el('button', 'cm-md-chip-x', '×');
          weg.type = 'button';
          if (l.remove) weg.setAttribute('aria-label', `${l.remove}: ${item}`);
          weg.addEventListener('mousedown', (e) => {
            e.preventDefault();
            this.write(view, (t) =>
              setProperty(
                t,
                p.key,
                p.items.filter((i) => i !== item)
              )
            );
          });
          chip.appendChild(weg);
        }
        wert.appendChild(chip);
      }
      if (editable) {
        const neu = el('input', 'cm-md-props-input cm-md-props-add');
        neu.type = 'text';
        neu.placeholder = l.addItem ?? '+';
        neu.dataset['propFocus'] = p.key;
        const vorschlaege = this.opts.suggestions?.(p.key) ?? [];
        if (vorschlaege.length) {
          const id = `cm-md-props-${p.key.replace(/[^\w-]/g, '')}`;
          const datalist = el('datalist');
          datalist.id = id;
          for (const v of vorschlaege.filter((s) => !p.items.includes(s)).slice(0, 50)) {
            const option = el('option');
            option.value = v;
            datalist.appendChild(option);
          }
          neu.setAttribute('list', id);
          wert.appendChild(datalist);
        }
        const dazu = (bleiben: boolean) => {
          const werte = neu.value
            .split(',')
            .map((v) => v.trim().replace(/^#/, ''))
            .filter((v) => v && !p.items.includes(v));
          if (werte.length === 0) return;
          if (bleiben) refocus = p.key;
          this.write(view, (t) => setProperty(t, p.key, [...p.items, ...werte]));
        };
        neu.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            dazu(true);
          } else if (e.key === 'Backspace' && neu.value === '' && p.items.length > 0) {
            e.preventDefault();
            refocus = p.key;
            this.write(view, (t) => setProperty(t, p.key, p.items.slice(0, -1)));
          }
        });
        neu.addEventListener('blur', () => dazu(false));
        wert.appendChild(neu);
      }
    } else {
      const art = valueType(p.value);
      if (!editable) {
        wert.textContent = art === 'boolean' ? (/^true$/i.test(p.value) ? '✓' : '–') : p.value;
      } else if (art === 'boolean') {
        const box = el('input');
        box.type = 'checkbox';
        box.checked = /^true$/i.test(p.value);
        box.addEventListener('change', () =>
          this.write(view, (t) => setProperty(t, p.key, box.checked ? 'true' : 'false'))
        );
        wert.appendChild(box);
      } else {
        const feld = el('input', 'cm-md-props-input');
        feld.type = art === 'date' ? 'date' : 'text';
        feld.value = p.value;
        feld.dataset['propFocus'] = `${p.key}:wert`;
        const sichern = () => {
          if (feld.value !== p.value) this.write(view, (t) => setProperty(t, p.key, feld.value));
        };
        feld.addEventListener('change', sichern);
        feld.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            feld.blur();
          } else if (e.key === 'Escape') {
            feld.value = p.value;
            feld.blur();
          }
        });
        wert.appendChild(feld);
      }
    }
    if (editable) {
      const weg = el('button', 'cm-md-props-x', '×');
      weg.type = 'button';
      weg.title = `${l.remove ?? ''} ${p.key}`.trim();
      weg.setAttribute('aria-label', weg.title);
      weg.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.write(view, (t) => removeProperty(t, p.key));
      });
      wert.appendChild(weg);
    }
    return [name, wert];
  }

  private adder(view: EditorView, l: PropertyLabels): HTMLElement {
    const zeile = el('div', 'cm-md-props-new');
    const name = el('input', 'cm-md-props-input');
    name.type = 'text';
    name.placeholder = l.name ?? '';
    name.setAttribute('aria-label', l.name ?? '');
    const wert = el('input', 'cm-md-props-input');
    wert.type = 'text';
    wert.placeholder = l.value ?? '';
    wert.setAttribute('aria-label', l.value ?? '');
    const anlegen = () => {
      const key = name.value.trim().replace(/[:#]/g, '');
      if (!key) return;
      // Tags and aliases are lists — even if only one value is given.
      const istListe = /^(tags|schlagworte|aliases|alias)$/i.test(key) || wert.value.includes(',');
      const werte = wert.value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      refocus = istListe ? key : `${key}:wert`;
      this.write(view, (t) => setProperty(t, key, istListe ? werte : wert.value.trim()));
    };
    for (const feld of [name, wert]) {
      feld.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          anlegen();
        }
      });
    }
    const knopf = el('button', 'cm-md-props-addbtn', `+ ${l.add ?? ''}`.trim());
    knopf.type = 'button';
    knopf.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (name.value.trim()) anlegen();
      else name.focus();
    });
    zeile.append(name, wert, knopf);
    return zeile;
  }
}
