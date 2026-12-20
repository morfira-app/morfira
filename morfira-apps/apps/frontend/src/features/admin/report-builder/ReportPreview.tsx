import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PDFViewer } from '@react-pdf/renderer';
import {
  ReportDocument,
  registerReportFonts,
  reportPalette,
  type ReportData,
} from '@morfira/report-renderer';
import fontRegular from '@morfira/report-renderer/fonts/LiberationSans-Regular.ttf?url';
import fontBold from '@morfira/report-renderer/fonts/LiberationSans-Bold.ttf?url';
import fontItalic from '@morfira/report-renderer/fonts/LiberationSans-Italic.ttf?url';
import fontBoldItalic from '@morfira/report-renderer/fonts/LiberationSans-BoldItalic.ttf?url';
import type { Appearance } from '@morfira/builder-shared';
import type { Application } from '@morfira/types';
import type { ReportConfig } from '@morfira/zod-schemas';
import type { ContextTree } from '@morfira/types';

import { api } from '../../../lib/api-client.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

/*
 * The same embedded font as in the server report (ADR 0318) — the preview should wrap like
 * the generated PDF. The browser only loads a face when the preview needs it.
 */
registerReportFonts({
  regular: fontRegular,
  bold: fontBold,
  italic: fontItalic,
  boldItalic: fontBoldItalic,
});

interface PreviewResponse {
  data: { data: ReportData; context: ContextTree };
}

/**
 * Live PDF preview. Table data is resolved server-side (read-only) via the editor preview endpoint;
 * the PDF itself renders in the browser from the **same** `@morfira/report-renderer` document used on
 * the server. Lazy-loaded by the shell (react-pdf is heavy, coding rule 28). Layout/text edits show
 * instantly (local re-render); data refreshes on demand via the refresh button.
 */
export default function ReportPreview({ appId, config }: { appId: number; config: ReportConfig }) {
  const { t } = useTranslation();

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['report-preview-data', appId],
    queryFn: () => api.post<PreviewResponse>(`/api/apps/${appId}/reports/preview-data`, { config }),
    select: (r) => r.data,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  /*
   * The same paper palette as in server rendering (ADR 0096) — otherwise the preview would show something
   * other than the generated PDF, and exactly that is what the report editor already warns about
   * elsewhere: it is an image of the result, not a view of its own.
   */
  const { data: branding } = useQuery({
    queryKey: ['branding'],
    queryFn: () => api.get<{ data: { appearance: Appearance | null } }>('/api/branding'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const palette = useMemo(
    () =>
      reportPalette(
        branding?.appearance ?? undefined,
        apps?.find((a) => a.id === appId)?.meta.theme
      ),
    [branding, apps, appId]
  );

  const locale = data?.context.sys.LOCALE ?? 'de';
  // Region and currency of the instance (ADR 0590) — the same as the server uses for the PDF.
  const { locale: formatLocale, currency } = useFormatLocale();
  // Re-render the document whenever the template or resolved data changes.
  const doc = useMemo(() => {
    if (!data) return null;
    return (
      <ReportDocument
        template={config}
        data={data.data}
        context={data.context}
        locale={locale}
        palette={palette}
        formats={{ locale: formatLocale, currency }}
      />
    );
  }, [config, data, locale, palette, formatLocale, currency]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t('reports.previewTitle')}
        </span>
        <div className="flex-1" />
        <button
          onClick={() => void refetch()}
          disabled={isFetching}
          className="rounded px-2 py-0.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50"
        >
          {isFetching ? t('common.loading') : t('reports.refreshData')}
        </button>
      </div>
      <div className="min-h-0 flex-1 bg-gray-200 dark:bg-gray-900">
        {isLoading && (
          <p className="p-4 text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</p>
        )}
        {isError && (
          <p className="p-4 text-sm text-red-500 dark:text-red-400">{t('reports.previewError')}</p>
        )}
        {doc && (
          <PDFViewer width="100%" height="100%" showToolbar style={{ border: 'none' }}>
            {doc}
          </PDFViewer>
        )}
      </div>
    </div>
  );
}
