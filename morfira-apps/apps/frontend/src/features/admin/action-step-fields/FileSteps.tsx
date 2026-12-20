import { useTranslation } from 'react-i18next';

import ImportOptionFields from '../records/ImportOptionFields.js';
import { defaultOptionValues } from '../records/import-options.js';
import { useFileFormats } from '../use-file-formats.js';
import { Field, Hint, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Shared fields of the file steps `parse_file`/`html_extract`/`import_file`/`save_resource`
 * (backend: `steps-files.ts`): rows from a file, rows from a page, bytes into a
 * collection, an artifact out as a resource.
 *
 * The format selection comes from the **registry** (`useFileFormats`), not from a fixed
 * pair of `<option>`s: otherwise the third shipped parser is missing from the list, and the settings
 * it declares never reach the step (rule 15g).
 */
export default function FileSteps({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data: formats = [] } = useFileFormats();
  const activeFormat = formats.find((f) => f.format === step.format);

  /** Changing the format resets the settings to the defaults of the **new** format. */
  const changeFormat = (format: string) => {
    const next = formats.find((f) => f.format === format);
    update({ format, formatOptions: defaultOptionValues(next) });
  };

  const formatField = (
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
  );

  const optionFields = activeFormat ? (
    <ImportOptionFields
      format={activeFormat}
      values={step.formatOptions}
      onChange={(key, value) => update({ formatOptions: { ...step.formatOptions, [key]: value } })}
    />
  ) : null;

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
        <Hint>{t('actions.step.htmlExtractHint')}</Hint>
      </>
    );
  }

  if (step.type === 'parse_file') {
    return (
      <>
        <div className="flex gap-2">
          {formatField}
          <Field label={t('actions.step.sourceKey')} className="flex-1">
            <input
              type="text"
              value={step.sourceKey}
              onChange={(e) => update({ sourceKey: e.target.value })}
              placeholder="fileText"
              className={monoCls}
            />
          </Field>
        </div>
        <div className="flex gap-2">
          <Field label={t('actions.step.resourceIdOptional')} className="flex-1">
            <input
              type="text"
              value={step.resourceId}
              onChange={(e) => update({ resourceId: e.target.value })}
              placeholder="${vars.resourceId}"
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
        {optionFields}
        <Hint>{t('actions.step.parseFileHint')}</Hint>
      </>
    );
  }

  if (step.type === 'save_resource') {
    return (
      <>
        <div className="flex gap-2">
          <Field label={t('actions.step.filename')} className="flex-1">
            <input
              type="text"
              value={step.filename}
              onChange={(e) => update({ filename: e.target.value })}
              placeholder="export.pdf"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.artifactIndex')} className="w-32">
            <input
              type="number"
              value={step.artifactIndex}
              onChange={(e) => update({ artifactIndex: e.target.value })}
              placeholder={t('actions.step.artifactIndexLast')}
              className={monoCls}
            />
          </Field>
        </div>
        <Field label={t('actions.step.saveResourceSourceKey')}>
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="erechnung.reportFile"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKeyOptional')}>
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="resource"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.retainYears')}>
          <input
            type="number"
            min={1}
            max={30}
            value={step.retainYears}
            onChange={(e) => update({ retainYears: e.target.value })}
            placeholder={t('actions.step.retainYearsNone')}
            className={monoCls}
          />
        </Field>
        <Hint>{t('actions.step.saveResourceHint')}</Hint>
        <Hint>{t('actions.step.retainYearsHint')}</Hint>
      </>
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
        {formatField}
      </div>
      <div className="flex gap-2">
        <Field label={t('actions.step.sourceKey')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="fileText"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.keyField')} className="flex-1">
          <input
            type="text"
            value={step.keyField}
            onChange={(e) => update({ keyField: e.target.value })}
            placeholder="id"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.resultKeyOptional')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          placeholder="imported"
          className={monoCls}
        />
      </Field>
      {optionFields}
      <Hint>{t('actions.step.importFileHint')}</Hint>
    </>
  );
}
