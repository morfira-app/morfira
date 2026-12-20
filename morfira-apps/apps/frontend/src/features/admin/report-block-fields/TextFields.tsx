import { useTranslation } from 'react-i18next';

import {
  AlignField,
  Checkbox,
  ColorField,
  Field,
  NumberField,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `text` block. */
export default function TextFields({ block, update }: ReportBlockFieldsProps<BlockOf<'text'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.content')}>
        <textarea
          value={asText(block.content)}
          onChange={(e) => update({ content: e.target.value })}
          rows={3}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.fontSize')}
          value={block.fontSize}
          onChange={(v) => update({ fontSize: v })}
          className="w-24"
        />
        <AlignField value={block.align} onChange={(v) => update({ align: v })} />
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
      <div className="flex gap-4">
        <Checkbox
          label={t('reports.field.bold')}
          checked={block.bold}
          onChange={(v) => update({ bold: v })}
        />
        <Checkbox
          label={t('reports.field.italic')}
          checked={block.italic}
          onChange={(v) => update({ italic: v })}
        />
      </div>
    </>
  );
}
