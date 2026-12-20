import { useTranslation } from 'react-i18next';

import ImportOptionFields from '../records/ImportOptionFields.js';
import { defaultOptionValues } from '../records/import-options.js';
import { useFileFormats } from '../use-file-formats.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/**
 * Fields of the row-delivering source steps: `parse_file` (file → rows) and `html_extract`
 * (page → rows). Neither writes anything.
 *
 * The target app is **not** a required field here, unlike with the document steps — it belongs to the
 * resource, not to the variable. Whoever reads from `${vars.*}` needs no app; the field therefore appears
 * next to the resource ID it belongs to.
 */
export default function FileSteps({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const { data: formats = [] } = useFileFormats();
  const activeFormat = formats.find((f) => f.format === step.format);

  const changeFormat = (format: string) => {
    const next = formats.find((f) => f.format === format);
    update({ format, formatOptions: defaultOptionValues(next) });
  };

  if (step.type === 'html_extract') {
    return (
      <>
        <div className="flex gap-2">
          <Field label={t('actions.step.sourceKey')} className="flex-1">
            <input
              type="text"
              value={step.sourceKey}
              onChange={(e) => update({ sourceKey: e.target.value })}
              placeholder="antwort.body"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.rowSelector')} className="flex-1">
            <input
              type="text"
              value={step.rowSelector}
              onChange={(e) => update({ rowSelector: e.target.value })}
              placeholder="table tbody tr"
              className={monoCls}
            />
          </Field>
        </div>
        <Field label={t('actions.step.fieldSelectors')}>
          <textarea
            value={step.fieldSelectors}
            onChange={(e) => update({ fieldSelectors: e.target.value })}
            rows={4}
            placeholder={'{ "titel": "td.name", "link": "td.name a@href" }'}
            className={`${monoCls} resize-y`}
          />
        </Field>
        <div className="flex gap-2">
          <Field label={t('actions.step.baseUrl')} className="flex-1">
            <input
              type="text"
              value={step.baseUrl}
              onChange={(e) => update({ baseUrl: e.target.value })}
              placeholder="${vars.seiteUrl}"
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
        <p className="text-xs text-gray-400 dark:text-gray-500">
          {t('actions.step.htmlExtractHint')}
        </p>
      </>
    );
  }

  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.format')} className="w-32">
          <select
            value={step.format}
            onChange={(e) => changeFormat(e.target.value)}
            className={inputCls}
          >
            {formats.map((f) => (
              <option key={f.format} value={f.format}>
                {f.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.sourceKey')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="${vars.doc}"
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
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetAppOptional')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('workflows.step.selectApp')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.resourceIdOptional')} className="flex-1">
          <input
            type="text"
            value={step.resourceId}
            onChange={(e) => update({ resourceId: e.target.value })}
            placeholder="${vars.resourceId}"
            className={monoCls}
          />
        </Field>
      </div>
      {activeFormat && (
        <ImportOptionFields
          format={activeFormat}
          values={step.formatOptions}
          onChange={(key, value) =>
            update({ formatOptions: { ...step.formatOptions, [key]: value } })
          }
        />
      )}
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.parseFileHint')}</p>
    </>
  );
}
