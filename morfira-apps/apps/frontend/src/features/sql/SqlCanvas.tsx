import { useCallback, useMemo, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useFlowAriaLabels } from '../shared/flow-aria-labels.js';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  ConnectionMode,
  Controls,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { SqlQueryModel } from '@morfira/zod-schemas';

import TableNode, { type TableNodeData } from './TableNode.js';
import JoinEdge, { JoinArrowDefs, type JoinEdgeData } from './JoinEdge.js';
import JoinPropertiesDialog from './JoinPropertiesDialog.js';
import type { SchemaIntrospection } from './use-schema.js';
import {
  modelTables,
  joinEdgeViews,
  selectedColumns,
  addTableToModel,
  removeTableFromModel,
  toggleColumn,
  addJoinCondition,
  removeJoinCondition,
  setLayout,
  autoJoinFromForeignKeys,
  DND_SQL_TABLE_MIME,
  encodeTableDnd,
  decodeTableDnd,
} from './sql-canvas-model.js';
import {
  columnsResolver,
  modelSchemaFor,
  paletteGroups,
  qualifiedKey,
} from './sql-schema-scope.js';

interface Props {
  model: SqlQueryModel;
  onChange: (model: SqlQueryModel) => void;
  schema: SchemaIntrospection;
  /** Full-screen pop-up: grow with the window instead of the fixed `h-80`. */
  tall?: boolean;
  /** Offers FULL in the join-properties dialog only where the dialect has it. */
  supportsFullJoin?: boolean;
  /** Height set by the resizable split (QBE grid below); overrides the default classes. */
  heightPx?: number;
  /** The chosen schema (ADR 0215): its tables without prefix and at the top of the palette. */
  defaultSchema?: string;
}

const NODE_TYPES = { table: TableNode };
// Own join line: chooses its sides itself, shows type, direction and cardinality (ADR 0209).
const EDGE_TYPES = { join: JoinEdge };

/**
 * MS-Access-style diagram pane for the visual SQL builder: drag tables from the schema palette onto
 * the canvas, draw joins by connecting column handles, and toggle SELECT columns via checkboxes. It
 * is a **controlled** React Flow view derived entirely from the `SqlQueryModel` (single source of
 * truth) — node positions persist in the model's presentation-only `layout`. Lives in `features/sql/`
 * (Editor/Viewer-neutral); the React Flow stylesheet import is the documented Tailwind-only exception.
 */
export default function SqlCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function autoPosition(index: number): { x: number; y: number } {
  return { x: 40 + (index % 3) * 230, y: 30 + Math.floor(index / 3) * 220 };
}

function Canvas({
  model,
  onChange,
  schema,
  tall = false,
  supportsFullJoin = true,
  heightPx,
  defaultSchema,
}: Props) {
  const { t } = useTranslation();
  const ariaLabels = useFlowAriaLabels();
  const { screenToFlowPosition } = useReactFlow();
  // Index of the JOIN whose join properties are currently open.
  const [editJoin, setEditJoin] = useState<number | null>(null);

  const tables = useMemo(() => modelTables(model), [model]);
  // Identity-by-schema so a palette entry is "present" only when that exact (schema, table) is added —
  // two same-named tables in different schemas stay independently addable.
  // An unqualified reference means the chosen schema (ADR 0215).
  const presentKeys = useMemo(
    () => new Set(tables.map((tb) => qualifiedKey(tb.schema, tb.table, defaultSchema))),
    [tables, defaultSchema]
  );
  // Dot-free refs of the tables on the canvas — used to keep only drawable join edges.
  const presentRefs = useMemo(() => new Set(tables.map((tb) => tb.ref)), [tables]);

  // Live positions during a drag (controlled nodes only commit to the model's `layout` on drag stop).
  const [livePos, setLivePos] = useState<Record<string, { x: number; y: number }>>({});

  // Columns: qualified exactly this schema, unqualified first the chosen one (ADR 0215).
  const columns = useMemo(() => columnsResolver(schema, defaultSchema), [schema, defaultSchema]);

  const nodes = useMemo<Node[]>(
    () =>
      tables.map((tb, i) => {
        const data: TableNodeData = {
          table: tb.table,
          ...(tb.alias ? { alias: tb.alias } : {}),
          columns: columns(tb.schema, tb.table),
          selected: selectedColumns(model, tb.ref),
          onToggle: (col: string) => onChange(toggleColumn(model, tb.ref, col)),
          onRemove: () => onChange(removeTableFromModel(model, tb.ref)),
        };
        return {
          id: tb.ref,
          type: 'table',
          position: livePos[tb.ref] ?? model.layout?.[tb.ref] ?? autoPosition(i),
          data,
        };
      }),
    [tables, columns, model, onChange, livePos]
  );

  // Foreign keys drive auto-joins (stage 2) and the 1/∞ marks; absent for dialects without FK views.
  const foreignKeys = useMemo(() => schema.foreignKeys ?? [], [schema]);

  const edges = useMemo<Edge[]>(
    () =>
      joinEdgeViews(model, foreignKeys)
        .filter((e) => presentRefs.has(e.sourceRef) && presentRefs.has(e.targetRef))
        .map((e) => {
          const data: JoinEdgeData = { ...e };
          return {
            id: `e:${e.joinIndex}:${e.condIndex}`,
            type: 'join',
            source: e.sourceRef,
            target: e.targetRef,
            // For identity only — which side the line draws is decided by `JoinEdge`.
            sourceHandle: `r:${e.sourceCol}`,
            targetHandle: `l:${e.targetCol}`,
            data,
          };
        }),
    [model, presentRefs, foreignKeys]
  );

  // Track positions live for smooth dragging; removals go straight to the model.
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const moves: Record<string, { x: number; y: number }> = {};
      let next = model;
      let removed = false;
      for (const c of changes) {
        if (c.type === 'position' && c.position) {
          moves[c.id] = c.position;
        } else if (c.type === 'remove') {
          next = removeTableFromModel(next, c.id);
          removed = true;
        }
      }
      if (Object.keys(moves).length > 0) setLivePos((prev) => ({ ...prev, ...moves }));
      if (removed) onChange(next);
    },
    [model, onChange]
  );

  // Persist the final position into the model's presentation-only `layout` once the drag ends.
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => onChange(setLayout(model, node.id, node.position)),
    [model, onChange]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      let next = model;
      let touched = false;
      for (const c of changes) {
        if (c.type === 'remove') {
          const [, ji, ci] = c.id.split(':');
          if (ji !== undefined && ci !== undefined) {
            next = removeJoinCondition(next, Number(ji), Number(ci));
            touched = true;
          }
        }
      }
      if (touched) onChange(next);
    },
    [model, onChange]
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || !conn.sourceHandle || !conn.targetHandle) return;
      // Connectors are called `l:<column>`/`r:<column>` — the side does not matter for the condition.
      const sourceCol = conn.sourceHandle.replace(/^[lr]:/, '');
      const targetCol = conn.targetHandle.replace(/^[lr]:/, '');
      onChange(addJoinCondition(model, conn.source, sourceCol, conn.target, targetCol));
    },
    [model, onChange]
  );

  const addTable = useCallback(
    (table: string, tableSchema?: string, position?: { x: number; y: number }) => {
      if (presentKeys.has(qualifiedKey(tableSchema, table, defaultSchema))) return; // already there
      const oldRefs = new Set(modelTables(model).map((t) => t.ref));
      // From the chosen schema without prefix (the app's search path), from foreign ones qualified.
      let next = addTableToModel(model, table, modelSchemaFor(tableSchema, defaultSchema));
      // The new table's ref may have been aliased on a name collision — find it to auto-join + place.
      const added = modelTables(next).find((t) => !oldRefs.has(t.ref));
      if (added) {
        next = autoJoinFromForeignKeys(next, added.ref, foreignKeys);
        if (position) next = setLayout(next, added.ref, position);
      }
      onChange(next);
    },
    [model, onChange, presentKeys, foreignKeys, defaultSchema]
  );

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const payload = decodeTableDnd(event.dataTransfer.getData(DND_SQL_TABLE_MIME));
      if (!payload) return;
      addTable(
        payload.table,
        payload.schema,
        screenToFlowPosition({ x: event.clientX, y: event.clientY })
      );
    },
    [addTable, screenToFlowPosition]
  );

  // Palette grouped by schema, the chosen one at the top; filter over table and schema names.
  const [paletteFilter, setPaletteFilter] = useState('');
  const groups = useMemo(
    () => paletteGroups(schema, defaultSchema, paletteFilter),
    [schema, defaultSchema, paletteFilter]
  );
  // Group headers only if the source has more than one schema (a single-schema source stays plain).
  const showGroups = useMemo(
    () => new Set(schema.tables.map((tb) => tb.schema)).size > 1,
    [schema]
  );

  // An entry of the palette — table or saved query (ADR 0219), both usable the same way.
  const paletteEntry = (tableSchema: string, name: string) => {
    const present = presentKeys.has(`${tableSchema}.${name}`);
    return (
      <button
        key={`${tableSchema}.${name}`}
        type="button"
        draggable={!present}
        disabled={present}
        onDragStart={(e) => {
          e.dataTransfer.setData(
            DND_SQL_TABLE_MIME,
            encodeTableDnd({ table: name, schema: tableSchema })
          );
          e.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => addTable(name, tableSchema)}
        title={present ? t('sql.canvas.alreadyAdded') : t('sql.canvas.addTableHint')}
        className={`flex w-full items-baseline gap-1.5 px-2 py-1 text-xs transition-colors ${
          present
            ? 'text-gray-300 dark:text-gray-600 cursor-default'
            : 'text-gray-700 dark:text-gray-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-grab active:cursor-grabbing'
        }`}
      >
        <span className="truncate">{name}</span>
      </button>
    );
  };

  return (
    <div
      className={`flex ${heightPx ? '' : tall ? 'h-[55vh]' : 'h-80'} border border-gray-200 dark:border-gray-700 rounded overflow-hidden`}
      {...(heightPx ? { style: { height: heightPx } } : {})}
    >
      {/* Palette */}
      <div className="w-40 shrink-0 border-r border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 overflow-y-auto">
        <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 sticky top-0 bg-gray-50 dark:bg-gray-900">
          {t('sql.canvas.tables')}
        </div>
        {showGroups && (
          <div className="px-2 pb-1.5 sticky top-7 bg-gray-50 dark:bg-gray-900">
            <input
              type="search"
              value={paletteFilter}
              onChange={(e) => setPaletteFilter(e.target.value)}
              placeholder={t('sql.canvas.filter')}
              aria-label={t('sql.canvas.filter')}
              className="w-full px-1.5 py-0.5 text-[11px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </div>
        )}
        {groups.length === 0 && (
          <p className="px-2 py-1 text-[11px] text-gray-400 dark:text-gray-500">
            {t('sql.canvas.noTables')}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.schema} data-testid={`palette-schema-${group.schema}`}>
            {showGroups && (
              <div
                className={`px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                  group.own
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-gray-400 dark:text-gray-500'
                }`}
                title={group.own ? t('sql.canvas.ownSchemaHint') : undefined}
              >
                {group.schema}
                {group.own ? ` · ${t('sql.canvas.ownSchema')}` : ''}
              </div>
            )}
            {group.tables.map((name) => paletteEntry(group.schema, name))}
            {group.queries.length > 0 && (
              <div
                data-testid={`palette-queries-${group.schema}`}
                className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-600 dark:text-violet-400"
                title={t('sql.canvas.queriesHint')}
              >
                {t('sql.canvas.queries')}
              </div>
            )}
            {group.queries.map((name) => paletteEntry(group.schema, name))}
          </div>
        ))}
      </div>

      {/* Diagram */}
      <div
        className="flex-1 min-w-0"
        onDrop={onDrop}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
      >
        <JoinArrowDefs />
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          connectionMode={ConnectionMode.Loose}
          onEdgeDoubleClick={(_, edge) => {
            const ji = Number(edge.id.split(':')[1]);
            if (Number.isInteger(ji)) setEditJoin(ji);
          }}
          onNodesChange={onNodesChange}
          onNodeDragStop={onNodeDragStop}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          deleteKeyCode={['Backspace', 'Delete']}
          fitView
          fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
          ariaLabelConfig={ariaLabels}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {editJoin !== null && (
        <JoinPropertiesDialog
          model={model}
          joinIndex={editJoin}
          columnsOf={(ref) => {
            const tb = tables.find((x) => x.ref === ref);
            return tb ? columns(tb.schema, tb.table) : [];
          }}
          supportsFullJoin={supportsFullJoin}
          onApply={(next) => {
            onChange(next);
            setEditJoin(null);
          }}
          onClose={() => setEditJoin(null)}
        />
      )}
    </div>
  );
}
