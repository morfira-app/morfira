import type { ContextTree } from '@morfira/types';
import type { ReportBlock, ReportConfig } from '@morfira/zod-schemas';

import { resolveStr } from './blocks/shared.js';

/**
 * The image addresses of a template, tokens substituted — per image block with a non-empty address, also
 * in `columns` (ADR 0170).
 *
 * Here and not in the backend, so that the address is resolved **exactly the way** the block used to
 * resolve it itself (`$i18n` + tokens with the report's context). The backend loads what comes
 * out here, and hands the renderer only checked bytes.
 */
export function reportImageSources(
  template: Pick<ReportConfig, 'blocks'>,
  ctx: ContextTree,
  locale: string
): Array<{ id: string; src: string }> {
  const out: Array<{ id: string; src: string }> = [];
  const walk = (blocks: readonly ReportBlock[]): void => {
    for (const block of blocks) {
      if (block.type === 'image') {
        const src = resolveStr(block.src, ctx, locale).trim();
        if (src) out.push({ id: block.id, src });
      } else if (block.type === 'columns') {
        for (const col of block.columns) walk(col as ReportBlock[]);
      }
    }
  };
  walk(template.blocks);
  return out;
}
