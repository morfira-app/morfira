import { useTranslation } from 'react-i18next';

import {
  ColorField,
  Field,
  asText,
  inputCls,
  type BlockOf,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `callout` block (highlighted box with its own background/border color). */
export default function CalloutFields({
  block,
  update,
}: ReportBlockFieldsProps<BlockOf<'callout'>>) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('reports.field.title')}>
        <input
          type="text"
          value={asText(block.title)}
          onChange={(e) => update({ title: e.target.value })}
          className={inputCls}
        />
      </Field>
      <Field label={t('reports.field.content')}>
        <textarea
          value={asText(block.content)}
          onChange={(e) => update({ content: e.target.value })}
          rows={3}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('reports.field.background')} className="w-20">
          <input
            type="color"
            value={block.background}
            onChange={(e) => update({ background: e.target.value })}
            className="h-9 w-full rounded border border-gray-300 dark:border-gray-600"
          />
        </Field>
        <Field label={t('reports.field.borderColor')} className="w-20">
          <input
            type="color"
            value={block.borderColor}
            onChange={(e) => update({ borderColor: e.target.value })}
            className="h-9 w-full rounded border border-gray-300 dark:border-gray-600"
          />
        </Field>
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
