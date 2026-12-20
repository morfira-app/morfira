import { useTranslation } from 'react-i18next';

import {
  ColorField,
  Field,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `kpi` block (label + value template). */
export default function KpiFields({ block, update }: ReportBlockFieldsProps<BlockOf<'kpi'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.label')}>
        <input
          type="text"
          value={asText(block.label)}
          onChange={(e) => update({ label: e.target.value })}
          className={inputCls}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('reports.field.value')} className="flex-1">
          <input
            type="text"
            value={block.value}
            onChange={(e) => update({ value: e.target.value })}
            placeholder="${vars.total}"
            className={`${inputCls} font-mono`}
          />
        </Field>
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
