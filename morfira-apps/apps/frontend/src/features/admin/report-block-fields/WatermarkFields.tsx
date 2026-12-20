import { useTranslation } from 'react-i18next';

import {
  ColorField,
  Field,
  NumberField,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `watermark` block (diagonal background text). */
export default function WatermarkFields({
  block,
  update,
}: ReportBlockFieldsProps<BlockOf<'watermark'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.text')}>
        <input
          type="text"
          value={asText(block.text)}
          onChange={(e) => update({ text: e.target.value })}
          className={inputCls}
        />
      </Field>
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.fontSize')}
          value={block.fontSize}
          onChange={(v) => update({ fontSize: v })}
          className="w-24"
        />
        <NumberField
          label={t('reports.field.rotate')}
          value={block.rotate}
          onChange={(v) => update({ rotate: v })}
          className="w-24"
        />
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
