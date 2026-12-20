import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { noteError } from '../../lib/error-trace.js';

interface Props {
  children: ReactNode;
  /** The element's ref — it turns "something is broken somewhere" into a location. */
  refName?: string;
}

interface State {
  error: Error | null;
}

function ErrorFallback({ error }: { error: Error }) {
  const { t } = useTranslation();
  return (
    <div className="h-full flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 p-3 text-center">
      <span className="text-sm font-medium text-amber-700 dark:text-amber-300">
        {t('element.renderError')}
      </span>
      <span className="text-xs text-amber-600 dark:text-amber-400">{apiErrorLine(error, t)}</span>
    </div>
  );
}

/**
 * Isolates a single element's render: a crash here (e.g. an under-configured
 * element) degrades to an inline message instead of taking down the whole page.
 */
export default class ElementErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error): void {
    // Into the trace instead of just the console (ADR 0141): a render error on an element was
    // so far the only finding that neither ring buffer nor server ever got to see.
    noteError(error, 'Element-Fehlergrenze', this.props.refName);
  }

  render(): ReactNode {
    if (this.state.error) {
      return <ErrorFallback error={this.state.error} />;
    }
    return this.props.children;
  }
}
