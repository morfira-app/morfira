import { useCallback, useState } from 'react';

/**
 * Collapsed pages or sections (ADR 0524) — remembered per person in this browser, like the
 * sidebar. Without storage (private window) it applies only to this session.
 */
export function useCollapsed(
  key: string
): [
  ReadonlySet<string>,
  (id: string, zu: boolean) => void,
  (ids: readonly string[]) => void,
  (ids: readonly string[]) => void,
] {
  const [zu, setZu] = useState<ReadonlySet<string>>(() => {
    try {
      const roh = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown;
      return new Set(
        Array.isArray(roh) ? roh.filter((x): x is string => typeof x === 'string') : []
      );
    } catch {
      return new Set();
    }
  });
  const merke = useCallback(
    (neu: ReadonlySet<string>) => {
      try {
        window.localStorage.setItem(key, JSON.stringify([...neu]));
      } catch {
        /* without storage: only for this session */
      }
    },
    [key]
  );
  const setze = useCallback(
    (id: string, zuklappen: boolean) =>
      setZu((alt) => {
        if (alt.has(id) === zuklappen) return alt;
        const neu = new Set(alt);
        if (zuklappen) neu.add(id);
        else neu.delete(id);
        merke(neu);
        return neu;
      }),
    [merke]
  );
  // Open several at once — the way to a chosen section.
  const oeffne = useCallback(
    (ids: readonly string[]) =>
      setZu((alt) => {
        if (!ids.some((id) => alt.has(id))) return alt;
        const neu = new Set([...alt].filter((x) => !ids.includes(x)));
        merke(neu);
        return neu;
      }),
    [merke]
  );
  // Exactly these closed, all others open — “Alle zuklappen” (collapse all) (all) and “Alle aufklappen” (expand all) (none), E3.
  const nurDiese = useCallback(
    (ids: readonly string[]) =>
      setZu(() => {
        const neu = new Set(ids);
        merke(neu);
        return neu;
      }),
    [merke]
  );
  return [zu, setze, oeffne, nurDiese];
}
