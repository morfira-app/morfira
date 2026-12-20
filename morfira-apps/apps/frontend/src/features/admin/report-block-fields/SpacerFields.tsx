import { useTranslation } from 'react-i18next';

import { NumberField, type BlockOf, type ReportBlockFieldsProps } from './shared.js';

/** Fields of the `spacer` block (only the height of the empty space). */
export default function SpacerFields({ block, update }: ReportBlockFieldsProps<BlockOf<'spacer'>>) {
  const { t } = useTranslation();
  return (
    <NumberField
      label={t('reports.field.height')}
      value={block.height}
      onChange={(v) => update({ height: v })}
      className="w-32"
    />
  );
}
