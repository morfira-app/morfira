import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { LayoutTemplate, ShieldAlert, Sparkles, Trash2 } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import CrudPageDialog from '../records/CrudPageDialog.js';
import type { DraftField } from './schema-draft.js';

/**
 * “Und jetzt?” (and now?) — the steps that turn a typed collection into a usable app
 * (data model assistant, phase 5).
 *
 * Both capabilities behind it had long been built, just not reachable anywhere you need them: the
 * auto CRUD generator (ADR 0030 A2) hung on an admin endpoint, and an empty table stayed
 * empty. They now stand where the schema has just come into being.
 */

/** Field names for which a retention rule suggests itself (GDPR commitment, ADR 0045). */
const PERSONAL_HINTS =
  /(^|_)(name|vorname|nachname|email|mail|telefon|phone|adresse|strasse|plz|geburt|kunde|mitarbeiter|person)($|_)/;

interface Props {
  appId: number;
  appSlug?: string;
  collection: string;
  fields: DraftField[];
  /** Are there any records yet? Only controls the text, not the offers. */
  hasRecords: boolean;
  onMessage: (text: string, ok: boolean) => void;
}

export default function SchemaNextSteps({
  appId,
  appSlug,
  collection,
  fields,
  hasRecords,
  onMessage,
}: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['schema-preview', appId, collection] });
    void qc.invalidateQueries({ queryKey: ['admin-records-collections', appId] });
  };

  const [crudOpen, setCrudOpen] = useState(false);

  const samplesMutation = useMutation({
    mutationFn: () =>
      api.post<{ data: { created: number } }>(
        `/api/admin/apps/${appId}/records/${encodeURIComponent(collection)}/samples`,
        { count: 8 }
      ),
    onSuccess: (res) => {
      onMessage(t('schemaNext.samplesDone', { count: res.data.created }), true);
      invalidate();
    },
    onError: (err: unknown) => onMessage(apiErrorLine(err, t), false),
  });

  const clearSamplesMutation = useMutation({
    mutationFn: () =>
      api.delete<{ data: { removed: number } }>(
        `/api/admin/apps/${appId}/records/${encodeURIComponent(collection)}/samples`
      ),
    onSuccess: (res) => {
      onMessage(t('schemaNext.samplesRemoved', { count: res.data.removed }), true);
      invalidate();
    },
    onError: (err: unknown) => onMessage(apiErrorLine(err, t), false),
  });

  const busy = samplesMutation.isPending || clearSamplesMutation.isPending;
  const personal = fields.some((f) => PERSONAL_HINTS.test(f.name.toLowerCase()));

  const buttonCls =
    'flex items-center gap-2 rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted disabled:opacity-50';

  return (
    <section className="mt-6 rounded border border-edge bg-surface-sunken p-4">
      <h3 className="mb-1 text-sm font-semibold text-content">{t('schemaNext.title')}</h3>
      <p className="mb-3 text-sm text-content-muted">
        {hasRecords ? t('schemaNext.subtitleWithData') : t('schemaNext.subtitleEmpty')}
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => setCrudOpen(true)}
          className={buttonCls}
        >
          <LayoutTemplate className="h-4 w-4" />
          {t('schemaNext.crud')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => samplesMutation.mutate()}
          className={buttonCls}
        >
          <Sparkles className="h-4 w-4" />
          {t('schemaNext.samples')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => clearSamplesMutation.mutate()}
          className={buttonCls}
        >
          <Trash2 className="h-4 w-4" />
          {t('schemaNext.samplesClear')}
        </button>
      </div>

      {crudOpen && (
        <CrudPageDialog
          appId={appId}
          appSlug={appSlug}
          collection={collection}
          onClose={() => setCrudOpen(false)}
          onCreated={(slug) => onMessage(t('crudPage.done', { slug }), true)}
        />
      )}

      {personal && (
        <p className="mt-3 flex items-start gap-2 text-sm text-content-muted">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          {t('schemaNext.retentionHint')}
        </p>
      )}
    </section>
  );
}
