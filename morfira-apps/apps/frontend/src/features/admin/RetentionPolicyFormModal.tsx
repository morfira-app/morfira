import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import type { RetentionPolicyItem } from './AdminRetention.js';

type TargetKind = 'records' | 'system';
type RetentionAction = 'delete' | 'archive' | 'anonymize';
type AnonymizeStrategy = 'null' | 'redact' | 'hash';

interface CollectionRow {
  collection: string;
  count: number;
}

interface SchemaRow {
  collection: string;
  fields: { name: string; type: string }[];
}

interface Props {
  // When provided the modal edits an existing policy (target stays immutable), otherwise creates.
  policy?: RetentionPolicyItem;
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Form of the deletion concept (“Löschkonzept”, ADR 0045): choose the target (app collection or system table from the
 * catalog), date anchor (created_at/updated_at or a date/datetime field from the collection
 * schema), period, action — for `anonymize` additionally the fields (from the schema) and the
 * strategy. When editing, the target is immutable (the run log remains attributable).
 */
export function RetentionPolicyFormModal({ policy, onSaved, onClose }: Props) {
  const { t } = useTranslation();
  const isEdit = policy !== undefined;

  const [targetKind, setTargetKind] = useState<TargetKind>(policy?.target_kind ?? 'records');
  const [appId, setAppId] = useState<number | undefined>(policy?.app_id ?? undefined);
  const [collection, setCollection] = useState(policy?.collection ?? '');
  const [systemTable, setSystemTable] = useState(policy?.system_table ?? '');
  const [dateField, setDateField] = useState(policy?.date_field ?? 'created_at');
  const [retentionDays, setRetentionDays] = useState(
    policy ? String(policy.retention_days) : '365'
  );
  const [action, setAction] = useState<RetentionAction>(policy?.action ?? 'delete');
  const [fields, setFields] = useState<string[]>(policy?.action_config.fields ?? []);
  const [strategy, setStrategy] = useState<AnonymizeStrategy>(
    policy?.action_config.strategy ?? 'redact'
  );
  const [note, setNote] = useState(policy?.note ?? '');
  const [isActive, setIsActive] = useState(policy?.is_active ?? false);
  const [error, setError] = useState('');

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: targetKind === 'records',
  });

  const { data: targets } = useQuery({
    queryKey: ['admin-retention-targets'],
    queryFn: () =>
      api.get<{ data: { systemTargets: string[]; actions: string[] } }>(
        '/api/admin/retention/targets'
      ),
    staleTime: 60_000,
    select: (r) => r.data,
  });

  const { data: collections } = useQuery({
    queryKey: ['admin-record-collections', appId],
    queryFn: () =>
      api.get<{ data: CollectionRow[] }>(`/api/admin/apps/${appId}/records/collections`),
    select: (r) => r.data,
    enabled: targetKind === 'records' && appId !== undefined,
  });

  const { data: schemas } = useQuery({
    queryKey: ['admin-record-schemas', appId],
    queryFn: () => api.get<{ data: SchemaRow[] }>(`/api/admin/apps/${appId}/records/schemas`),
    select: (r) => r.data,
    enabled: targetKind === 'records' && appId !== undefined,
  });

  const schema = schemas?.find((s) => s.collection === collection);
  const dateFields = (schema?.fields ?? []).filter(
    (f) => f.type === 'date' || f.type === 'datetime'
  );
  const schemaFields = schema?.fields ?? [];

  const mutation = useMutation({
    mutationFn: () => {
      const actionConfig =
        action === 'anonymize' ? { fields, strategy } : ({} as Record<string, never>);
      if (isEdit) {
        return api.put(`/api/admin/retention/policies/${policy.id}`, {
          dateField,
          retentionDays: parseInt(retentionDays, 10),
          action,
          actionConfig,
          note: note.trim() ? note.trim() : null,
          isActive,
        });
      }
      return api.post('/api/admin/retention/policies', {
        targetKind,
        ...(targetKind === 'records' ? { appId, collection } : { systemTable }),
        dateField,
        retentionDays: parseInt(retentionDays, 10),
        action,
        actionConfig,
        ...(note.trim() ? { note: note.trim() } : {}),
        isActive,
      });
    },
    onSuccess: () => onSaved(),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const toggleField = (name: string) =>
    setFields((prev) => (prev.includes(name) ? prev.filter((f) => f !== name) : [...prev, name]));

  const inputCls =
    'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
  const labelCls = 'block text-sm font-medium text-content-strong mb-1';

  const days = parseInt(retentionDays, 10);
  const canSave =
    Number.isInteger(days) &&
    days >= 1 &&
    (targetKind === 'records' ? appId !== undefined && collection.trim() : systemTable) &&
    (action !== 'anonymize' || fields.length > 0) &&
    !mutation.isPending;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-surface rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto">
        <h3 className="text-base font-semibold text-content mb-4">
          {isEdit ? t('retention.editTitle') : t('retention.createTitle')}
        </h3>

        <div className="space-y-3">
          <div>
            <label className={labelCls}>{t('retention.targetKindLabel')}</label>
            <select
              value={targetKind}
              onChange={(e) => setTargetKind(e.target.value as TargetKind)}
              disabled={isEdit}
              className={`${inputCls} disabled:opacity-60`}
            >
              <option value="records">{t('retention.targetKind_records')}</option>
              <option value="system">{t('retention.targetKind_system')}</option>
            </select>
          </div>

          {targetKind === 'records' ? (
            <>
              <div>
                <label className={labelCls}>{t('retention.appLabel')}</label>
                <select
                  value={appId ?? ''}
                  onChange={(e) => {
                    setAppId(e.target.value ? parseInt(e.target.value, 10) : undefined);
                    setCollection('');
                  }}
                  disabled={isEdit}
                  className={`${inputCls} disabled:opacity-60`}
                >
                  <option value="">{t('retention.selectApp')}</option>
                  {(apps ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('retention.collectionLabel')}</label>
                <select
                  value={collection}
                  onChange={(e) => {
                    setCollection(e.target.value);
                    setDateField('created_at');
                    setFields([]);
                  }}
                  disabled={isEdit || appId === undefined}
                  className={`${inputCls} disabled:opacity-60`}
                >
                  <option value="">{t('retention.selectCollection')}</option>
                  {(collections ?? []).map((c) => (
                    <option key={c.collection} value={c.collection}>
                      {c.collection} ({c.count})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('retention.dateFieldLabel')}</label>
                <select
                  value={dateField}
                  onChange={(e) => setDateField(e.target.value)}
                  className={inputCls}
                >
                  <option value="created_at">{t('retention.anchor_created')}</option>
                  <option value="updated_at">{t('retention.anchor_updated')}</option>
                  {dateFields.map((f) => (
                    <option key={f.name} value={f.name}>
                      {t('retention.anchor_dataField', { field: f.name })}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-content-faint mt-1">{t('retention.dateFieldHint')}</p>
              </div>
            </>
          ) : (
            <div>
              <label className={labelCls}>{t('retention.systemTableLabel')}</label>
              <select
                value={systemTable}
                onChange={(e) => setSystemTable(e.target.value)}
                disabled={isEdit}
                className={`${inputCls} disabled:opacity-60`}
              >
                <option value="">{t('retention.selectSystemTable')}</option>
                {(targets?.systemTargets ?? []).map((key) => (
                  <option key={key} value={key}>
                    {t(`retention.system_${key}`, { defaultValue: key })}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex gap-3">
            <div className="flex-1">
              <label className={labelCls}>{t('retention.actionLabel')}</label>
              <select
                value={action}
                onChange={(e) => setAction(e.target.value as RetentionAction)}
                className={inputCls}
              >
                <option value="delete">{t('retention.action_delete')}</option>
                {targetKind === 'records' && (
                  <>
                    <option value="archive">{t('retention.action_archive')}</option>
                    <option value="anonymize">{t('retention.action_anonymize')}</option>
                  </>
                )}
              </select>
            </div>
            <div className="w-32">
              <label className={labelCls}>{t('retention.retentionDaysLabel')}</label>
              <input
                type="number"
                min={1}
                value={retentionDays}
                onChange={(e) => setRetentionDays(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          {action === 'anonymize' && (
            <>
              <div>
                <label className={labelCls}>{t('retention.fieldsLabel')}</label>
                {schemaFields.length > 0 ? (
                  <div className="max-h-36 overflow-y-auto border border-edge rounded-lg p-2 space-y-1">
                    {schemaFields.map((f) => (
                      <label
                        key={f.name}
                        className="flex items-center gap-2 text-sm text-content-strong"
                      >
                        <input
                          type="checkbox"
                          checked={fields.includes(f.name)}
                          onChange={() => toggleField(f.name)}
                        />
                        {f.name}
                        <span className="text-xs text-content-faint">{f.type}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={fields.join(', ')}
                    onChange={(e) =>
                      setFields(
                        e.target.value
                          .split(',')
                          .map((f) => f.trim())
                          .filter(Boolean)
                      )
                    }
                    placeholder={t('retention.fieldsPlaceholder')}
                    className={inputCls}
                  />
                )}
                <p className="text-xs text-content-faint mt-1">{t('retention.fieldsHint')}</p>
              </div>
              <div>
                <label className={labelCls}>{t('retention.strategyLabel')}</label>
                <select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as AnonymizeStrategy)}
                  className={inputCls}
                >
                  <option value="redact">{t('retention.strategy_redact')}</option>
                  <option value="null">{t('retention.strategy_null')}</option>
                  <option value="hash">{t('retention.strategy_hash')}</option>
                </select>
              </div>
            </>
          )}

          <div>
            <label className={labelCls}>{t('retention.noteLabel')}</label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder={t('retention.notePlaceholder')}
              className={inputCls}
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-content-strong">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('retention.activeLabel')}
          </label>
          {!isEdit && !isActive && (
            <p className="text-xs text-content-faint">{t('retention.inactiveHint')}</p>
          )}
        </div>

        {error && <p className="mt-3 text-xs text-red-500 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => mutation.mutate()}
            disabled={!canSave}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
