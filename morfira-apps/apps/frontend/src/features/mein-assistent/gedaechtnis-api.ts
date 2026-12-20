import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api-client.js';

export interface GedaechtnisEintrag {
  id: string;
  content: string;
  kind: string;
  /** `proposed`: a proposal of the assistant — it applies only once the person accepts it. */
  status?: 'confirmed' | 'proposed';
  herkunft: 'run' | 'person' | 'migrated';
  quelle: string | null;
  faden: { id: number; titel: string } | null;
  beleg: string | null;
  /** For a condensation proposal the entries it replaces (ADR 0555) — missing on an older server. */
  ersetzt?: string[];
  erstelltAm: string | null;
  geaendertAm: string | null;
}

export interface AgentenEintrag {
  id: string;
  agent: string;
  agentEntfernt: boolean;
  kind: string;
  content: string;
  erstelltAm: string | null;
}

export interface GedaechtnisStand {
  verfuegbar: boolean;
  eigene: GedaechtnisEintrag[];
  agenten: AgentenEintrag[];
  /** How many entries fit in — missing on an older server. */
  grenze?: number | null;
}

export const GEDAECHTNIS_KEY = ['mein-gedaechtnis'] as const;
export const PFAD = '/api/assistent/gedaechtnis';

export const gedaechtnisApi = {
  lesen: () => api.get<{ data: GedaechtnisStand }>(PFAD).then((r) => r.data),
  ergaenzen: (content: string) => api.post(PFAD, { content }),
  aendern: (id: string, content: string) =>
    api.put(`${PFAD}/${encodeURIComponent(id)}`, { content }),
  bestaetigen: (id: string) => api.post(`${PFAD}/${encodeURIComponent(id)}/bestaetigen`, {}),
  loeschen: (id: string) => api.delete(`${PFAD}/${encodeURIComponent(id)}`),
  loescheAgentenEintrag: (id: string) => api.delete(`${PFAD}/agenten/${encodeURIComponent(id)}`),
  vergessen: (umfang: 'eigene' | 'agenten' | 'faden', fadenId?: number) =>
    api.post(`${PFAD}/vergessen`, { umfang, ...(fadenId !== undefined ? { fadenId } : {}) }),
};

/** The query for the tab — without Core it does not exist. */
export function useGedaechtnis() {
  return useQuery({ queryKey: GEDAECHTNIS_KEY, queryFn: gedaechtnisApi.lesen, retry: false });
}
