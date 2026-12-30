import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BuilderProblem, FlowProblemConfig } from '@morfira/builder-shared';
import { api } from '../../lib/api-client.js';
import { useDebounced } from '../../lib/use-debounced.js';

const NONE: BuilderProblem[] = [];

/** The authored SQL of a draft as the server checks it; steps on an external connector stay out. */
function authoredSql(config: FlowProblemConfig | null): Array<Record<string, unknown>> {
  const nodes = (config?.nodes ?? []) as unknown as Array<Record<string, unknown>>;
  return nodes
    .filter(
      (n) =>
        (n['type'] === 'query' || n['type'] === 'write') &&
        typeof n['query'] === 'string' &&
        n['query'].trim() !== '' &&
        !n['connectorId']
    )
    .map(({ id, type, name, query, allRows }) => ({
      id,
      type,
      query,
      ...(name ? { name } : {}),
      ...(allRows === true ? { allRows } : {}),
    }));
}

/**
 * What the database says about the SQL of the open draft (ADR 0641) — the one finding of the problems
 * panel that the browser cannot work out itself. The database reads the statements without running
 * them; asked is after a pause in typing, and the last answer stays until the next one is there.
 */
export function useActionSqlProblems(
  appId: number,
  config: FlowProblemConfig | null
): BuilderProblem[] {
  const nodes = useDebounced(
    useMemo(() => JSON.stringify(authoredSql(config)), [config]),
    600
  );
  const { data } = useQuery({
    queryKey: ['action-sql', appId, nodes],
    queryFn: () =>
      api.post<{ data: BuilderProblem[] }>(`/api/admin/apps/${appId}/actions/check-sql`, {
        nodes: JSON.parse(nodes) as unknown,
      }),
    enabled: nodes !== '[]',
    placeholderData: keepPreviousData,
    // A table changed elsewhere must not keep an old verdict alive.
    staleTime: 30_000,
  });
  return nodes === '[]' ? NONE : (data?.data ?? NONE);
}
