import { Handle, Position, type NodeProps } from '@xyflow/react';

import { stepIcon } from './step-icons.js';
import { formatDuration } from './run-overlay.js';

/**
 * Custom React Flow node for a step. Reads the editable step from `node.data.editable`:
 * `condition`/`ai_condition` expose two labelled source handles (`true`/`false`), `approval`,
 * `user_interaction` and `council` their own pair; `switch` exposes one source handle per case +
 * a `default` handle (R3); every other step a single `out` handle.
 * The `start` node is rendered by `StartNode`.
 */
interface StepNodeData {
  editable?: { type?: string; name?: string; cases?: string; dueHours?: string };
  typeLabel: string;
  /** Test run overlay (ADR 0055): result of the last test run for this node. */
  run?: { status: string; durationMs: number | null; error: string | null } | null;
  [key: string]: unknown;
}

/** Border per test run status (overlay wins over the normal border, never over the selection). */
function runRing(status: string): string {
  if (status === 'success') return 'border-green-500 ring-2 ring-green-200 dark:ring-green-900';
  if (status === 'error') return 'border-red-500 ring-2 ring-red-200 dark:ring-red-900';
  if (status === 'skipped') return 'border-gray-300 dark:border-gray-600 opacity-60';
  return 'border-amber-500 ring-2 ring-amber-200 dark:ring-amber-900'; // pending/waiting
}

const handleCls = '!h-2.5 !w-2.5 !bg-gray-400';

/** Parse the editable `switch` cases (stored as JSON text) into the list of source handle ids. */
function switchHandles(casesJson: string | undefined): string[] {
  if (!casesJson?.trim()) return ['default'];
  try {
    const cases = JSON.parse(casesJson) as Array<{ handle?: string }>;
    const handles = cases.map((c) => c.handle).filter((h): h is string => !!h);
    return [...handles, 'default'];
  } catch {
    return ['default'];
  }
}

export default function StepNode({ data, selected }: NodeProps) {
  const d = data as StepNodeData;
  const stepType = d.editable?.type ?? '';
  const name = d.editable?.name ?? '';
  const isCondition = stepType === 'condition' || stepType === 'ai_condition';
  const isApproval = stepType === 'approval';
  const isInteraction = stepType === 'user_interaction';
  const isSwitch = stepType === 'switch';
  const isCouncil = stepType === 'council';
  const isAgent = stepType === 'agent';
  const handles = isSwitch ? switchHandles(d.editable?.cases) : [];
  // Two-way nodes share the dual-handle markup; only the handle ids + glyphs differ per type.
  const leftHandleId = isApproval
    ? 'approved'
    : isInteraction
      ? 'released'
      : isCouncil
        ? 'consensus'
        : isAgent
          ? 'done'
          : 'true';
  const rightHandleId = isCondition
    ? 'false'
    : isCouncil
      ? 'dissent'
      : isAgent
        ? 'pending'
        : 'rejected';
  const leftGlyph = isApproval ? '👍' : isInteraction ? '✅' : isCouncil ? '🤝' : '✓';
  const rightGlyph = isApproval
    ? '👎'
    : isInteraction
      ? '↩️'
      : isCouncil
        ? '⚖️'
        : isAgent
          ? '⏳'
          : '✕';

  const hasOverdue = (isApproval || isInteraction) && Number(d.editable?.dueHours) > 0;
  const run = d.run ?? null;
  return (
    <div
      className={[
        'relative rounded-lg border bg-white dark:bg-gray-800 px-3 py-2 shadow-sm min-w-[150px]',
        selected
          ? 'border-blue-500 ring-2 ring-blue-200'
          : run
            ? runRing(run.status)
            : 'border-gray-300 dark:border-gray-600',
      ].join(' ')}
      title={run?.error ?? undefined}
    >
      {run && (
        <span
          className={[
            'absolute -top-2 right-1 rounded px-1 text-[9px] font-medium leading-4',
            run.status === 'success'
              ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
              : run.status === 'error'
                ? 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
          ].join(' ')}
        >
          {run.status === 'success' && run.durationMs !== null
            ? formatDuration(run.durationMs)
            : run.status}
        </span>
      )}
      <Handle type="target" position={Position.Top} className={handleCls} />
      <div className="flex items-center gap-2">
        <span className="text-base leading-none">{stepIcon(stepType)}</span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-gray-800 dark:text-gray-100">
            {name || d.typeLabel}
          </p>
          <p className="truncate text-[11px] text-gray-400 dark:text-gray-500">{d.typeLabel}</p>
        </div>
      </div>

      {isCondition || isApproval || isInteraction || isCouncil || isAgent ? (
        <>
          <Handle
            type="source"
            id={leftHandleId}
            position={Position.Bottom}
            style={{ left: '30%' }}
            className="!h-2.5 !w-2.5 !bg-green-500"
          />
          <Handle
            type="source"
            id={rightHandleId}
            position={Position.Bottom}
            style={{ left: '70%' }}
            className="!h-2.5 !w-2.5 !bg-red-500"
          />
          <div className="mt-1 flex justify-between px-1 text-[10px] text-gray-400 dark:text-gray-500">
            <span>{leftGlyph}</span>
            {hasOverdue && <span>⏰</span>}
            <span>{rightGlyph}</span>
          </div>
          {/* Escalation after the deadline expires (ADR 0417) — only with a deadline on the wait point. */}
          {hasOverdue && (
            <Handle
              type="source"
              id="overdue"
              position={Position.Bottom}
              style={{ left: '50%' }}
              className="!h-2.5 !w-2.5 !bg-orange-500"
            />
          )}
        </>
      ) : isSwitch ? (
        <>
          {handles.map((h, i) => (
            <Handle
              key={h}
              type="source"
              id={h}
              position={Position.Bottom}
              style={{ left: `${((i + 1) / (handles.length + 1)) * 100}%` }}
              className="!h-2.5 !w-2.5 !bg-amber-500"
            />
          ))}
          <div className="mt-1 flex flex-wrap gap-1 px-1 text-[9px] text-gray-400 dark:text-gray-500">
            {handles.map((h) => (
              <span key={h} className="truncate">
                {h}
              </span>
            ))}
          </div>
        </>
      ) : (
        <Handle type="source" id="out" position={Position.Bottom} className={handleCls} />
      )}
    </div>
  );
}

export function StartNode() {
  return (
    <div className="rounded-full border border-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shadow-sm">
      {stepIcon('start')} Start
      <Handle
        type="source"
        id="out"
        position={Position.Bottom}
        className="!h-2.5 !w-2.5 !bg-emerald-500"
      />
    </div>
  );
}
