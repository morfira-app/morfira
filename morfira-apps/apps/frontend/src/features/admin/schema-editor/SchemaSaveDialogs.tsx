import DependentQueriesDialog from '../records/DependentQueriesDialog.js';
import SchemaImpactDialog from './SchemaImpactDialog.js';
import type { SchemaEditor } from './use-schema-editor.js';

/**
 * The two confirmations when saving a data model (ADR 0212/0219): first “what does this do to
 * the existing data?”, then, if applicable, “what becomes of the queries that depend on it?”. Belongs to
 * `useSchemaEditor` and looks the same at every place where editing happens (ADR 0264).
 */
export default function SchemaSaveDialogs({ flow }: { flow: SchemaEditor['saveFlow'] }) {
  return (
    <>
      {flow.impact !== null && (
        <SchemaImpactDialog
          impact={flow.impact}
          isSaving={flow.saving}
          onConfirm={flow.confirmImpact}
          onCancel={flow.cancelImpact}
        />
      )}
      {flow.deps !== null && (
        <DependentQueriesDialog
          deps={flow.deps}
          pending={flow.saving}
          onCancel={flow.cancelDeps}
          onChoose={flow.chooseDeps}
        />
      )}
    </>
  );
}
