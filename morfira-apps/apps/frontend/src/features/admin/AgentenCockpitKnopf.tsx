import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useConfirm } from '../shared/ConfirmProvider.js';

interface Vorschlag {
  title: string;
  slug: string;
  existing: Array<{ id: number; slug: string; title: string }>;
}

interface AgentenCockpitKnopfProps {
  appId: number;
  /** The new page — the caller opens it in the editor and refreshes its list. */
  onCreated: (pageId: number) => void;
}

/**
 * Creates the agent cockpit as a page of this app (ADR 0594): figures, the overview of the agents,
 * runs per day and the latest runs — built from ordinary elements, so the builder changes it
 * afterwards like any page. If the app already has a page with the overview, it asks first:
 * a second cockpit is rarely what someone wants.
 */
export default function AgentenCockpitKnopf({ appId, onCreated }: AgentenCockpitKnopfProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [arbeitet, setArbeitet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const anlegen = async () => {
    setArbeitet(true);
    setFehler(null);
    try {
      const url = `/api/admin/apps/${appId}/agenten-cockpit-seite`;
      const { data: vorschlag } = await api.get<{ data: Vorschlag }>(url);
      const vorhanden = vorschlag.existing[0];
      if (vorhanden) {
        const ja = await confirm({
          title: t('agentOverview.cockpitVorhandenTitel'),
          text: t('agentOverview.cockpitVorhandenText', { titel: vorhanden.title }),
          confirmLabel: t('agentOverview.cockpitNochEine'),
          tone: 'neutral',
        });
        if (!ja) return;
      }
      const { data: seite } = await api.post<{ data: { id: number; slug: string } }>(url, {});
      onCreated(seite.id);
    } catch (err) {
      setFehler(apiErrorLine(err, t));
    } finally {
      setArbeitet(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      {fehler && (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {fehler}
        </span>
      )}
      <button
        type="button"
        data-testid="agenten-cockpit-anlegen"
        title={t('agentOverview.cockpitAnlegenTitel')}
        disabled={arbeitet}
        onClick={() => void anlegen()}
        className="px-4 py-2 text-sm rounded-lg border border-edge text-content hover:bg-surface-muted transition-colors disabled:opacity-50"
      >
        {t('agentOverview.cockpitAnlegen')}
      </button>
    </span>
  );
}
