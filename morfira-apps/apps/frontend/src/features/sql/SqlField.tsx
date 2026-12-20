import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Extension } from '@codemirror/state';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import SqlEditor from './SqlEditor.js';
import SqlBuilder, { emptyQueryModel } from './SqlBuilder.js';
import SqlDesignGate from './SqlDesignGate.js';
import { buildSql, isBuildable } from './build-sql.js';
import { builderDialect, connectorTypeToDialect, type SqlDialectId } from './dialect.js';
import { useDesignModel } from './use-design-model.js';
import { useSchema, toCodeMirrorSchema } from './use-schema.js';

export type SqlFieldMode = 'text' | 'visual';

interface Props {
  appId: number;
  /** The SQL string — single source for execution. */
  value: string;
  onChange: (query: string) => void;
  /** Connector type drives the dialect; undefined = local pool (postgres). */
  connectorType?: SqlDialectId;
  /** Connector id for schema introspection; undefined = local pool. */
  connectorId?: number;
  /** Optional persisted builder model (sql-builder element); otherwise kept in local state. */
  model?: SqlQueryModel;
  onModelChange?: (model: SqlQueryModel) => void;
  /** Extra CodeMirror extensions (e.g. the page editor's token completion). */
  extraExtensions?: Extension[];
  height?: string;
  /** When false, only the textual editor is shown (no visual builder) — e.g. for non-SELECT steps. */
  allowVisual?: boolean;
  /** Full-screen pop-up: the diagram pane grows with the window instead of a fixed height. */
  tall?: boolean;
  /**
   * Controlled mode (the pop-up drives it through its tabs). Without it the field shows its own
   * Text/Graphical toggle (“Text / Grafisch”).
   */
  mode?: SqlFieldMode;
  onModeChange?: (mode: SqlFieldMode) => void;
  /**
   * The chosen schema (ADR 0215): its tables apply without prefix — in the completion and
   * in the draft; all others stand qualified. Without a value as before.
   */
  defaultSchema?: string;
  /** Action queries in the draft (query type selectable) — only in the `write` step (ADR 0220). */
  actions?: boolean;
}

/**
 * Shared SQL input field with mode toggle “Text / Grafisch” (Text / Graphical). **The text is the
 * truth** (ADR 0206): on switching to the draft it is read (`useDesignModel`); the `SqlBuilder`
 * shows the read query and writes `buildSql(model)` back only on a change. What cannot be
 * represented locks the draft with a reason (`SqlDesignGate`). Reused in the page editor
 * (data source), in admin SQL fields and in the runtime elements — no import from
 * `page-editor` (editor/viewer isolation).
 */
export default function SqlField({
  appId,
  value,
  onChange,
  connectorType,
  connectorId,
  model,
  onModelChange,
  extraExtensions,
  height,
  allowVisual = true,
  tall = false,
  mode: controlledMode,
  onModeChange,
  defaultSchema,
  actions = false,
}: Props) {
  const { t } = useTranslation();
  const [ownMode, setOwnMode] = useState<SqlFieldMode>('text');
  const mode = controlledMode ?? ownMode;
  const setMode = (next: SqlFieldMode) => {
    if (controlledMode === undefined) setOwnMode(next);
    onModeChange?.(next);
  };
  const [localModel, setLocalModel] = useState<SqlQueryModel>(model ?? emptyQueryModel());
  const activeModel = model ?? localModel;
  // Fallback without a parser: overwriting only after confirmation (phase 1, B5).
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);

  // Fetch the schema for both modes: text autocomplete and the visual builder's suggestions.
  const { data: schema } = useSchema(appId, connectorId);
  const cmSchema = useMemo(
    () => toCodeMirrorSchema(schema, defaultSchema, t('sql.queries.section')),
    [schema, defaultSchema, t]
  );
  const cmDialect = connectorTypeToDialect(connectorType);
  const bDialect = builderDialect(connectorType);

  const applyModel = (next: SqlQueryModel) => {
    if (model === undefined) setLocalModel(next);
    onModelChange?.(next);
  };
  const handleModelChange = (next: SqlQueryModel) => {
    applyModel(next);
    if (isBuildable(next)) onChange(buildSql(next, bDialect));
  };

  const activeMode = allowVisual ? mode : 'text';
  const design = useDesignModel({
    active: activeMode === 'visual',
    value,
    dialect: connectorType,
    model: activeModel,
    onModel: applyModel,
    actions,
  });

  const handleTextChange = (next: string) => {
    setOverwriteConfirmed(false);
    onChange(next);
  };

  return (
    <div className="space-y-2">
      {allowVisual && controlledMode === undefined && (
        <div className="flex items-center gap-1">
          <ModeBtn active={mode === 'text'} onClick={() => setMode('text')}>
            {t('sql.mode.text')}
          </ModeBtn>
          <ModeBtn active={mode === 'visual'} onClick={() => setMode('visual')}>
            {t('sql.mode.visual')}
          </ModeBtn>
        </div>
      )}

      {activeMode === 'text' ? (
        <SqlEditor
          value={value}
          onChange={handleTextChange}
          dialect={cmDialect}
          schema={cmSchema}
          {...(defaultSchema ? { defaultSchema } : {})}
          {...(extraExtensions ? { extraExtensions } : {})}
          {...(height ? { height } : {})}
        />
      ) : (
        <SqlDesignGate
          state={design}
          overwriteConfirmed={overwriteConfirmed}
          onConfirmOverwrite={() => setOverwriteConfirmed(true)}
          onBackToText={() => setMode('text')}
        >
          <SqlBuilder
            model={activeModel}
            onChange={handleModelChange}
            dialect={bDialect}
            tall={tall}
            actions={actions}
            {...(schema ? { schema } : {})}
            {...(defaultSchema ? { defaultSchema } : {})}
          />
        </SqlDesignGate>
      )}
    </div>
  );
}

function ModeBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 text-xs rounded transition-colors ${
        active
          ? 'bg-blue-600 text-white'
          : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
      }`}
    >
      {children}
    </button>
  );
}
