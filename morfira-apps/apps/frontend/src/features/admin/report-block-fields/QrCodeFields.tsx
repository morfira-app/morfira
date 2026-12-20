import { useTranslation } from 'react-i18next';

import {
  AlignField,
  ColorField,
  Field,
  NumberField,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `qrcode` block. */
export default function QrCodeFields({ block, update }: ReportBlockFieldsProps<BlockOf<'qrcode'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.value')}>
        <input
          type="text"
          value={block.value}
          onChange={(e) => update({ value: e.target.value })}
          placeholder="https://… / ${vars.url}"
          className={`${inputCls} font-mono`}
        />
      </Field>
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.size')}
          value={block.size}
          onChange={(v) => update({ size: v })}
          className="flex-1"
        />
        <AlignField value={block.align} onChange={(v) => update({ align: v })} />
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
