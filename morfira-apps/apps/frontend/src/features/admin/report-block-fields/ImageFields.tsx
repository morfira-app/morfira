import { useTranslation } from 'react-i18next';

import {
  AlignField,
  Field,
  NumberField,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `image` block. Width/height are optional — empty means “natürliche Größe” (natural size). */
export default function ImageFields({ block, update }: ReportBlockFieldsProps<BlockOf<'image'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.src')}>
        <input
          type="text"
          value={block.src}
          onChange={(e) => update({ src: e.target.value })}
          placeholder="https://… / ${vars.logoUrl}"
          className={`${inputCls} font-mono`}
        />
      </Field>
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.width')}
          value={block.width}
          onChange={(v) => update({ width: v })}
          optional
          className="flex-1"
        />
        <NumberField
          label={t('reports.field.height')}
          value={block.height}
          onChange={(v) => update({ height: v })}
          optional
          className="flex-1"
        />
        <AlignField value={block.align} onChange={(v) => update({ align: v })} />
      </div>
    </>
  );
}
