import { useTranslation } from 'react-i18next';

import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Shared fields of the record store steps `upsert_record`/`delete_record`/`query_records`
 * (backend: `steps-records.ts`) — one component, three registry entries.
 */
export default function RecordSteps({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();

  if (step.type === 'delete_record') {
    return (
      <div className="flex gap-2">
        <Field label={t('actions.step.collection')} className="flex-1">
          <input
            type="text"
            value={step.collection}
            onChange={(e) => update({ collection: e.target.value })}
            placeholder="contacts"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.recordKey')} className="flex-1">
          <input
            type="text"
            value={step.recordKey}
            onChange={(e) => update({ recordKey: e.target.value })}
            placeholder="${params.id}"
            className={monoCls}
          />
        </Field>
      </div>
    );
  }

  if (step.type === 'query_records') {
    return (
      <div className="flex gap-2">
        <Field label={t('actions.step.collection')} className="flex-1">
          <input
            type="text"
            value={step.collection}
            onChange={(e) => update({ collection: e.target.value })}
            placeholder="contacts"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="rows"
            className={monoCls}
          />
        </Field>
      </div>
    );
  }

  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.collection')} className="flex-1">
          <input
            type="text"
            value={step.collection}
            onChange={(e) => update({ collection: e.target.value })}
            placeholder="contacts"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.recordKeyOptional')} className="flex-1">
          <input
            type="text"
            value={step.recordKey}
            onChange={(e) => update({ recordKey: e.target.value })}
            placeholder="${params.id}"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.dataMap')}>
        <textarea
          value={step.dataMap}
          onChange={(e) => update({ dataMap: e.target.value })}
          rows={4}
          placeholder={'{\n  "name": "${params.name}",\n  "email": "${params.email}"\n}'}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('actions.step.resultKeyOptional')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          placeholder="newKey"
          className={monoCls}
        />
      </Field>
      <Hint>{t('actions.step.recordHint')}</Hint>
    </>
  );
}
