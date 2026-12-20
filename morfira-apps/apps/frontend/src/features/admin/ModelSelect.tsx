import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { verbindungsName } from './connections/verbindungs-name.js';

export type AiModelOption = {
  /** Full identifier incl. connection (`@openrouter/anthropic/claude-sonnet-4`). */
  id: string;
  kind?: 'model' | 'setup';
  /** Display name of the connection the model comes from. */
  connection?: string;
  connectionSlug?: string;
};

/** Only the model part of an identifier — the connection name is already in the group heading. */
function modelLabel(id: string): string {
  if (!id.startsWith('@')) return id;
  const slash = id.indexOf('/');
  return slash < 0 ? id : id.slice(slash + 1);
}

/**
 * The provider of a model behind an aggregating connection (`@openrouter/anthropic/claude-…` →
 * `anthropic`); `~anthropic/…` is OpenRouter's pointer to the respective newest model and
 * belongs to the same provider. `null` if the identifier carries no provider.
 */
export function modelProvider(id: string): string | null {
  const teile = modelLabel(id).split('/');
  return teile.length >= 2 ? teile[0]!.replace(/^~/, '') : null;
}

/**
 * From this many models on, a connection is grouped by provider. OpenRouter delivers about 420 in
 * one list, without order (demo finding L3, ADR 0391); a connection with a handful stays
 * as it is.
 */
const NACH_ANBIETER_AB = 30;

/**
 * Shared options list for model dropdowns. Grouped **by connection** (migration 108): since
 * several backends run side by side, “which model” is only half the information — the same
 * model can be reachable via OpenRouter and via a local gateway, on very different
 * terms.
 *
 * **An assistant is not a model** (ADR 0462). Core's setups —
 * model, knowledge and tools put together — travel like a model name (`@core/wissen-fragen`)
 * and differ only via `kind` (from the gateway's `owned_by`, `openai-compatible.ts`). They
 * therefore sit in a **separate** group “Assistenten (Core)” after all models, never among the
 * models of a connection. If several connections carry assistants, each group adds the name of the
 * connection.
 */
export function ModelOptionGroups({ models }: { models: AiModelOption[] }) {
  const { t } = useTranslation();
  const byConnection = new Map<string, AiModelOption[]>();
  const assistentenJe = new Map<string, AiModelOption[]>();
  for (const m of models) {
    // The built-in env connection by its name in the person's language (Mehrsprachigkeit AP12).
    const key = verbindungsName(t, m.connection ?? '');
    const ziel = m.kind === 'setup' ? assistentenJe : byConnection;
    const list = ziel.get(key);
    if (list) list.push(m);
    else ziel.set(key, [m]);
  }
  const assistentenTitel = (connection: string) =>
    assistentenJe.size > 1 && connection
      ? `${t('ai.setupsGroup')} · ${connection}`
      : t('ai.setupsGroup');

  return (
    <>
      {[...byConnection.entries()].map(([connection, plain]) => {
        const suffix = (group: string) => (connection ? `${connection} · ${group}` : group);
        // A large aggregating connection: one group per provider, alphabetical; within it the
        // connection's order is kept (for OpenRouter: newest first). Groups cannot be nested in a
        // <select> — so each carries the connection name.
        if (plain.length >= NACH_ANBIETER_AB) {
          const byProvider = new Map<string, AiModelOption[]>();
          for (const m of plain) {
            const key = modelProvider(m.id) ?? '';
            byProvider.set(key, [...(byProvider.get(key) ?? []), m]);
          }
          return (
            <Fragment key={connection || 'default'}>
              {[...byProvider.entries()]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([provider, models]) => (
                  <optgroup key={provider} label={suffix(provider || t('ai.modelsGroup'))}>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {modelLabel(m.id)}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </Fragment>
          );
        }
        return (
          <optgroup key={connection || 'default'} label={connection || t('ai.modelsGroup')}>
            {plain.map((m) => (
              <option key={m.id} value={m.id}>
                {modelLabel(m.id)}
              </option>
            ))}
          </optgroup>
        );
      })}
      {[...assistentenJe.entries()].map(([connection, setups]) => (
        <optgroup
          key={`assistenten:${connection}`}
          label={assistentenTitel(connection)}
          data-testid="modell-gruppe-assistenten"
        >
          {setups.map((m) => (
            <option key={m.id} value={m.id}>
              {modelLabel(m.id)}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

const ZULETZT_KEY = 'morfira-ai-models-recent';
const ZULETZT_MAX = 5;

/** The most recently chosen models of this browser, newest first. */
function leseZuletzt(): string[] {
  try {
    const roh: unknown = JSON.parse(localStorage.getItem(ZULETZT_KEY) ?? '[]');
    return Array.isArray(roh) ? roh.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function merkeZuletzt(liste: string[], value: string): string[] {
  const neu = [value, ...liste.filter((v) => v !== value)].slice(0, ZULETZT_MAX);
  try {
    localStorage.setItem(ZULETZT_KEY, JSON.stringify(neu));
  } catch {
    // localStorage can be blocked (private mode) — then there is simply no “zuletzt” (recent) group.
  }
  return neu;
}

/**
 * Model dropdown for AI functions (ai_* steps, ai-chat element …): lists the models of the
 * visible LLM connections (`/api/admin/ai/models`). Empty value = the instance's default model —
 * no hard wiring. With `appId` only what the app may use: own connections, the
 * default AI and granted models of global connections (ADR 0223); `purpose="builder"` is the
 * selection of the build agent, which needs no grant.
 */
export function ModelSelect({
  value,
  onChange,
  id,
  appId,
  purpose,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  /** With appId, app-owned LLM connections (migration 108) count toward the selection too. */
  appId?: number;
  purpose?: 'builder';
}) {
  const { t } = useTranslation();
  const query = new URLSearchParams({
    ...(appId ? { appId: String(appId) } : {}),
    ...(purpose ? { purpose } : {}),
  }).toString();
  const { data: models } = useQuery({
    queryKey: ['ai-models', appId ?? null, purpose ?? 'app'],
    queryFn: () =>
      api.get<{ data: AiModelOption[] }>(`/api/admin/ai/models${query ? `?${query}` : ''}`),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  // A stored value that the selection does not (or no longer) offer — not granted, a token or
  // a removed connection — stays visible, instead of silently looking like “Standard”.
  const fremd = value !== '' && models !== undefined && !models.some((m) => m.id === value);
  // Whoever looks for their model among a good 400 looks for it only once (demo finding L3): the most recently chosen
  // ones are on top — only those that this selection also offers.
  const [zuletzt, setZuletzt] = useState(leseZuletzt);
  const zuletztAngeboten = zuletzt.filter((v) => models?.some((m) => m.id === v));
  return (
    <select
      id={id}
      data-testid="ai-step-model"
      value={value}
      onChange={(e) => {
        if (e.target.value) setZuletzt(merkeZuletzt(zuletzt, e.target.value));
        onChange(e.target.value);
      }}
      className="w-full px-2 py-1 border border-edge-strong rounded text-sm bg-surface text-content"
    >
      <option value="">{t('ai.stepModelDefault')}</option>
      {fremd && <option value={value}>{t('ai.modelNotOffered', { model: value })}</option>}
      {zuletztAngeboten.length > 0 && (
        <optgroup label={t('ai.recentModels')}>
          {zuletztAngeboten.map((v) => (
            <option key={v} value={v}>
              {modelLabel(v)}
            </option>
          ))}
        </optgroup>
      )}
      <ModelOptionGroups models={models ?? []} />
    </select>
  );
}
