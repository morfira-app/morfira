import { useTranslation } from 'react-i18next';

import {
  AlignField,
  Field,
  NumberField,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `signature` block (signature line with label). */
export default function SignatureFields({
  block,
  update,
}: ReportBlockFieldsProps<BlockOf<'signature'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.label')}>
        <input
          type="text"
          value={asText(block.label)}
          onChange={(e) => update({ label: e.target.value })}
          placeholder={t('reports.field.signatureHint')}
          className={inputCls}
        />
      </Field>
      <div className="flex gap-2">
        <AlignField value={block.align} onChange={(v) => update({ align: v })} />
        <NumberField
          label={t('reports.field.width')}
          value={block.width}
          onChange={(v) => update({ width: v })}
          className="flex-1"
        />
      </div>
    </>
  );
}
