import { useTranslation } from 'react-i18next';

import {
  AlignField,
  ColorField,
  Field,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `heading` block. */
export default function HeadingFields({
  block,
  update,
}: ReportBlockFieldsProps<BlockOf<'heading'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.content')}>
        <input
          type="text"
          value={asText(block.content)}
          onChange={(e) => update({ content: e.target.value })}
          className={inputCls}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('reports.field.level')} className="w-24">
          <select
            value={block.level}
            onChange={(e) => update({ level: Number(e.target.value) })}
            className={inputCls}
          >
            {[1, 2, 3].map((l) => (
              <option key={l} value={l}>
                H{l}
              </option>
            ))}
          </select>
        </Field>
        <AlignField value={block.align} onChange={(v) => update({ align: v })} />
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
