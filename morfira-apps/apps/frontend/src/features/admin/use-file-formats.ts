import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api-client.js';
import type { FormatOption } from './records/import-options.js';

/**
 * The file formats of the parser registry (rule 15g) — instance-wide, without app context.
 *
 * The step editors kept their formats until then as a fixed `<option>` pair `csv`/`json`: the
 * third shipped parser (`xlsx`, ADR 0051) was simply not selectable in the flow builder,
 * and its declared settings — sheet, header row, separator — never arrived there. Exactly
 * this “`if (format === 'csv')` in the UI” is what the seam avoids; so the editor asks the
 * registry instead of rebuilding it.
 */
export function useFileFormats() {
  return useQuery({
    queryKey: ['admin-file-formats'],
    queryFn: () => api.get<{ data: FormatOption[] }>('/api/admin/file-formats'),
    select: (res) => res.data,
    staleTime: 5 * 60 * 1000,
  });
}

export type { FormatOption, ParserOption, ParserOptionValue } from './records/import-options.js';
