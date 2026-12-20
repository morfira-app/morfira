import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useTranslation } from 'react-i18next';
import { useFlowAriaLabels } from '../../shared/flow-aria-labels.js';

import StepNode, { StartNode } from './StepNode.js';
import type { RunOverlay } from './run-overlay.js';
import HelpButton from '../../help/HelpButton.js';
import { localId } from '../../../lib/local-id.js';
import { stepIcon } from './step-icons.js';
import {
  PALETTE_GRID_CLASS,
  PALETTE_STRIP_CLASS,
  PALETTE_TILE_CLASS,
  PALETTE_TILE_TONE,
  PaletteTileContent,
} from '../../builder-shell/palette.js';
import { CATEGORY_TABS } from './step-categories.js';
import type { EdgeHandle, FlowValue } from './node-adapter.js';

/**
 * Node-based flow editor (React Flow). Uses React Flow's own `useNodesState`/`useEdgesState` store
 * (so internal node measurement stays intact — newly added nodes render correctly); the editor is
 * **seeded once** from `seed` (remount via a `key` prop to re-seed when a loaded entity arrives) and
 * reports the serialized graph back through `onChange` for the parent to save. Generic over the
 * editor-local step type `E`; Action-/Workflow-builders inject the palette + `renderProperties`.
 * The React Flow stylesheet import is a deliberate exception to the Tailwind-only rule (canvas layer).
 */
interface PaletteItem {
  type: string;
  label: string;
  /** Optional category id (see `step-categories.ts`); when present the palette shows sub-tabs. */
  category?: string;
}

interface FlowEditorProps<E extends { type: string; name: string }> {
  /** Initial graph (seed only — the editor owns its state afterwards). */
  seed: FlowValue<E>;
  /** Latest serialized graph, emitted on every meaningful change (for save + dirty tracking). */
  onChange: (value: FlowValue<E>) => void;
  palette: PaletteItem[];
  typeLabel: (type: string) => string;
  emptyEditable: (type: string) => E;
  renderProperties: (editable: E, update: (patch: Partial<E>) => void) => ReactNode;
  /** Entity-level settings shown in the properties panel while no step node is selected. */
  renderGeneral?: ReactNode;
  /** Help category for the “?” button next to the step type in the properties panel. */
  helpCategory?: 'action_step' | 'workflow_step';
  /**
   * External selection request (e.g. a jump from the problems panel): selects the node with
   * this ID; `nonce` allows jumping to the same node repeatedly.
   */
  selectRequest?: { id: string; nonce: number } | null;
  /** Test run overlay (ADR 0055): result per node ID; null clears the overlay. */
  runOverlay?: RunOverlay | null;
}

interface StepData<E> {
  editable: E;
  typeLabel: string;
  [key: string]: unknown;
}

const NODE_TYPES = { step: StepNode, start: StartNode };
const DND_MIME = 'application/morfira-step';

export default function FlowEditor<E extends { type: string; name: string }>(
  props: FlowEditorProps<E>
) {
  return (
    <ReactFlowProvider>
      <FlowCanvas {...props} />
    </ReactFlowProvider>
  );
}

function edgeLabel(handle: EdgeHandle): string | undefined {
  if (handle === 'true') return '✓';
  if (handle === 'false') return '✕';
  // A `switch` case handle (anything but the linear `out`) is labelled with its name.
  return handle === 'out' ? undefined : handle;
}

function seedToRf<E extends { type: string; name: string }>(
  seed: FlowValue<E>,
  typeLabel: (type: string) => string
): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = seed.nodes.map((n) =>
    n.kind === 'start' || n.editable === null
      ? { id: n.id, type: 'start', position: n.position, data: {}, deletable: false }
      : {
          id: n.id,
          type: 'step',
          position: n.position,
          data: {
            editable: n.editable,
            typeLabel: typeLabel(n.editable.type),
          } satisfies StepData<E>,
        }
  );
  const edges: Edge[] = seed.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    ...(edgeLabel(e.sourceHandle) ? { label: edgeLabel(e.sourceHandle) } : {}),
  }));
  return { nodes, edges };
}

function serialize<E extends { type: string; name: string }>(
  nodes: Node[],
  edges: Edge[]
): FlowValue<E> {
  return {
    nodes: nodes.map((n) =>
      n.type === 'start'
        ? { id: n.id, kind: 'start', position: n.position, editable: null }
        : {
            id: n.id,
            kind: 'step',
            position: n.position,
            editable: (n.data as StepData<E>).editable,
          }
    ),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: (e.sourceHandle as EdgeHandle) ?? 'out',
    })),
  };
}

function FlowCanvas<E extends { type: string; name: string }>({
  seed,
  onChange,
  palette,
  typeLabel,
  emptyEditable,
  renderProperties,
  renderGeneral,
  helpCategory,
  selectRequest,
  runOverlay,
}: FlowEditorProps<E>) {
  const { t } = useTranslation();
  const ariaLabels = useFlowAriaLabels();
  const { screenToFlowPosition } = useReactFlow();

  // Seed React Flow's store exactly once (this component is remounted via `key` to re-seed).
  const initial = useMemo(() => seedToRf(seed, typeLabel), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [paletteSearch, setPaletteSearch] = useState('');

  // External selection (problems panel “Anzeigen” (show)): select the node; nonce allows repetition.
  useEffect(() => {
    if (selectRequest) setSelectedId(selectRequest.id);
  }, [selectRequest]);

  // Mix the test run overlay (ADR 0055) into the node data; null takes it out again.
  useEffect(() => {
    setNodes((ns) =>
      ns.map((n) => ({ ...n, data: { ...n.data, run: runOverlay?.[n.id] ?? null } }))
    );
  }, [runOverlay, setNodes]);

  // Show category sub-tabs only when the injected palette carries categories (page-builder style).
  const hasCategories = palette.some((p) => p.category);
  const byCategory =
    hasCategories && activeCategory !== 'all'
      ? palette.filter((p) => p.category === activeCategory)
      : palette;
  // Palette search (with 35+ step types scrolling gets expensive) — label or type, combined with tabs.
  const q = paletteSearch.trim().toLowerCase();
  const visiblePalette = q
    ? byCategory.filter(
        (p) => p.label.toLowerCase().includes(q) || p.type.toLowerCase().includes(q)
      )
    : byCategory;

  // Emit the serialized graph upward — but only when it actually changes (skips React Flow's
  // measurement/selection churn and the initial seed), so the parent's dirty flag stays accurate.
  const lastSent = useRef(JSON.stringify(serialize<E>(initial.nodes, initial.edges)));
  useEffect(() => {
    const value = serialize<E>(nodes, edges);
    const str = JSON.stringify(value);
    if (str !== lastSent.current) {
      lastSent.current = str;
      onChange(value);
    }
  }, [nodes, edges, onChange]);

  const onConnect = useCallback(
    (conn: Connection) => {
      const handle = (conn.sourceHandle as EdgeHandle) ?? 'out';
      setEdges((eds) =>
        addEdge(
          {
            ...conn,
            id: localId(),
            ...(edgeLabel(handle) ? { label: edgeLabel(handle) } : {}),
          },
          eds
        )
      );
    },
    [setEdges]
  );

  const addNode = useCallback(
    (type: string, position: { x: number; y: number }) => {
      const id = localId();
      const data: StepData<E> = { editable: emptyEditable(type), typeLabel: typeLabel(type) };
      setNodes((nds) => nds.concat({ id, type: 'step', position, data }));
      setSelectedId(id);
    },
    [emptyEditable, typeLabel, setNodes]
  );

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData(DND_MIME);
      if (!type) return;
      addNode(type, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    },
    [screenToFlowPosition, addNode]
  );

  // Fallback position for click-to-add: stacked below the lowest existing node.
  const nextPosition = () => {
    const maxY = nodes.reduce((m, n) => Math.max(m, n.position.y), 0);
    return { x: 150, y: maxY + 90 };
  };

  const updateSelected = useCallback(
    (patch: Partial<E>) => {
      setNodes((nds) =>
        nds.map((n) =>
          n.id === selectedId
            ? {
                ...n,
                data: {
                  ...(n.data as StepData<E>),
                  editable: { ...(n.data as StepData<E>).editable, ...patch },
                },
              }
            : n
        )
      );
    },
    [selectedId, setNodes]
  );

  const selected = nodes.find((n) => n.id === selectedId && n.type === 'step') ?? null;

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col">
        <div
          className="flex-1 min-h-0"
          onDrop={onDrop}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
            deleteKeyCode={['Backspace', 'Delete']}
            fitView
            fitViewOptions={{ maxZoom: 1, padding: 0.3 }}
            proOptions={{ hideAttribution: true }}
            ariaLabelConfig={ariaLabels}
          >
            <Background />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>

        {/* Palette (bottom) — harmonized with the page builder / report palettes */}
        <div className={PALETTE_STRIP_CLASS}>
          <div className="shrink-0 px-3 py-1.5 border-b border-gray-100 dark:border-gray-700 space-y-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {t('flowBuilder.paletteTitle')}
            </h3>
            <input
              value={paletteSearch}
              onChange={(e) => setPaletteSearch(e.target.value)}
              placeholder={t('editor.toolbox.search')}
              className="w-full px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            {hasCategories && (
              <div className="flex flex-wrap gap-1">
                {CATEGORY_TABS.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setActiveCategory(cat.id)}
                    className={[
                      'px-2 py-0.5 text-xs rounded-full border transition-colors',
                      activeCategory === cat.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-gray-400',
                    ].join(' ')}
                  >
                    {t(cat.labelKey)}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2">
            <div className={PALETTE_GRID_CLASS}>
              {visiblePalette.map((item) => (
                <div
                  key={item.type}
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DND_MIME, item.type);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onClick={() => addNode(item.type, nextPosition())}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') addNode(item.type, nextPosition());
                  }}
                  title={t('flowBuilder.addHint')}
                  className={`${PALETTE_TILE_CLASS} ${PALETTE_TILE_TONE}`}
                >
                  <PaletteTileContent icon={stepIcon(item.type)} label={item.label} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Properties (right) */}
      <div className="w-72 shrink-0 border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-y-auto">
        <div className="flex items-center justify-between gap-1.5 px-4 pt-3 pb-1">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
            {selected
              ? typeLabel((selected.data as StepData<E>).editable.type)
              : t('flowBuilder.propertiesTitle')}
          </h3>
          {selected && helpCategory && (
            <HelpButton
              category={helpCategory}
              typeKey={(selected.data as StepData<E>).editable.type}
              title={typeLabel((selected.data as StepData<E>).editable.type)}
            />
          )}
        </div>
        {selected ? (
          <div key={selected.id} className="p-4 pt-1">
            {renderProperties((selected.data as StepData<E>).editable, updateSelected)}
          </div>
        ) : renderGeneral !== undefined ? (
          <div className="p-4 pt-1">{renderGeneral}</div>
        ) : (
          <p className="px-4 py-6 text-sm text-gray-400 dark:text-gray-500">
            {t('flowBuilder.selectStep')}
          </p>
        )}
      </div>
    </div>
  );
}
