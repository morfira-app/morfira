import { useTranslation } from 'react-i18next';
import type { ReportBlock } from '@morfira/zod-schemas';

import HelpButton from '../help/HelpButton.js';
import { reportBlockFieldRegistry } from './report-block-fields/index.js';

interface Props {
  block: ReportBlock;
  appId: number;
  update: (patch: Record<string, unknown>) => void;
  /** Select another block by id (used by the columns editor to focus a freshly added child). */
  onSelectBlock?: (id: string) => void;
}

/**
 * Right-panel property editor for the selected report block: type caption with help button and the
 * type-specific fields resolved from the report-block-fields registry (one component per block type
 * — kein Typ-Zweig mehr in dieser Datei, Regel 15k).
 */
export default function ReportBlockFields({ block, appId, update, onSelectBlock }: Props) {
  const { t } = useTranslation();
  const TypeFields = reportBlockFieldRegistry[block.type];

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
          {t(`reports.blockType.${block.type}`)}
        </p>
        <HelpButton
          category="report_block"
          typeKey={block.type}
          title={t(`reports.blockType.${block.type}`)}
        />
      </div>
      {TypeFields && (
        <TypeFields
          block={block}
          appId={appId}
          update={update}
          {...(onSelectBlock ? { onSelectBlock } : {})}
        />
      )}
    </div>
  );
}
