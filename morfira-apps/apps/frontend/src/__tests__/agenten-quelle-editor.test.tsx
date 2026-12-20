import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataSource } from '@morfira/types';

/**
 * The settings of the two agent sources in the data source editor (ADR 0593): each kind shows its
 * own fields, a default is stored as "not set" (so the server's default applies and the saved
 * source stays small), and both languages carry every text the component asks for.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { default: AgentSourceFields } = await import('../features/page-editor/AgentSourceFields.js');
const { default: de } = await import('../locales/de.json');
const { default: en } = await import('../locales/en.json');

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function zeige(ds: DataSource, onPatch = vi.fn()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(AgentSourceFields, { ds, onPatch })));
  return onPatch;
}

const feld = <T extends HTMLElement>(id: string) => host!.querySelector<T>(`[data-testid="${id}"]`);

function setze(id: string, wert: string) {
  const el = feld<HTMLSelectElement | HTMLInputElement>(id)!;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, wert);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('AgentSourceFields', () => {
  it('runs: scope, agent, days, status and limit — no view', () => {
    zeige({ type: 'agent-runs' });
    for (const id of ['scope', 'name', 'days', 'status', 'limit']) {
      expect(feld(`ds-agent-${id}`)).not.toBeNull();
    }
    expect(feld('ds-agent-view')).toBeNull();
    expect(feld<HTMLSelectElement>('ds-agent-scope')!.value).toBe('app');
  });

  it('metrics: scope, view, agent and days — no status, no limit', () => {
    zeige({ type: 'agent-metrics', metricsView: 'timeline' });
    expect(feld<HTMLSelectElement>('ds-agent-view')!.value).toBe('timeline');
    expect(feld('ds-agent-status')).toBeNull();
    expect(feld('ds-agent-limit')).toBeNull();
  });

  it('stores a default as "not set"', () => {
    const onPatch = zeige({ type: 'agent-metrics', agentScope: 'all', metricsView: 'tools' });
    setze('ds-agent-scope', 'app');
    expect(onPatch).toHaveBeenLastCalledWith({ agentScope: undefined });
    setze('ds-agent-view', 'agents');
    expect(onPatch).toHaveBeenLastCalledWith({ metricsView: undefined });
    setze('ds-agent-scope', 'all');
    expect(onPatch).toHaveBeenLastCalledWith({ agentScope: 'all' });
  });

  it('passes on agent, days and status', () => {
    const onPatch = zeige({ type: 'agent-runs' });
    setze('ds-agent-name', 'mahnwesen');
    expect(onPatch).toHaveBeenLastCalledWith({ agent: 'mahnwesen' });
    setze('ds-agent-days', '7');
    expect(onPatch).toHaveBeenLastCalledWith({ days: 7 });
    setze('ds-agent-status', 'error');
    expect(onPatch).toHaveBeenLastCalledWith({ runStatus: 'error' });
    setze('ds-agent-status', '');
    expect(onPatch).toHaveBeenLastCalledWith({ runStatus: undefined });
  });

  it('every text it asks for exists in German and English', () => {
    const schluessel = [
      'typeAgentRuns',
      'typeAgentMetrics',
      'agentRunsHint',
      'agentMetricsHint',
      'agentScope',
      'agentScopeApp',
      'agentScopeAll',
      'agentView',
      'agentName',
      'agentNamePlaceholder',
      'agentDays',
      'agentStatus',
      'agentStatusAny',
      'agentRunsColumns',
      'agentMetricsColumns',
      'limit',
    ];
    for (const sprache of [de, en]) {
      const ds = (sprache as { editor: { dataSource: Record<string, unknown> } }).editor.dataSource;
      for (const k of schluessel) expect(typeof ds[k], k).toBe('string');
      expect(Object.keys(ds['agentViews'] as object)).toEqual([
        'agents',
        'totals',
        'timeline',
        'tools',
      ]);
      expect(Object.keys(ds['agentStatuses'] as object)).toEqual(['ok', 'error', 'cancelled']);
    }
  });
});
