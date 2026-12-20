import { Component, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { noteError } from '../../lib/error-trace.js';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

function AppErrorFallback({ error }: { error: Error }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6 dark:bg-gray-900">
      <div
        role="alert"
        className="w-full max-w-lg rounded-lg border border-red-200 bg-white p-5 text-sm shadow dark:border-red-900 dark:bg-gray-800"
      >
        <p className="font-medium text-red-700 dark:text-red-300">{t('viewer.appError')}</p>
        <p className="mt-2 break-words text-gray-600 dark:text-gray-300">
          {apiErrorLine(error, t)}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 rounded bg-blue-600 px-3 py-1.5 text-white transition-colors hover:bg-blue-700"
        >
          {t('viewer.reloadPage')}
        </button>
      </div>
    </div>
  );
}

/**
 * The router's error display (`defaultErrorComponent`). Without it TanStack Router caught an error
 * of a route itself and showed its own English “Something went wrong!” — inside the shell, so the
 * app-wide boundary below never saw it, and the trace stayed empty (Mehrsprachigkeit AP12). Same
 * texts and trace entry as the app-wide fallback; the shell stays standing.
 */
export function RouteErrorFallback({ error }: { error: unknown }) {
  const { t } = useTranslation();
  useEffect(() => {
    noteError(error, 'React-Fehlergrenze (Route)');
  }, [error]);
  return (
    <div
      role="alert"
      className="m-4 rounded-lg border border-red-200 bg-white p-4 text-sm dark:border-red-900 dark:bg-gray-800"
    >
      <p className="font-medium text-red-700 dark:text-red-300">{t('viewer.appError')}</p>
      <p className="mt-2 break-words text-gray-600 dark:text-gray-300">{apiErrorLine(error, t)}</p>
    </div>
  );
}

/**
 * The **app-wide** error boundary (ADR 0141).
 *
 * There was only one per element (`ElementErrorBoundary`). An error outside — in the shell, in a
 * dialog, in an admin form — tore the whole interface down to a white page, and the only trace was
 * a console line nobody saw. This boundary turns that into a message with a way back in **and** an
 * entry in the trace.
 *
 * It does not replace the element boundary: that one degrades **one** element and leaves the page
 * standing; this one catches what nothing else catches any more.
 */
export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error): void {
    noteError(error, 'React-Fehlergrenze (App)');
  }

  render(): ReactNode {
    if (this.state.error) return <AppErrorFallback error={this.state.error} />;
    return this.props.children;
  }
}
