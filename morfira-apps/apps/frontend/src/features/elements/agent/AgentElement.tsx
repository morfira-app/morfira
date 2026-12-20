import { useCallback, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';

import { api } from '../../../lib/api-client.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import { ansichtKopf } from '../../../stores/ansicht-store.js';
import type { ElementProps } from '../registry.js';
import { aiErrorText } from '../ai-budget.js';
import AiMarkdown from '../../shared/AiMarkdown.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import KiHinweis from '../../shared/KiHinweis.js';

interface AgentConfig {
  label?: string;
  agent?: string;
  /** `chat`: the person types the task · `auftrag`: fixed order via button (input optional). */
  mode?: 'chat' | 'auftrag';
  buttonLabel?: string;
  placeholder?: string;
  showSteps?: boolean;
  showHistory?: boolean;
}

interface Schritt {
  art: 'start' | 'weiter' | 'werkzeug' | 'ende' | 'hinweis';
  agent: string;
  text: string;
  fehler?: boolean;
}

interface Ergebnis {
  antwort: string;
  freigaben: number;
  abgebrochen?: boolean;
}

interface Info {
  name: string;
  vorhanden: boolean;
  profil: string;
  pausiert: boolean;
  agentenAn: boolean;
}

interface Lauf {
  id: string;
  frage: string;
  antwort: string | null;
  status: string;
  createdAt: string;
}

/**
 * **Element `agent`** (ADR 0510): An agent of the core works on
 * the page — the person sees **what** it does (agents, tools), can cancel it and learns
 * when something is waiting for an approval. Which agent and which task is set by the configuration;
 * only the person's input travels from the browser.
 */
export default function AgentElement({ element, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const config = (element.config ?? {}) as AgentConfig;
  const mode = config.mode ?? 'chat';
  const showSteps = config.showSteps !== false;
  const showHistory = config.showHistory !== false;
  const [eingabe, setEingabe] = useState('');
  const [schritte, setSchritte] = useState<Schritt[]>([]);
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null);
  // Core ADR-087: the answer as it comes into being word by word (until `done` replaces it).
  const [entstehend, setEntstehend] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const runId = useRef<string | null>(null);
  const abbruch = useRef<AbortController | null>(null);
  // Core ADR-119, ADR 0598: the feedback on the last result — +1, -1 or none.
  const [bewertung, setBewertung] = useState<1 | -1 | null>(null);
  const [bewertungFehler, setBewertungFehler] = useState<string | null>(null);

  const q = `pageId=${pageId}&elementId=${element.id}`;
  const { data: info } = useQuery({
    queryKey: ['agent-element', appId, element.id, 'info'],
    queryFn: () => api.get<{ data: Info }>(`/api/apps/${appId}/agenten/info?${q}`),
    select: (r) => r.data,
    enabled: Boolean(config.agent),
    retry: false,
  });
  const { data: laeufe } = useQuery({
    queryKey: ['agent-element', appId, element.id, 'laeufe'],
    queryFn: () => api.get<{ data: Lauf[] }>(`/api/apps/${appId}/agenten/laeufe?${q}`),
    select: (r) => r.data,
    enabled: Boolean(config.agent) && showHistory,
    retry: false,
  });

  const starten = useCallback(async () => {
    if (laeuft) return;
    if (mode === 'chat' && !eingabe.trim()) return;
    setLaeuft(true);
    setFehler(null);
    setErgebnis(null);
    setSchritte([]);
    setBewertung(null);
    setBewertungFehler(null);
    runId.current = null;
    setEntstehend('');
    const controller = new AbortController();
    abbruch.current = controller;
    try {
      const token = useAuthStore.getState().token;
      const res = await fetch(`/api/apps/${appId}/agenten/lauf`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...ansichtKopf(),
        },
        body: JSON.stringify({ pageId, elementId: element.id, eingabe: eingabe.trim() }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as {
          code?: string;
          message?: string;
          details?: unknown;
        } | null;
        throw new Error(
          aiErrorText(t, {
            code: body?.code,
            details: body?.details,
            message: body?.message ?? `HTTP ${res.status}`,
          })
        );
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let puffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        puffer += decoder.decode(value, { stream: true });
        const teile = puffer.split('\n\n');
        puffer = teile.pop() ?? '';
        for (const teil of teile) {
          const zeile = teil.split('\n').find((l) => l.startsWith('data:'));
          if (!zeile) continue;
          const ev = JSON.parse(zeile.slice(5).trim()) as Record<string, unknown>;
          const typ = ev['type'];
          const agent = String(ev['agent'] ?? '');
          if (typ === 'run') runId.current = String(ev['run_id'] ?? '');
          else if (typ === 'agent_start')
            setSchritte((s) => [
              ...s,
              { art: 'start', agent, text: t('element.agent.schrittStart', { agent }) },
            ]);
          else if (typ === 'routing')
            setSchritte((s) => [
              ...s,
              {
                art: 'weiter',
                agent,
                text: t('element.agent.schrittWeiter', { agent, an: String(ev['to'] ?? '') }),
              },
            ]);
          else if (typ === 'tool_call')
            setSchritte((s) => [
              ...s,
              {
                art: 'werkzeug',
                agent,
                text: t('element.agent.schrittWerkzeug', {
                  agent,
                  werkzeug: String(ev['tool'] ?? ''),
                }),
                fehler: ev['error'] === true,
              },
            ]);
          else if (typ === 'token') setEntstehend((x) => x + String(ev['token'] ?? ''));
          else if (typ === 'tokens_discarded') setEntstehend('');
          else if (typ === 'extended' || typ === 'loop_detected' || typ === 'compressed')
            setSchritte((s) => [
              ...s,
              { art: 'hinweis', agent, text: t(`element.agent.hinweis.${typ}`, { agent }) },
            ]);
          else if (typ === 'done')
            setErgebnis({
              antwort: String(ev['answer'] ?? ''),
              freigaben: Array.isArray(ev['approvals']) ? ev['approvals'].length : 0,
            });
          else if (typ === 'error') {
            const code = String(ev['code'] ?? '');
            if (code === 'RUN_CANCELLED')
              setErgebnis({ antwort: '', freigaben: 0, abgebrochen: true });
            else setFehler(String(ev['message'] ?? code));
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) setFehler(apiErrorLine(err, t));
    } finally {
      setLaeuft(false);
      abbruch.current = null;
      if (mode === 'chat') setEingabe('');
      void qc.invalidateQueries({ queryKey: ['agent-element', appId, element.id, 'laeufe'] });
    }
  }, [laeuft, mode, eingabe, appId, pageId, element.id, t, qc]);

  /** Feedback on the result — the same thumb again takes it back. Counted per agent only. */
  const bewerten = async (wert: 1 | -1) => {
    const id = runId.current;
    if (!id) return;
    const neu = bewertung === wert ? null : wert;
    setBewertungFehler(null);
    try {
      await api.post(`/api/apps/${appId}/agenten/laeufe/${id}/bewertung`, {
        pageId,
        elementId: element.id,
        wert: neu,
      });
      setBewertung(neu);
    } catch (err) {
      setBewertungFehler(apiErrorLine(err, t));
    }
  };

  const abbrechen = async () => {
    const id = runId.current;
    if (id) {
      try {
        await api.post(`/api/apps/${appId}/agenten/laeufe/${id}/abbrechen`, {});
      } catch {
        /* the run had already ended */
      }
    }
    abbruch.current?.abort();
    setErgebnis({ antwort: '', freigaben: 0, abgebrochen: true });
  };

  if (!config.agent) {
    return <p className="text-sm text-content-muted">{t('element.agent.keinAgent')}</p>;
  }
  const gesperrt = info ? !info.vorhanden || info.pausiert || !info.agentenAn : false;

  return (
    <div className="flex h-full flex-col gap-3" data-testid="agent-element">
      {config.label && <h3 className="text-sm font-semibold text-content">{config.label}</h3>}
      {info?.profil && <p className="text-xs text-content-muted">{info.profil}</p>}
      {info && gesperrt && (
        <p
          role="status"
          className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          {!info.vorhanden
            ? t('element.agent.fehlt', { agent: info.name })
            : !info.agentenAn
              ? t('element.agent.notAus')
              : t('element.agent.pausiert', { agent: info.name })}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <textarea
          value={eingabe}
          onChange={(e) => setEingabe(e.target.value)}
          rows={mode === 'chat' ? 3 : 2}
          placeholder={
            config.placeholder ??
            (mode === 'chat'
              ? t('element.agent.platzhalterChat')
              : t('element.agent.platzhalterAuftrag'))
          }
          disabled={laeuft || gesperrt}
          className="w-full rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void starten();
          }}
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void starten()}
            disabled={laeuft || gesperrt || (mode === 'chat' && !eingabe.trim())}
            className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
          >
            {laeuft
              ? t('element.agent.laeuft')
              : (config.buttonLabel ?? t('element.agent.starten'))}
          </button>
          {laeuft && (
            <button
              type="button"
              onClick={() => void abbrechen()}
              className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
            >
              {t('element.agent.abbrechen')}
            </button>
          )}
        </div>
        <KiHinweis />
      </div>

      {showSteps && schritte.length > 0 && (
        <ol
          className="space-y-0.5 text-xs text-content-muted"
          aria-label={t('element.agent.schritte')}
        >
          {schritte.map((s, i) => (
            <li key={i} className={s.fehler ? 'text-red-600 dark:text-red-400' : undefined}>
              {s.art === 'werkzeug'
                ? '🔧 '
                : s.art === 'weiter'
                  ? '➜ '
                  : s.art === 'hinweis'
                    ? 'ℹ️ '
                    : '🤖 '}
              {s.text}
            </li>
          ))}
        </ol>
      )}

      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
      {!ergebnis && entstehend && (
        <div
          className="rounded border border-edge p-3 text-sm text-content"
          aria-live="polite"
          data-testid="agent-entstehend"
        >
          <AiMarkdown text={entstehend} />
        </div>
      )}
      {ergebnis && (
        <div className="space-y-2 rounded border border-edge p-3 text-sm text-content">
          {ergebnis.abgebrochen ? (
            <p className="text-content-muted">{t('element.agent.abgebrochen')}</p>
          ) : (
            <AiMarkdown text={ergebnis.antwort} />
          )}
          {ergebnis.freigaben > 0 && (
            <p role="status" className="text-xs text-amber-800 dark:text-amber-200">
              {t('element.agent.freigabenWarten', { count: ergebnis.freigaben })}
            </p>
          )}
          {!ergebnis.abgebrochen && runId.current && (
            <div
              className="flex items-center gap-2 text-xs text-content-muted"
              data-testid="agent-bewertung"
            >
              <span>{t('element.agent.bewertung.frage')}</span>
              <button
                type="button"
                aria-pressed={bewertung === 1}
                aria-label={t('element.agent.bewertung.gut')}
                title={t('element.agent.bewertung.gut')}
                onClick={() => void bewerten(1)}
                className={`rounded border px-2 py-0.5 ${bewertung === 1 ? 'border-accent bg-surface-muted' : 'border-edge'}`}
              >
                👍
              </button>
              <button
                type="button"
                aria-pressed={bewertung === -1}
                aria-label={t('element.agent.bewertung.schlecht')}
                title={t('element.agent.bewertung.schlecht')}
                onClick={() => void bewerten(-1)}
                className={`rounded border px-2 py-0.5 ${bewertung === -1 ? 'border-accent bg-surface-muted' : 'border-edge'}`}
              >
                👎
              </button>
              {bewertung !== null && <span>{t('element.agent.bewertung.danke')}</span>}
            </div>
          )}
          {bewertungFehler && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {bewertungFehler}
            </p>
          )}
        </div>
      )}

      {showHistory && (laeufe?.length ?? 0) > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-content-muted">
            {t('element.agent.verlauf', { count: laeufe!.length })}
          </summary>
          <ul className="mt-2 space-y-2">
            {laeufe!.map((l) => (
              <li key={l.id} className="rounded border border-edge p-2">
                <p className="text-xs text-content-muted">
                  {new Date(l.createdAt).toLocaleString(locale)} · {l.status}
                </p>
                <p className="mt-1 line-clamp-2 text-content">{l.frage}</p>
                {l.antwort && <p className="mt-1 line-clamp-3 text-content-muted">{l.antwort}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
