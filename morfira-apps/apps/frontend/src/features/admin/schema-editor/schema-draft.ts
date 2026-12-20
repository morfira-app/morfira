import {
  RANGE_LIMIT_TYPES,
  collectionSchemaIssues,
  type CollectionGroupRule,
  type CollectionRule,
  type CollectionTransitions,
  mergeBedeutungsVorschlag,
  type BedeutungsVorschlag,
  type CollectionSchemaInput,
  type OffenerFeldVorschlag,
  type RecordField,
  type RecordFieldType,
} from '@morfira/zod-schemas';

import {
  formelTypVonFeld,
  formelUmbenennen,
  pruefeFormel,
  type BuilderProblem,
  type FormelTyp,
} from '@morfira/builder-shared';

/**
 * Draft state of the schema editor (data model assistant, phase 2) — **pure**, without React.
 *
 * Two things distinguish the draft from the saved schema, and both are the reason for
 * this intermediate layer: a **stable row identity** (field names change while typing,
 * so they are no good as a React key) and the **origin** of each field. The latter answers the
 * only question that counts when reviewing a suggestion: what has a human already
 * looked at here? A derived field stays `inferred` until someone touches it — then it is
 * `manual` and needs no second review.
 */

/** Where a field comes from — display flag, does not travel into the database. */
export type FieldOrigin = 'existing' | 'inferred' | 'manual';

export interface DraftField extends RecordField {
  /** Stable row identity for React keys and reordering (not persisted). */
  rowId: string;
  origin: FieldOrigin;
  /**
   * AI suggestions that a human still has to confirm (ADR 0247): value meanings and
   * confidentiality. They do not travel into the database — saved undecided means discarded.
   */
  vorschlag?: OffenerFeldVorschlag;
}

export interface SchemaDraft {
  collection: string;
  fields: DraftField[];
  keyField: string;
  /** Collection name of the loaded schema — empty as long as the draft is new. */
  loadedFrom: string | null;
  /** Meaning of the table (ADR 0245) — empty means: no details. */
  description: string;
  synonyms: string[];
  /**
   * Unique field combinations (ADR 0302) as lists of **row identifiers** — not names:
   * this way a combination follows the renaming of a field, and a removed one drops out.
   */
  uniqueGroups: string[][];
  /**
   * Locking (ADR 0320) — lock field and changeable fields as **row identifiers**, like with the
   * combinations: renaming moves along, a removed lock field takes the rule away.
   */
  lock: DraftLock | null;
  /** Retention obligation in years (ADR 0320) — `null` means none. */
  retentionYears: number | null;
  /**
   * Locked with the parent record (ADR 0501): row identifier of the reference field, `null` means not.
   * Like the lock field on the row — renaming moves along, a removed field takes the rule away.
   */
  parentLockRowId?: string | null;
  /** Append only (ADR 0406): records can be created, never changed or deleted. */
  appendOnly: boolean;
  /** Rules on the record (ADR 0405) — formulas that must hold for every row. */
  rules: DraftRule[];
  /**
   * Status chains (ADR 0406) per choice field — the key is the field's **row identifier**, so that
   * the chain follows renaming. Inside as saved: `""` = initial values, otherwise from → to.
   */
  transitions: Record<string, Record<string, string[]>>;
  /**
   * Rules across several rows (ADR 0412) — only shown here, not edited. The editor does not send them
   * along; the server keeps them (`keepFachregeln`) and carries renamed fields over.
   */
  groupRules: CollectionGroupRule[];
  /**
   * Who sees which rows (ADR 0625): the field that names the person as **row identifier** (renaming
   * moves along, a removed field takes the rule away), and the app roles that see every row.
   */
  rowAccess: DraftRowAccess;
}

export interface DraftRowAccess {
  ownRowId: string | null;
  /** The reference a row inherits its visibility through (ADR 0628). */
  inheritRowId?: string | null;
  roles: string[];
  /** Who may change rows, apart from who sees them (ADR 0628) — `null`/missing: whoever sees. */
  change?: { ownRowId: string | null; roles: string[] } | null;
}

/** Row access in saved form (ADR 0625, 0628). */
export type SavedRowAccess = {
  see: {
    own?: { field: string } | undefined;
    inherit?: { field: string } | undefined;
    roles?: string[] | undefined;
  };
  change?: { own?: { field: string } | undefined; roles?: string[] | undefined } | undefined;
};

export interface DraftRule {
  /** Stable row identity (React key, jump target of a complaint). */
  rowId: string;
  name: string;
  /** When the rule applies — empty means: always. */
  when: string;
  check: string;
  message: string;
  /** Where the message appears (row identifier) — empty: at the first field from `check`. */
  fieldRowId: string;
  /**
   * The field names that `when` and `check` are written against (row identifier → name). If
   * someone renames a field, the formula moves along (`regelTexte`) — derived, not rewritten:
   * a half-typed name that briefly looks like another field thus destroys nothing.
   */
  basis: Record<string, string>;
}

export interface DraftLock {
  fieldRowId: string;
  values: string[];
  editable: string[];
}

let rowCounter = 0;
/** Running row ID; only valid within the process (the draft does not leave the browser). */
function nextRowId(): string {
  rowCounter += 1;
  return `f${rowCounter}`;
}

export function emptyDraft(): SchemaDraft {
  return {
    collection: '',
    fields: [newField()],
    keyField: '',
    loadedFrom: null,
    description: '',
    synonyms: [],
    uniqueGroups: [],
    lock: null,
    retentionYears: null,
    parentLockRowId: null,
    appendOnly: false,
    rules: [],
    transitions: {},
    groupRules: [],
    rowAccess: { ownRowId: null, roles: [] },
  };
}

export function newField(): DraftField {
  return { rowId: nextRowId(), name: '', type: 'text', origin: 'manual' };
}

/** Saved schema → draft (all fields count as already existing). */
export function draftFromSchema(stored: {
  collection: string;
  fields: RecordField[];
  keyField?: string;
  description?: string;
  synonyms?: string[];
  uniqueGroups?: Array<{ fields: string[] }>;
  lock?: { field: string; values: string[]; editable?: string[] | undefined };
  retention?: { years: number };
  appendOnly?: boolean;
  parentLock?: { via: string };
  rules?: CollectionRule[];
  transitions?: CollectionTransitions;
  groupRules?: CollectionGroupRule[];
  rowAccess?: SavedRowAccess;
}): SchemaDraft {
  const fields: DraftField[] =
    stored.fields.length > 0
      ? stored.fields.map((f) => ({ ...f, rowId: nextRowId(), origin: 'existing' as const }))
      : [newField()];
  const rowOf = new Map(fields.map((f) => [f.name, f.rowId]));
  return {
    collection: stored.collection,
    fields,
    keyField: stored.keyField ?? '',
    loadedFrom: stored.collection,
    description: stored.description ?? '',
    synonyms: stored.synonyms ?? [],
    uniqueGroups: (stored.uniqueGroups ?? []).map((g) =>
      g.fields.map((n) => rowOf.get(n)).filter((id): id is string => id !== undefined)
    ),
    lock:
      stored.lock && rowOf.has(stored.lock.field)
        ? {
            fieldRowId: rowOf.get(stored.lock.field)!,
            values: [...stored.lock.values],
            editable: (stored.lock.editable ?? [])
              .map((n) => rowOf.get(n))
              .filter((id): id is string => id !== undefined),
          }
        : null,
    retentionYears: stored.retention?.years ?? null,
    parentLockRowId: (stored.parentLock && rowOf.get(stored.parentLock.via)) ?? null,
    appendOnly: stored.appendOnly === true,
    rules: (stored.rules ?? []).map((r) => ({
      rowId: nextRowId(),
      name: r.name,
      when: r.when ?? '',
      check: r.check,
      message: r.message,
      fieldRowId: (r.fields?.[0] && rowOf.get(r.fields[0])) || '',
      basis: namenNachZeile(fields),
    })),
    transitions: Object.fromEntries(
      Object.entries(stored.transitions ?? {}).flatMap(([name, kette]) => {
        const rowId = rowOf.get(name);
        return rowId ? [[rowId, structuredClone(kette)]] : [];
      })
    ),
    groupRules: stored.groupRules ?? [],
    rowAccess: {
      ownRowId: (stored.rowAccess?.see.own && rowOf.get(stored.rowAccess.see.own.field)) ?? null,
      inheritRowId:
        (stored.rowAccess?.see.inherit && rowOf.get(stored.rowAccess.see.inherit.field)) ?? null,
      roles: [...(stored.rowAccess?.see.roles ?? [])],
      change: stored.rowAccess?.change
        ? {
            ownRowId:
              (stored.rowAccess.change.own && rowOf.get(stored.rowAccess.change.own.field)) ?? null,
            roles: [...(stored.rowAccess.change.roles ?? [])],
          }
        : null,
    },
  };
}

/** Row identifier → current field name (named fields only). */
export function namenNachZeile(fields: readonly DraftField[]): Record<string, string> {
  return Object.fromEntries(
    fields.filter((f) => f.name.trim()).map((f) => [f.rowId, f.name.trim()])
  );
}

/** A copy of the fields for the type check of the formulas (like `regelFelder` in the DDL service). */
export function formelFelderDesEntwurfs(
  fields: readonly DraftField[]
): Map<string, FormelTyp | null> {
  return new Map(
    fields.filter((f) => f.name.trim()).map((f) => [f.name.trim(), formelTypVonFeld(f.type)])
  );
}

/** `when` and `check` of a rule with the **current** field names. */
export function regelTexte(
  fields: readonly DraftField[],
  rule: Pick<DraftRule, 'when' | 'check' | 'basis'>
): { when: string; check: string } {
  const jetzt = namenNachZeile(fields);
  const renames = Object.entries(rule.basis).flatMap(([rowId, alt]) => {
    const neu = jetzt[rowId];
    return neu && neu !== alt ? [{ from: alt, to: neu }] : [];
  });
  if (renames.length === 0) return { when: rule.when, check: rule.check };
  return {
    when: rule.when.trim() ? formelUmbenennen(rule.when, renames) : rule.when,
    check: rule.check.trim() ? formelUmbenennen(rule.check, renames) : rule.check,
  };
}

/** New, empty rule — with a free name, so that it could be saved right away. */
export function newRule(draft: Pick<SchemaDraft, 'fields' | 'rules'>): DraftRule {
  const vergeben = new Set(draft.rules.map((r) => r.name));
  let n = draft.rules.length + 1;
  while (vergeben.has(`regel_${n}`)) n += 1;
  return {
    rowId: nextRowId(),
    name: `regel_${n}`,
    when: '',
    check: '',
    message: '',
    fieldRowId: '',
    basis: namenNachZeile(draft.fields),
  };
}

/**
 * Change a rule. Whoever types a formula types it with the current names — so both
 * formulas are then brought up to the current state and the base is taken anew.
 */
export function patchRule(
  draft: Pick<SchemaDraft, 'fields' | 'rules'>,
  rowId: string,
  patch: Partial<Pick<DraftRule, 'name' | 'when' | 'check' | 'message' | 'fieldRowId'>>
): DraftRule[] {
  return draft.rules.map((r) => {
    if (r.rowId !== rowId) return r;
    if (patch.when === undefined && patch.check === undefined) return { ...r, ...patch };
    return {
      ...r,
      ...regelTexte(draft.fields, r),
      ...patch,
      basis: namenNachZeile(draft.fields),
    };
  });
}

/** Is a rule still completely empty? (freshly created — drops out on save like a field without a name) */
function regelLeer(r: DraftRule): boolean {
  return !r.when.trim() && !r.check.trim() && !r.message.trim();
}

/** The draft's rules in saved form — with the current field names. */
export function draftRules(draft: SchemaDraft): CollectionRule[] {
  const namen = namenNachZeile(draft.fields);
  return draft.rules
    .filter((r) => !regelLeer(r))
    .map((r) => {
      const { when, check } = regelTexte(draft.fields, r);
      const feld = namen[r.fieldRowId];
      return {
        name: r.name.trim(),
        ...(when.trim() ? { when: when.trim() } : {}),
        check: check.trim(),
        ...(feld ? { fields: [feld] } : {}),
        message: r.message.trim(),
      };
    });
}

/**
 * The status chains in saved form: only named choice fields, only values that exist as a choice —
 * a renamed or removed value drops out instead of blocking the save. A value without a
 * next step is a final state and is not listed; an empty start means: free.
 */
export function draftTransitions(draft: SchemaDraft): CollectionTransitions {
  const out: CollectionTransitions = {};
  for (const [rowId, kette] of Object.entries(draft.transitions)) {
    const feld = draft.fields.find((f) => f.rowId === rowId);
    const name = feld?.name.trim();
    if (!feld || !name || feld.type !== 'select') continue;
    const erlaubt = new Set(feld.options ?? []);
    const sauber: Record<string, string[]> = {};
    for (const [von, nach] of Object.entries(kette)) {
      if (von !== '' && !erlaubt.has(von)) continue;
      const ziele = [...new Set(nach.filter((n) => erlaubt.has(n)))];
      if (ziele.length > 0) sauber[von] = ziele;
    }
    out[name] = sauber;
  }
  return out;
}

/**
 * Switch on the status chain of a choice field — pre-filled as a straight chain in the order of the
 * choice (start at the first value, each leads to the next, the last ends). That is the most common
 * case; deviating steps are set in the table.
 */
export function ketteEinschalten(
  transitions: SchemaDraft['transitions'],
  feld: Pick<DraftField, 'rowId' | 'options'>
): SchemaDraft['transitions'] {
  const werte = feld.options ?? [];
  const kette: Record<string, string[]> = werte.length > 0 ? { '': [werte[0]!] } : {};
  werte.slice(0, -1).forEach((w, i) => (kette[w] = [werte[i + 1]!]));
  return { ...transitions, [feld.rowId]: kette };
}

/** Switch a step of the chain on or off (`von === ""` = initial value). */
export function schrittUmschalten(
  transitions: SchemaDraft['transitions'],
  rowId: string,
  von: string,
  nach: string
): SchemaDraft['transitions'] {
  const kette = { ...(transitions[rowId] ?? {}) };
  const ziele = kette[von] ?? [];
  kette[von] = ziele.includes(nach) ? ziele.filter((z) => z !== nach) : [...ziele, nach];
  return { ...transitions, [rowId]: kette };
}

/** A derived field as the inference delivers it (phase 1). */
export interface InferredFieldInput {
  name: string;
  label?: string;
  type: RecordFieldType;
  required?: boolean;
  options?: string[];
}

/**
 * Inference result → draft. The `keyFieldCandidate` is **not** set: a key
 * is a promise about all future records, not about the sample — a human decides that.
 * It travels along as a return value so that the UI can offer it.
 */
export function draftFromInference(
  collection: string,
  inferred: InferredFieldInput[],
  existing?: SchemaDraft
): SchemaDraft {
  return {
    collection: collection || (existing?.collection ?? ''),
    fields:
      inferred.length > 0
        ? inferred.map((f) => ({
            name: f.name,
            type: f.type,
            ...(f.label ? { label: f.label } : {}),
            ...(f.required ? { required: true } : {}),
            ...(f.options && f.options.length > 0 ? { options: f.options } : {}),
            rowId: nextRowId(),
            origin: 'inferred' as const,
          }))
        : [newField()],
    keyField: '',
    loadedFrom: existing?.loadedFrom ?? null,
    description: existing?.description ?? '',
    synonyms: existing?.synonyms ?? [],
    // Derived fields are new rows — a combination over the old ones would not find them.
    uniqueGroups: [],
    // The same goes for the lock field; retention hangs on no field and stays.
    lock: null,
    retentionYears: existing?.retentionYears ?? null,
    // The reference field is a new row — like the lock field.
    parentLockRowId: null,
    // Append only hangs on no field and stays; rules and chains name the old fields.
    appendOnly: existing?.appendOnly ?? false,
    rules: [],
    transitions: {},
    groupRules: [],
    // The field of the row rule is an old row — the roles hang on no field and stay.
    rowAccess: {
      ownRowId: null,
      roles: existing?.rowAccess.roles ?? [],
      ...(existing?.rowAccess.change
        ? { change: { ownRowId: null, roles: existing.rowAccess.change.roles } }
        : {}),
    },
  };
}

/**
 * Draft → save payload. Empty field names drop out (half-finished rows are normal in the editor),
 * empty extra details likewise — the tersest valid form is saved.
 */
export function draftToPayload(draft: SchemaDraft): CollectionSchemaInput {
  const fields: RecordField[] = draft.fields
    .filter((f) => f.name.trim().length > 0)
    .map(fieldToPayload);
  const keyField = draft.keyField.trim();
  const description = draft.description.trim();
  const synonyms = cleanList(draft.synonyms);
  const uniqueGroups = draftUniqueGroups(draft);
  const protection = draftProtection(draft);
  const rules = draftRules(draft);
  const transitions = draftTransitions(draft);
  const rowAccess = draftRowAccess(draft);
  const zeilenregel = Boolean(
    rowAccess.see.own || rowAccess.see.inherit || rowAccess.see.roles || rowAccess.change
  );
  // For an existing table the whole state goes along, even empty: the server keeps rules that a
  // path does not name (`keepFachregeln`, ADR 0405) — only `rules: []` removes the last one.
  const bestehend = draft.loadedFrom !== null;
  return {
    fields,
    ...(keyField ? { keyField } : {}),
    ...(description ? { description } : {}),
    ...(synonyms.length > 0 ? { synonyms } : {}),
    // Unique combinations (ADR 0302) — without this line every save would silently take them away.
    ...(uniqueGroups.length > 0 ? { uniqueGroups } : {}),
    // Locking/retention (ADR 0320) — the editor sends the whole state (`replace`).
    ...protection,
    // Rules, status chains, append only (ADR 0405/0406).
    ...(bestehend || rules.length > 0 ? { rules } : {}),
    ...(bestehend || Object.keys(transitions).length > 0 ? { transitions } : {}),
    ...(bestehend || draft.appendOnly ? { appendOnly: draft.appendOnly } : {}),
    // Who sees which rows (ADR 0625): `{ see: {} }` is the explicit way to remove it.
    ...(bestehend || zeilenregel ? { rowAccess } : {}),
  };
}

/**
 * Row access in saved form (ADR 0625): row identifier → current field name. A field without a name
 * or one that can name no person (only references and text can) drops out.
 */
export function draftRowAccess(draft: SchemaDraft): SavedRowAccess {
  const person = (rowId: string | null | undefined) =>
    rowId
      ? draft.fields.find(
          (f) => f.rowId === rowId && f.name.trim() && (f.type === 'reference' || f.type === 'text')
        )
      : undefined;
  const feld = person(draft.rowAccess.ownRowId);
  const erbe = draft.rowAccess.inheritRowId
    ? draft.fields.find(
        (f) => f.rowId === draft.rowAccess.inheritRowId && f.name.trim() && f.type === 'reference'
      )
    : undefined;
  const roles = [...new Set(draft.rowAccess.roles)].sort();
  const aendern = draft.rowAccess.change;
  const aendernFeld = aendern ? person(aendern.ownRowId) : undefined;
  const aendernRollen = aendern ? [...new Set(aendern.roles)].sort() : [];
  return {
    see: {
      ...(feld ? { own: { field: feld.name.trim() } } : {}),
      ...(erbe ? { inherit: { field: erbe.name.trim() } } : {}),
      ...(roles.length > 0 ? { roles } : {}),
    },
    // Only a `change` place that restricts something is sent (ADR 0628).
    ...(aendernFeld || aendernRollen.length > 0
      ? {
          change: {
            ...(aendernFeld ? { own: { field: aendernFeld.name.trim() } } : {}),
            ...(aendernRollen.length > 0 ? { roles: aendernRollen } : {}),
          },
        }
      : {}),
  };
}

/**
 * Locking and retention in saved form: row identifiers → current field names. Without a
 * named lock field or without a locked value there is no rule — half a rule would never lock
 * anything.
 */
export function draftProtection(draft: SchemaDraft): {
  lock?: { field: string; values: string[]; editable?: string[] };
  retention?: { years: number };
  parentLock?: { via: string };
} {
  const nameOf = new Map(
    draft.fields.filter((f) => f.name.trim()).map((f) => [f.rowId, f.name.trim()])
  );
  const field = draft.lock ? nameOf.get(draft.lock.fieldRowId) : undefined;
  const values = draft.lock
    ? [...new Set(draft.lock.values.map((v) => v.trim()).filter(Boolean))]
    : [];
  const editable = draft.lock
    ? draft.lock.editable.map((id) => nameOf.get(id)).filter((n): n is string => !!n && n !== field)
    : [];
  const years = draft.retentionYears;
  // Only on a named reference field — otherwise there would be no parent record.
  const elternFeld = draft.parentLockRowId
    ? draft.fields.find((f) => f.rowId === draft.parentLockRowId && f.type === 'reference')
    : undefined;
  const via = elternFeld ? nameOf.get(elternFeld.rowId) : undefined;
  return {
    ...(via ? { parentLock: { via } } : {}),
    ...(field && values.length > 0
      ? { lock: { field, values, ...(editable.length > 0 ? { editable } : {}) } }
      : {}),
    ...(years !== null && Number.isInteger(years) && years > 0 ? { retention: { years } } : {}),
  };
}

/**
 * The draft's combinations in saved form: row identifiers → current field names; fields without
 * names and removed ones drop out, as does a combination with fewer than two fields (it would be
 * none — for that there is `unique` on the field).
 */
export function draftUniqueGroups(draft: SchemaDraft): Array<{ fields: string[] }> {
  const nameOf = new Map(
    draft.fields.filter((f) => f.name.trim()).map((f) => [f.rowId, f.name.trim()])
  );
  return draft.uniqueGroups
    .map((ids) => [...new Set(ids.map((id) => nameOf.get(id)).filter((n): n is string => !!n))])
    .filter((names) => names.length >= 2)
    .map((names) => ({ fields: names }));
}

/**
 * A field in saved form — the same terse form that `draftToPayload` sends per field. A function of its own,
 * because the “Struktur” (structure) tab wants to know per field whether it has changed (ADR 0264).
 */
export function fieldToPayload(f: RecordField): RecordField {
  return {
    name: f.name.trim(),
    type: f.type,
    ...(f.label?.trim() ? { label: f.label.trim() } : {}),
    ...(f.required ? { required: true } : {}),
    ...(f.unique ? { unique: true } : {}),
    // Index (ADR 0234) — without this line every save in the editor would silently take it away again.
    ...(f.indexed ? { indexed: true } : {}),
    ...(f.default !== undefined && f.default !== '' ? { default: f.default } : {}),
    ...(f.options && f.options.length > 0 ? { options: f.options } : {}),
    ...(f.type === 'reference' && f.reference?.collection ? { reference: f.reference } : {}),
    // Auto value (ADR 0259) — without this line every save in the editor would silently take it away again.
    ...(f.auto ? { auto: f.auto } : {}),
    // Value bounds (ADR 0300) — only where they fit the type: after a type change they drop out,
    // instead of blocking the save with “passt nicht zum Typ” (does not fit the type).
    ...feldGrenzen(f),
    // Meaning (ADR 0245) — without these lines every save would silently take it away again.
    ...feldBedeutung(f),
  };
}

/** The value bounds of a field in saved form (ADR 0300); empty details drop out. */
export function feldGrenzen(f: RecordField): Partial<RecordField> {
  const leer = (v: unknown) => v === undefined || v === null || v === '';
  if ((RANGE_LIMIT_TYPES as readonly string[]).includes(f.type)) {
    return {
      ...(!leer(f.min) ? { min: f.min } : {}),
      ...(!leer(f.max) ? { max: f.max } : {}),
    };
  }
  if (f.type === 'text' && !leer(f.maxLength)) return { maxLength: f.maxLength };
  return {};
}

/** Remove empty and duplicate entries of a word list — the tersest valid form. */
export function cleanList(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((v) => v.trim()).filter((v) => v.length > 0))];
}

/**
 * The meaning details of a field in saved form (ADR 0245). Value meanings of a
 * choice field only apply to its allowed values — a meaning for a removed value
 * would be a comment without a reference.
 */
export function feldBedeutung(f: RecordField): Partial<RecordField> {
  const description = f.description?.trim();
  const synonyms = cleanList(f.synonyms);
  const unit = f.unit?.trim();
  const erlaubt = f.type === 'select' ? new Set(f.options ?? []) : null;
  const valueMeanings = Object.fromEntries(
    Object.entries(f.valueMeanings ?? {})
      .map(([k, v]) => [k.trim(), v.trim()] as const)
      .filter(([k, v]) => k && v && (erlaubt === null || erlaubt.has(k)))
  );
  return {
    ...(description ? { description } : {}),
    ...(synonyms.length > 0 ? { synonyms } : {}),
    ...(Object.keys(valueMeanings).length > 0 ? { valueMeanings } : {}),
    ...(unit ? { unit } : {}),
    ...(f.sensitivity ? { sensitivity: f.sensitivity } : {}),
  };
}

/** Does a field carry any meaning detail? (display on the row's button) */
export function hatBedeutung(f: RecordField): boolean {
  return Object.keys(feldBedeutung(f)).length > 0;
}

/** Change a field — every change by a human makes the field `manual` (= reviewed). */
export function patchField(
  fields: DraftField[],
  rowId: string,
  patch: Partial<RecordField>
): DraftField[] {
  return fields.map((f) => (f.rowId === rowId ? { ...f, ...patch, origin: 'manual' } : f));
}

export function removeField(fields: DraftField[], rowId: string): DraftField[] {
  const rest = fields.filter((f) => f.rowId !== rowId);
  // An empty table has no entry point — at least one row stays.
  return rest.length > 0 ? rest : [newField()];
}

/** Move a row by one position (field order = form order). */
export function moveField(fields: DraftField[], rowId: string, delta: -1 | 1): DraftField[] {
  const index = fields.findIndex((f) => f.rowId === rowId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= fields.length) return fields;
  const next = [...fields];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
}

/**
 * Live linter of the draft — the same source as the write boundary (`collectionSchemaIssues`),
 * supplemented by the two states that exist only in the editor: no field at all and no
 * collection name. `targetId` is the row ID, so that the panel can jump to the row.
 */
export function collectDraftProblems(draft: SchemaDraft): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  const payload = draftToPayload(draft);

  if (!draft.collection.trim()) {
    problems.push({
      id: 'schema:no-collection',
      severity: 'error',
      messageKey: 'schemaEditor.problemNoCollection',
    });
  }
  if (payload.fields.length === 0) {
    problems.push({
      id: 'schema:no-fields',
      severity: 'error',
      messageKey: 'schemaEditor.problemNoFields',
    });
  }

  const rowIdByName = new Map<string, string>();
  for (const f of draft.fields) {
    if (f.name.trim() && !rowIdByName.has(f.name.trim())) rowIdByName.set(f.name.trim(), f.rowId);
  }

  problems.push(...regelProbleme(draft));

  for (const issue of collectionSchemaIssues(payload)) {
    const rowId = issue.field ? rowIdByName.get(issue.field) : undefined;
    problems.push({
      id: `schema:${issue.code}:${issue.field ?? '-'}`,
      severity: issue.severity,
      // Translation is via the `code`, not via `issue.message`: the shared check's text
      // is the English API message (for agent and HTTP response) — the UI is bilingual
      // (rule 14). What is shared is thus the rule, not the wording.
      messageKey: `schemaEditor.issue_${issue.code}`,
      messageParams: { field: issue.field ?? '', keyField: draft.keyField },
      ...(rowId !== undefined ? { targetId: rowId } : {}),
    });
  }
  return problems;
}

const REGEL_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Complaints about the rules (ADR 0405) — the same type check as when saving (`pruefeFormel`), only
 * already while typing. `targetId` is `rule:<row identifier>`, so that the rule can mark itself.
 */
export function regelProbleme(draft: SchemaDraft): BuilderProblem[] {
  const felder = formelFelderDesEntwurfs(draft.fields);
  const out: BuilderProblem[] = [];
  for (const r of draft.rules) {
    if (regelLeer(r)) continue;
    const ziel = { targetId: `rule:${r.rowId}` };
    const params = { rule: r.name.trim() || '—' };
    if (!REGEL_NAME.test(r.name.trim())) {
      out.push({
        id: `rule:${r.rowId}:name`,
        severity: 'error',
        messageKey: 'schemaEditor.ruleProblemName',
        messageParams: params,
        ...ziel,
      });
    }
    if (!r.message.trim()) {
      out.push({
        id: `rule:${r.rowId}:message`,
        severity: 'error',
        messageKey: 'schemaEditor.ruleProblemMessage',
        messageParams: params,
        ...ziel,
      });
    }
    const texte = regelTexte(draft.fields, r);
    for (const teil of ['when', 'check'] as const) {
      const text = texte[teil].trim();
      if (!text) {
        if (teil === 'check') {
          out.push({
            id: `rule:${r.rowId}:check`,
            severity: 'error',
            messageKey: 'schemaEditor.ruleProblemCheck',
            messageParams: params,
            ...ziel,
          });
        }
        continue;
      }
      const p = pruefeFormel(text, felder);
      const befunde = p.ok
        ? p.typ === 'wahrheit'
          ? []
          : [{ code: 'kein_wahrheitswert' as const, feld: undefined, funktion: undefined }]
        : p.befunde;
      for (const b of befunde.slice(0, 1)) {
        out.push({
          id: `rule:${r.rowId}:${teil}`,
          severity: 'error',
          messageKey: `schemaEditor.ruleFormula_${b.code}`,
          messageParams: {
            ...params,
            teil,
            field: b.feld ?? '',
            function: b.funktion ?? '',
          },
          ...ziel,
        });
      }
    }
  }
  return out;
}

/**
 * Renamed fields from the comparison with the loaded state — **via the row identity**.
 *
 * This is the information that a comparison of two schemas fundamentally does not have: `{titel}` →
 * `{bezeichnung}` looks like “removed + added” there. The editor knows for sure, because the
 * row stays the same on renaming — and only for that reason can the server offer to carry the data
 * along instead of leaving it under the old key.
 */
export function detectRenames(
  draft: SchemaDraft,
  loaded: SchemaDraft | null
): Array<{ from: string; to: string }> {
  if (loaded === null) return [];
  const previousByRow = new Map(loaded.fields.map((f) => [f.rowId, f.name.trim()]));
  return draft.fields
    .map((f) => ({ from: previousByRow.get(f.rowId) ?? '', to: f.name.trim() }))
    .filter((r) => r.from.length > 0 && r.to.length > 0 && r.from !== r.to);
}

/** Are draft and loaded state different? (save button/dirty indicator) */
export function isDraftDirty(draft: SchemaDraft, loaded: SchemaDraft | null): boolean {
  if (loaded === null)
    return draft.fields.some((f) => f.name.trim()) || draft.collection.trim() !== '';
  return (
    draft.collection !== loaded.collection ||
    draft.keyField !== loaded.keyField ||
    JSON.stringify(draftToPayload(draft)) !== JSON.stringify(draftToPayload(loaded))
  );
}

/**
 * Accept an AI suggestion into the draft (ADR 0246/0247) — **fills only what is empty**, never overwrites what
 * a human entered (the same rule as `mergeBedeutungsVorschlag`, which the measurement also
 * uses). Description, synonyms and unit land directly in the draft; the fields become `inferred`, the
 * flag “nobody has reviewed this yet”. **Value meanings and confidentiality** land as an open
 * `vorschlag` (suggestion) on the field and only apply after confirmation (`entscheideVorschlag`). Saved — and thus
 * released — only happens with the save button (E3).
 */
export function applyBedeutungsVorschlag(
  draft: SchemaDraft,
  vorschlag: BedeutungsVorschlag
): { draft: SchemaDraft; felder: number; tabelle: boolean; offen: number } {
  const { schema, felder, tabelle, offen } = mergeBedeutungsVorschlag(
    {
      fields: draft.fields,
      ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
      ...(cleanList(draft.synonyms).length > 0 ? { synonyms: cleanList(draft.synonyms) } : {}),
    },
    vorschlag
  );
  const markiert = new Set(felder);
  return {
    draft: {
      ...draft,
      fields: draft.fields.map((f, i) => {
        // A new suggestion replaces the old open one — otherwise two answers would stand side by side.
        const next: DraftField = {
          ...f,
          ...schema.fields[i],
          rowId: f.rowId,
          origin: markiert.has(f.name) ? 'inferred' : f.origin,
        };
        delete next.vorschlag;
        const wartet = offen[f.name];
        return wartet ? { ...next, vorschlag: wartet } : next;
      }),
      description: schema.description ?? draft.description,
      synonyms: schema.synonyms ?? draft.synonyms,
    },
    felder: felder.length,
    tabelle,
    offen: Object.values(offen).reduce(
      (n, o) => n + Object.keys(o.valueMeanings ?? {}).length + (o.sensitivity ? 1 : 0),
      0
    ),
  };
}

/** What is decided on an open suggestion: a value meaning or the confidentiality. */
export type VorschlagsZiel = { wert: string } | 'sensitivity';

/**
 * Accept or discard an open suggestion (ADR 0247). Accepting writes it into the field and makes
 * it `manual` — a human has looked; discarding only removes it from the list.
 */
export function entscheideVorschlag(
  fields: DraftField[],
  rowId: string,
  ziel: VorschlagsZiel,
  annehmen: boolean
): DraftField[] {
  return fields.map((f) => {
    if (f.rowId !== rowId || !f.vorschlag) return f;
    const rest: OffenerFeldVorschlag = { ...f.vorschlag };
    const next: DraftField = { ...f };
    delete next.vorschlag;
    if (ziel === 'sensitivity') {
      if (annehmen && rest.sensitivity) next.sensitivity = rest.sensitivity;
      delete rest.sensitivity;
    } else {
      const v = rest.valueMeanings?.[ziel.wert];
      if (annehmen && v) next.valueMeanings = { ...f.valueMeanings, [ziel.wert]: v.bedeutung };
      if (rest.valueMeanings) {
        const uebrig = { ...rest.valueMeanings };
        delete uebrig[ziel.wert];
        if (Object.keys(uebrig).length > 0) rest.valueMeanings = uebrig;
        else delete rest.valueMeanings;
      }
    }
    if (annehmen) next.origin = 'manual';
    return Object.keys(rest).length > 0 ? { ...next, vorschlag: rest } : next;
  });
}

/** Accept all **filled** open value meanings at once — the bulk button (ADR 0247). */
export function nimmBelegteAn(fields: DraftField[]): DraftField[] {
  let out = fields;
  for (const f of fields) {
    for (const [wert, v] of Object.entries(f.vorschlag?.valueMeanings ?? {})) {
      if (v.belegt) out = entscheideVorschlag(out, f.rowId, { wert }, true);
    }
  }
  return out;
}

/** How many open suggestions the draft carries, and how many of their value meanings are filled. */
export function offeneVorschlaege(fields: DraftField[]): { offen: number; belegt: number } {
  let offen = 0;
  let belegt = 0;
  for (const f of fields) {
    const vm = Object.values(f.vorschlag?.valueMeanings ?? {});
    offen += vm.length + (f.vorschlag?.sensitivity ? 1 : 0);
    belegt += vm.filter((v) => v.belegt).length;
  }
  return { offen, belegt };
}
