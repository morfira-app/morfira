import { useTranslation } from 'react-i18next';

import KeyValueRowsEditor from './KeyValueRowsEditor.js';
import { ColorField, NumberField, type BlockOf, type ReportBlockFieldsProps } from './shared.js';

/** Fields of the `keyValue` block (row list + presentation). */
export default function KeyValueFields({
  block,
  update,
}: ReportBlockFieldsProps<BlockOf<'keyValue'>>) {
  const { t } = useTranslation();
  return (
    <>
      <KeyValueRowsEditor rows={block.rows} onChange={(rows) => update({ rows })} />
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.labelWidth')}
          value={block.labelWidth}
          onChange={(v) => update({ labelWidth: v })}
          className="flex-1"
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
