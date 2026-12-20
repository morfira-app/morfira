import { useTranslation } from 'react-i18next';

import {
  Checkbox,
  ColorField,
  Field,
  NumberField,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `list` block. The entries are maintained line by line as text. */
export default function ListFields({ block, update }: ReportBlockFieldsProps<BlockOf<'list'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.items')}>
        <textarea
          value={(block.items as unknown[]).map((i) => asText(i)).join('\n')}
          onChange={(e) =>
            update({ items: e.target.value.split('\n').filter((l) => l.trim().length > 0) })
          }
          rows={4}
          placeholder={t('reports.field.itemsHint')}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Checkbox
          label={t('reports.field.ordered')}
          checked={block.ordered}
          onChange={(v) => update({ ordered: v })}
        />
        <NumberField
          label={t('reports.field.fontSize')}
          value={block.fontSize}
          onChange={(v) => update({ fontSize: v })}
          className="w-24"
        />
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
