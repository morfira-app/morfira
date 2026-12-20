import { useTranslation } from 'react-i18next';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Position,
  useInternalNode,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react';

import { chooseJoinSides, type JoinEdgeView } from './sql-canvas-model.js';

/**
 * Line of a join pair in the SQL diagram (ADR 0209).
 *
 * **The line chooses its sides itself:** every column row has a connector on the left and on the
 * right (`l:<col>`/`r:<col>`, `TableNode`). Before, a condition written “the wrong way around”
 * (`x.app_id = a.id`) ran from the right edge of the right box to the left edge of the left one —
 * around the outside of both. Now the edge reads the actual position of both connectors from the
 * node (`internals.handleBounds`, like React Flow's “Floating Edges” pattern) and takes the ones
 * facing each other (`chooseJoinSides`).
 *
 * **Type and direction as in Access:** arrow from the table that all rows come from to the table
 * with the matching rows; FULL both-sided, INNER without a tip. Plus a label (⋈ ⟕ ⟖ ⟗) with the
 * plain text as a tooltip and — if a foreign key backs it — `1`/`∞` at the ends.
 */

export interface JoinEdgeData extends JoinEdgeView {
  [key: string]: unknown;
}

const SYMBOL: Record<JoinEdgeView['type'], string> = {
  inner: '⋈',
  left: '⟕',
  right: '⟖',
  full: '⟗',
  cross: '×',
};

/** Center of a connector in the flow coordinate system — `null` as long as the node is not measured. */
function handleCenter(node: InternalNode | undefined, id: string): { x: number; y: number } | null {
  const bounds = node?.internals.handleBounds;
  const h = [...(bounds?.source ?? []), ...(bounds?.target ?? [])].find((x) => x.id === id);
  if (!node || !h) return null;
  return {
    x: node.internals.positionAbsolute.x + h.x + h.width / 2,
    y: node.internals.positionAbsolute.y + h.y + h.height / 2,
  };
}

export default function JoinEdge({ id, source, target, data, selected }: EdgeProps) {
  const { t } = useTranslation();
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const d = data as JoinEdgeData | undefined;
  if (!d) return null;

  const sl = handleCenter(sourceNode, `l:${d.sourceCol}`);
  const sr = handleCenter(sourceNode, `r:${d.sourceCol}`);
  const tl = handleCenter(targetNode, `l:${d.targetCol}`);
  const tr = handleCenter(targetNode, `r:${d.targetCol}`);
  if (!sl || !sr || !tl || !tr) return null;

  const sides = chooseJoinSides(sl, sr, tl, tr);
  const sp = sides.source === 'right' ? sr : sl;
  const tp = sides.target === 'right' ? tr : tl;
  const [path, labelX, labelY] = getBezierPath({
    sourceX: sp.x,
    sourceY: sp.y,
    sourcePosition: sides.source === 'right' ? Position.Right : Position.Left,
    targetX: tp.x,
    targetY: tp.y,
    targetPosition: sides.target === 'right' ? Position.Right : Position.Left,
  });

  const title =
    d.type === 'left'
      ? t('sql.join.leftText', { all: d.otherRef, matching: d.joinRef })
      : d.type === 'right'
        ? t('sql.join.leftText', { all: d.joinRef, matching: d.otherRef })
        : d.type === 'full'
          ? t('sql.join.fullText', { a: d.otherRef, b: d.joinRef })
          : t('sql.join.innerText');

  // Cardinality a little beside the connector, on the side of the line.
  const offset = (side: 'left' | 'right') => (side === 'right' ? 10 : -10);

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        className={
          selected
            ? '!stroke-blue-600 dark:!stroke-blue-400 ![stroke-width:2px]'
            : '!stroke-gray-500 dark:!stroke-gray-400 ![stroke-width:1.5px]'
        }
        {...(d.arrowAtSource ? { markerStart: 'url(#morfira-join-arrow)' } : {})}
        {...(d.arrowAtTarget ? { markerEnd: 'url(#morfira-join-arrow)' } : {})}
      />
      <EdgeLabelRenderer>
        <div
          data-join-label={d.type}
          title={`${title}\n${t('sql.join.editHint')}`}
          className="nodrag nopan absolute pointer-events-auto rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-1 text-[11px] leading-4 text-gray-700 dark:text-gray-200 shadow-sm"
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          {SYMBOL[d.type]}
        </div>
        {d.cardinality && (
          <>
            <div
              data-cardinality="source"
              title={t('sql.join.cardinalityText')}
              className="absolute text-[11px] font-semibold text-gray-600 dark:text-gray-300"
              style={{
                transform: `translate(-50%, -100%) translate(${sp.x + offset(sides.source)}px, ${sp.y - 2}px)`,
              }}
            >
              {d.cardinality.source}
            </div>
            <div
              data-cardinality="target"
              title={t('sql.join.cardinalityText')}
              className="absolute text-[11px] font-semibold text-gray-600 dark:text-gray-300"
              style={{
                transform: `translate(-50%, -100%) translate(${tp.x + offset(sides.target)}px, ${tp.y - 2}px)`,
              }}
            >
              {d.cardinality.target}
            </div>
          </>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

/**
 * The one arrowhead that all join lines refer to. `auto-start-reverse` turns it around at the
 * start of the line — so it points **into** the table at both ends.
 */
export function JoinArrowDefs() {
  return (
    <svg className="absolute h-0 w-0" aria-hidden="true">
      <defs>
        <marker
          id="morfira-join-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" className="fill-gray-500 dark:fill-gray-400" />
        </marker>
      </defs>
    </svg>
  );
}
