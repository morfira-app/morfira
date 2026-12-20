import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BuilderProblem } from '@morfira/builder-shared';
import type {
  BedeutungsVorschlag,
  CollectionGroupRule,
  CollectionRule,
  CollectionTransitions,
  RecordField,
} from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { dependentQueriesOf, type DependentQueries } from '../../../lib/schema-loss.js';
import type { ConversionChoices, ImpactResult } from './SchemaImpactDialog.js';
import {
  applyBedeutungsVorschlag,
  collectDraftProblems,
  detectRenames,
  draftFromSchema,
  draftToPayload,
  emptyDraft,
  isDraftDirty,
  offeneVorschlaege,
  type SavedRowAccess,
  type SchemaDraft,
} from './schema-draft.js';

/**
 * Loading, checking and saving a data model — **once**, for both places where it is edited
 * (ADR 0264): the “Struktur” (structure) tab of the database workspace and the data model dialog
 * (new table, jump from the creation check).
 *
 * Until now all of this lived in the dialog. A second place with its own copy would have let exactly the parts
 * drift apart that you do not see: the impact measurement before saving, the
 * confirmation for dependent queries (ADR 0219), sending the renames along (ADR 0212). The
 * places differ only in presentation.
 */

export interface StoredSchema {
  collection: string;
  fields: RecordField[];
  keyField?: string;
  description?: string;
  synonyms?: string[];
  uniqueGroups?: Array<{ fields: string[] }>;
  lock?: { field: string; values: string[]; editable?: string[] };
  retention?: { years: number };
  appendOnly?: boolean;
  parentLock?: { via: string };
  rules?: CollectionRule[];
  transitions?: CollectionTransitions;
  /** Rules across several rows (ADR 0412) — display only. */
  groupRules?: CollectionGroupRule[];
  /** Who sees which rows (ADR 0625). */
  rowAccess?: SavedRowAccess;
}

interface SaveArgs {
  confirmLoss: boolean;
  /** Chosen reading per type change (ADR 0267). */
  conversions?: ConversionChoices;
  dependentQueries?: 'recreate' | 'drop';
}

export interface SchemaEditor {
  isNew: boolean;
  /** Has the saved state been adopted? Before that, every input would be on an empty draft. */
  ready: boolean;
  draft: SchemaDraft;
  setDraft: (update: (current: SchemaDraft) => SchemaDraft) => void;
  /** Saved state as a draft — `null` for a new table. */
  loaded: SchemaDraft | null;
  problems: BuilderProblem[];
  dirty: boolean;
  blocking: boolean;
  busy: boolean;
  saveError: unknown;
  /** For an existing schema measure first, then let the user decide; for a new one save directly. */
  save: () => void;
  /** Reset the draft to the saved state. */
  discard: () => void;
  /** AI suggests meaning (ADR 0246) — only what is empty is accepted. */
  suggest: {
    run: () => void;
    pending: boolean;
    error: unknown;
    result: { felder: number; tabelle: boolean } | null;
  };
  /** Open suggestions still to be confirmed (ADR 0247). */
  wartend: { offen: number; belegt: number };
  /** State of the two confirmations when saving — shown by `SchemaSaveDialogs`. */
  saveFlow: {
    impact: ImpactResult | null;
    deps: (DependentQueries & { confirmLoss: boolean; conversions?: ConversionChoices }) | null;
    saving: boolean;
    confirmImpact: (confirmLoss: boolean, conversions?: ConversionChoices) => void;
    cancelImpact: () => void;
    chooseDeps: (mode: 'recreate' | 'drop') => void;
    cancelDeps: () => void;
  };
}

export function useSchemaEditor({
  appId,
  collection,
  onSaved,
}: {
  appId: number;
  /** Table in question. Empty = new table. */
  collection: string;
  /** After a successful save: name of the table (for a new one, the one just assigned). */
  onSaved: (collection: string) => void;
}): SchemaEditor {
  const qc = useQueryClient();
  const isNew = collection.trim().length === 0;

  const [draft, setDraftState] = useState<SchemaDraft>(emptyDraft);
  const [loaded, setLoaded] = useState<SchemaDraft | null>(null);
  const [ready, setReady] = useState(isNew);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [vorschlag, setVorschlag] = useState<{ felder: number; tabelle: boolean } | null>(null);
  const [vorschlagFehler, setVorschlagFehler] = useState<unknown>(null);
  const [impact, setImpact] = useState<ImpactResult | null>(null);
  // Dependent queries from the 409 (ADR 0219) — together with the loss confirmation that had already been given.
  const [deps, setDeps] = useState<
    (DependentQueries & { confirmLoss: boolean; conversions?: ConversionChoices }) | null
  >(null);

  const setDraft = useCallback(
    (update: (current: SchemaDraft) => SchemaDraft) => setDraftState(update),
    []
  );

  // The existing data comes through the same query as the data page — a second endpoint for “exactly
  // this one schema” would be a second truth about the same data.
  const { data: schemas, isSuccess: schemasLoaded } = useQuery({
    queryKey: ['admin-records-schemas', appId],
    queryFn: () => api.get<{ data: StoredSchema[] }>(`/api/admin/apps/${appId}/records/schemas`),
    select: (r) => r.data,
    enabled: !isNew,
  });

  // Once, as soon as the data is there. The adoption belongs in an effect and not in the
  // `queryFn`: if the answer is already in the cache (the data page fetched it), the
  // `queryFn` never runs — the draft would stay empty, and a save would empty the schema.
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || isNew || !schemasLoaded) return;
    applied.current = true;
    const stored = (schemas ?? []).find((s) => s.collection === collection);
    const next = draftFromSchema(stored ?? { collection, fields: [] });
    setDraftState(next);
    setLoaded(stored ? next : null);
    setReady(true);
  }, [isNew, schemasLoaded, schemas, collection]);

  const problems = useMemo(() => collectDraftProblems(draft), [draft]);
  const wartend = useMemo(() => offeneVorschlaege(draft.fields), [draft.fields]);
  const dirty = isDraftDirty(draft, loaded);
  const blocking = problems.some((p) => p.severity === 'error');
  const renames = useMemo(() => detectRenames(draft, loaded), [draft, loaded]);

  // AI suggests meaning (ADR 0246): it sees the draft and the profile, no records (E8).
  // Only what is empty is accepted; it only takes effect on saving (E3).
  const vorschlagMutation = useMutation({
    mutationFn: () =>
      api.post<{ data: BedeutungsVorschlag }>(
        `/api/admin/apps/${appId}/records/schemas/${encodeURIComponent(draft.collection.trim())}/meaning-suggestions`,
        draftToPayload(draft)
      ),
    onMutate: () => setVorschlagFehler(null),
    onSuccess: (res) => {
      const r = applyBedeutungsVorschlag(draft, res.data);
      setDraftState(r.draft);
      setVorschlag({ felder: r.felder, tabelle: r.tabelle });
    },
    onError: (err: unknown) => setVorschlagFehler(err),
  });

  const impactMutation = useMutation({
    mutationFn: () =>
      api.post<{ data: ImpactResult }>(
        `/api/admin/apps/${appId}/records/schemas/${encodeURIComponent(draft.collection.trim())}/impact`,
        { ...draftToPayload(draft), renames }
      ),
    onSuccess: (res) => setImpact(res.data),
    onError: (err: unknown) => setSaveError(err),
  });

  const saveMutation = useMutation({
    // Renames always go along (ADR 0212: RENAME COLUMN, the values move along) — without them
    // the server would read “old field removed, new one created” and demand a loss confirmation.
    // If saved queries depend on the change (ADR 0219), the server asks back with 409 —
    // the choice (adapt/remove) goes along on the second attempt as `dependentQueries`.
    mutationFn: ({ confirmLoss, conversions, dependentQueries }: SaveArgs) =>
      api.put<{ data: StoredSchema }>(
        `/api/admin/apps/${appId}/records/schemas/${encodeURIComponent(draft.collection.trim())}`,
        {
          ...draftToPayload(draft),
          ...(renames.length > 0 ? { renames } : {}),
          ...(confirmLoss ? { confirmLoss: true } : {}),
          ...(conversions && Object.keys(conversions).length > 0 ? { conversions } : {}),
          ...(dependentQueries ? { dependentQueries } : {}),
        }
      ),
    onSuccess: () => {
      const saved = draft.collection.trim();
      setImpact(null);
      setSaveError(null);
      setDeps(null);
      // The saved state is the comparison point from now on — whoever keeps editing (“Struktur”
      // (structure) tab) sees no changes as open anymore, and the next rename counts from here.
      // Built from what was sent: the server saves exactly this payload.
      const sent = draftToPayload(draft);
      const next = draftFromSchema({
        collection: saved,
        fields: sent.fields,
        ...(sent.keyField ? { keyField: sent.keyField } : {}),
        ...(sent.description ? { description: sent.description } : {}),
        ...(sent.synonyms ? { synonyms: sent.synonyms } : {}),
        // The table's rules belong to the saved state (ADR 0302, 0320) — if they were missing here,
        // the next save in the same session would silently take them away.
        ...(sent.uniqueGroups ? { uniqueGroups: sent.uniqueGroups } : {}),
        ...(sent.lock ? { lock: sent.lock } : {}),
        ...(sent.retention ? { retention: sent.retention } : {}),
        ...(sent.appendOnly ? { appendOnly: true } : {}),
        ...(sent.parentLock ? { parentLock: sent.parentLock } : {}),
        ...(sent.rules ? { rules: sent.rules } : {}),
        ...(sent.transitions ? { transitions: sent.transitions } : {}),
        ...(sent.rowAccess ? { rowAccess: sent.rowAccess } : {}),
      });
      setDraftState(next);
      setLoaded(next);
      setVorschlag(null);
      void qc.invalidateQueries({ queryKey: ['admin-saved-queries', appId] });
      void qc.invalidateQueries({ queryKey: ['sql-schema', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-records-schemas', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-records-collections', appId] });
      void qc.invalidateQueries({ queryKey: ['token-catalog', appId] });
      void qc.invalidateQueries({ queryKey: ['record-schema', appId] });
      onSaved(saved);
    },
    onError: (err: unknown, args) => {
      const found = dependentQueriesOf(err);
      if (found) {
        setImpact(null);
        setDeps({
          ...found,
          confirmLoss: args.confirmLoss,
          ...(args.conversions ? { conversions: args.conversions } : {}),
        });
        return;
      }
      setSaveError(err);
    },
  });

  // A new schema cannot devalue existing data — there the button saves directly. For a
  // change to an existing schema, first comes the measurement, then the decision.
  const save = useCallback(() => {
    setSaveError(null);
    if (loaded === null) saveMutation.mutate({ confirmLoss: false });
    else impactMutation.mutate();
  }, [loaded, saveMutation, impactMutation]);

  const discard = useCallback(() => {
    if (loaded) setDraftState(loaded);
    setSaveError(null);
    setVorschlag(null);
  }, [loaded]);

  return {
    isNew,
    ready,
    draft,
    setDraft,
    loaded,
    problems,
    dirty,
    blocking,
    busy: saveMutation.isPending || impactMutation.isPending,
    saveError,
    save,
    discard,
    suggest: {
      run: () => vorschlagMutation.mutate(),
      pending: vorschlagMutation.isPending,
      error: vorschlagFehler,
      result: vorschlag,
    },
    wartend,
    saveFlow: {
      impact,
      deps,
      saving: saveMutation.isPending,
      confirmImpact: (confirmLoss, conversions) =>
        saveMutation.mutate({ confirmLoss, ...(conversions ? { conversions } : {}) }),
      cancelImpact: () => setImpact(null),
      chooseDeps: (mode) =>
        deps &&
        saveMutation.mutate({
          confirmLoss: deps.confirmLoss,
          ...(deps.conversions ? { conversions: deps.conversions } : {}),
          dependentQueries: mode,
        }),
      cancelDeps: () => setDeps(null),
    },
  };
}
