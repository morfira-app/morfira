import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiClientError } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import { useErrorLine } from '../../../lib/use-error-line.js';
import { useAkzent } from '../akzent.js';

interface PdfPreviewConfig {
  reportId?: number;
  autoLoad?: boolean;
  showDownload?: boolean;
  downloadFilename?: string;
  downloadLabel?: string;
  height?: string;
  maxHeight?: string;
}

interface Artifact {
  filename: string;
  mimeType: string;
  base64: string;
}

/**
 * Inline PDF preview of an `application_report` template. Renders the PDF on the server via
 * `POST /api/apps/:appId/reports/:reportId/render` (RBAC viewer, read-only data sources) and shows
 * it as a data URL in the browser. Pass-through parameters of the page (inputs, URL params, flow) travel into
 * the context, so that the preview reacts reactively to user selection (debounced re-render).
 */
export default function PdfPreviewElement({ element, appId }: ElementProps) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const fehlerZeile = useErrorLine();
  const config = element.config as unknown as PdfPreviewConfig;
  const ctx = usePageContext();
  // Every page value change bumps the version; the debounced effect below depends on it. Until
  // 2026-12 the version was read but not used, so the preview never followed changed inputs.
  const pageValuesVersion = usePageValuesVersion();

  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const autoLoad = config.autoLoad !== false;

  const fetchPdf = useCallback(async () => {
    if (!config.reportId) return;
    const tree = ctx.getTree();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post<{ data: { artifact: Artifact } }>(
        `/api/apps/${appId}/reports/${config.reportId}/render`,
        {
          params: tree.params,
          elements: tree.page.elements,
          flow: tree.flow,
        }
      );
      const a = res.data.artifact;
      setDataUrl(`data:${a.mimeType};base64,${a.base64}`);
      setLoaded(true);
    } catch (err) {
      setError(err instanceof ApiClientError ? fehlerZeile(err) : String(err));
    } finally {
      setLoading(false);
    }
  }, [appId, config.reportId, ctx, fehlerZeile]);

  // Auto-load on mount and (debounced) whenever page values change.
  useEffect(() => {
    if (!autoLoad || !config.reportId) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void fetchPdf(), loaded ? 400 : 0);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchPdf, autoLoad, pageValuesVersion]);

  const download = () => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = config.downloadFilename || 'dokument.pdf';
    link.click();
  };

  if (!config.reportId) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
        {t('element.pdfPreview.noTemplate')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 h-full">
      <div className="flex items-center gap-2">
        {!autoLoad && (
          <button
            onClick={() => void fetchPdf()}
            disabled={loading}
            className={`px-3 py-1 text-xs rounded disabled:opacity-50 transition-colors ${akzent('knopf')}`}
          >
            {loading ? t('element.pdfPreview.loading') : t('element.pdfPreview.load')}
          </button>
        )}
        {config.showDownload !== false && dataUrl && (
          <button
            onClick={download}
            className="px-3 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
          >
            {config.downloadLabel || t('element.pdfPreview.download')}
          </button>
        )}
        {loading && dataUrl && (
          <span className="text-xs text-gray-400 dark:text-gray-500">
            {t('element.pdfPreview.loading')}
          </span>
        )}
      </div>

      {error ? (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 rounded-lg p-3">
          {error}
        </div>
      ) : dataUrl ? (
        <iframe
          title={element.ref_name || 'pdf-preview'}
          src={dataUrl}
          className="w-full flex-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
          style={{ height: config.height || '600px', maxHeight: config.maxHeight }}
        />
      ) : (
        <div
          className="flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700"
          style={{ height: config.height || '600px' }}
        >
          {loading ? t('element.pdfPreview.loading') : t('element.pdfPreview.empty')}
        </div>
      )}
    </div>
  );
}
