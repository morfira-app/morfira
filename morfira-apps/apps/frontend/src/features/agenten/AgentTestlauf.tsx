import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuthStore } from '../../stores/auth-store.js';
import type { AgentVoll, ProbeAktion } from './agenten-api.js';
import AiMarkdown from '../shared/AiMarkdown.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface Schritt {
  text: string;
  fehler?: boolean;
}

interface AgentTestlaufProps {
  agent: AgentVoll;
  /**
   * `waehlbar` (default): the person decides per run whether it is a dry run · `immer`: every run
   * here is one — the guided setup, where nothing is to happen before the person has seen it.
   */
  probe?: 'waehlbar' | 'immer';
  /** Task the field starts with — the example of a recipe, or the task of a run to repeat. */
  vorgabe?: string;
  /** The run this one repeats (Core ADR-116, ADR 0596) — booked as its predecessor. */
  wiederholt?: string;
  /** Called when a run has ended — e.g. so that the list of runs shows the new one. */
  onFertig?: () => void;
}

/**
 * Test run in the workspace (ADR 0510): input → steps live (which agent,
 * which tool) → answer, with cancel. Runs like any run: on behalf of the person, against
 * their quota, with all approvals.
 *
 * As a **dry run** (ADR 0595, Core ADR-114) the agent thinks and reads, and whatever it would
 * change is listed instead of done: no approval request, no proposal in an app, no memory entry.
 */
export default function AgentTestlauf({
  agent,
  probe = 'waehlbar',
  vorgabe,
  wiederholt,
  onFertig,
}: AgentTestlaufProps) {
  const { t } = useTranslation();
  const [frage, setFrage] = useState(vorgabe ?? '');
  const [alsProbe, setAlsProbe] = useState(probe === 'immer');
  // What the last run **was**, as the Core confirmed it — not what was asked for. The list below
  // must never claim "nothing changed" for a run that was real.
  const [warProbe, setWarProbe] = useState(false);
  const [unbestaetigt, setUnbestaetigt] = useState(false);
  // Core ADR-117: the run ended with a question to the responsible person.
  const [gefragt, setGefragt] = useState<string | null>(null);
  const [getan, setGetan] = useState<ProbeAktion[]>([]);
  // A recorded action is followed by the ordinary `tool_call` of the same call — shown once.
  const festgehalten = useRef<string[]>([]);
  const [variablen, setVariablen] = useState<Record<string, string>>({});
  const [schritte, setSchritte] = useState<Schritt[]>([]);
  const [antwort, setAntwort] = useState<string | null>(null);
  // Core ADR-087: the answer as it comes into being word by word.
  const [entstehend, setEntstehend] = useState('');
  const [freigaben, setFreigaben] = useState(0);
  const [kosten, setKosten] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const abbruch = useRef<AbortController | null>(null);

  const starten = async () => {
    if (!frage.trim() || laeuft) return;
    setLaeuft(true);
    setSchritte([]);
    setAntwort(null);
    setEntstehend('');
    setFehler(null);
    setFreigaben(0);
    setKosten(null);
    setGetan([]);
    setWarProbe(false);
    setUnbestaetigt(false);
    setGefragt(null);
    festgehalten.current = [];
    const verlangt = alsProbe;
    const controller = new AbortController();
    abbruch.current = controller;
    try {
      const token = useAuthStore.getState().token;
      const gesetzt = Object.fromEntries(Object.entries(variablen).filter(([, v]) => v !== ''));
      const res = await fetch(`/api/agenten/${encodeURIComponent(agent.name)}/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          question: frage.trim(),
          variables: gesetzt,
          stream: true,
          ...(alsProbe ? { probe: true } : {}),
          ...(wiederholt ? { wiederholt } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const b = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(b?.message ?? `HTTP ${res.status}`);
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
          const a = String(ev['agent'] ?? '');
          switch (ev['type']) {
            case 'agent_start':
              setSchritte((s) => [
                ...s,
                { text: `🤖 ${t('element.agent.schrittStart', { agent: a })}` },
              ]);
              break;
            case 'routing':
              setSchritte((s) => [
                ...s,
                {
                  text: `➜ ${t('element.agent.schrittWeiter', { agent: a, an: String(ev['to'] ?? '') })}`,
                },
              ]);
              break;
            case 'dry_action': {
              const aktion = ev as unknown as ProbeAktion;
              festgehalten.current.push(`${a}|${aktion.tool}`);
              setGetan((g) => [...g, aktion]);
              setSchritte((s) => [
                ...s,
                {
                  text: `📝 ${t('agenten.probe.schritt', { agent: a, werkzeug: String(aktion.tool) })}`,
                },
              ]);
              break;
            }
            case 'tool_call': {
              const offen = festgehalten.current.indexOf(`${a}|${String(ev['tool'] ?? '')}`);
              if (offen >= 0) {
                festgehalten.current.splice(offen, 1);
                break;
              }
              setSchritte((s) => [
                ...s,
                {
                  text: `🔧 ${t('element.agent.schrittWerkzeug', { agent: a, werkzeug: String(ev['tool'] ?? '') })}`,
                  fehler: ev['error'] === true,
                },
              ]);
              break;
            }
            case 'token':
              setEntstehend((x) => x + String(ev['token'] ?? ''));
              break;
            case 'tokens_discarded':
              setEntstehend('');
              break;
            case 'extended':
            case 'loop_detected':
            case 'compressed':
              setSchritte((s) => [
                ...s,
                { text: `ℹ️ ${t(`element.agent.hinweis.${String(ev['type'])}`, { agent: a })}` },
              ]);
              break;
            case 'question':
              setSchritte((s) => [
                ...s,
                {
                  text: `❓ ${t('agenten.rueckfrage.schritt', { agent: a, frage: String(ev['question'] ?? '') })}`,
                },
              ]);
              break;
            case 'done': {
              setAntwort(String(ev['answer'] ?? ''));
              if (ev['finish_reason'] === 'question') {
                const q = ev['question'] as { question?: unknown } | null | undefined;
                setGefragt(String(q?.question ?? ''));
              }
              setFreigaben(Array.isArray(ev['approvals']) ? ev['approvals'].length : 0);
              // The answer of Core is the record — the live events only announced it.
              if (ev['dry_run'] === true) {
                setWarProbe(true);
                if (Array.isArray(ev['dry_actions'])) setGetan(ev['dry_actions'] as ProbeAktion[]);
              } else if (verlangt) {
                setUnbestaetigt(true);
              }
              const u = ev['usage'] as
                | { total_tokens?: number; cost?: number; currency?: string }
                | undefined;
              if (u) {
                setKosten(
                  `${u.total_tokens ?? 0} Tokens${typeof u.cost === 'number' ? ` · ${u.cost.toFixed(4)} ${u.currency ?? ''}` : ''}`
                );
              }
              break;
            }
            case 'error':
              setFehler(
                ev['code'] === 'RUN_CANCELLED'
                  ? t('element.agent.abgebrochen')
                  : String(ev['message'] ?? ev['code'])
              );
              break;
            default:
          }
        }
      }
    } catch (err) {
      setFehler(controller.signal.aborted ? t('element.agent.abgebrochen') : apiErrorLine(err, t));
    } finally {
      setLaeuft(false);
      onFertig?.();
      abbruch.current = null;
    }
  };

  return (
    <div className="space-y-3" data-testid="agent-testlauf">
      <p className="text-sm text-content-muted">
        {t(alsProbe ? 'agenten.probe.intro' : 'agenten.test.intro')}
      </p>
      <textarea
        value={frage}
        onChange={(e) => setFrage(e.target.value)}
        rows={3}
        placeholder={t('agenten.test.platzhalter')}
        className="w-full rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content"
      />
      {(agent.parameters ?? []).length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(agent.parameters ?? []).map((p) => (
            <label key={p.name} className="text-xs text-content-muted">
              {p.name}
              {p.mode === 'choice' ? (
                <select
                  value={variablen[p.name] ?? ''}
                  onChange={(e) => setVariablen((v) => ({ ...v, [p.name]: e.target.value }))}
                  className="mt-0.5 w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
                >
                  <option value="">
                    {t('agenten.test.vorgabe', { wert: String(p.default ?? '') })}
                  </option>
                  {(p.choices ?? []).map((c) => (
                    <option key={String(c)} value={String(c)}>
                      {String(c)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={variablen[p.name] ?? ''}
                  onChange={(e) => setVariablen((v) => ({ ...v, [p.name]: e.target.value }))}
                  placeholder={String(p.default ?? '')}
                  className="mt-0.5 w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
                />
              )}
            </label>
          ))}
        </div>
      )}
      {probe === 'waehlbar' && (
        <label className="flex items-start gap-2 text-sm text-content">
          <input
            type="checkbox"
            data-testid="agent-testlauf-probe"
            checked={alsProbe}
            disabled={laeuft}
            onChange={(e) => setAlsProbe(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            {t('agenten.probe.schalter')}
            <span className="block text-xs text-content-muted">{t('agenten.probe.hinweis')}</span>
          </span>
        </label>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void starten()}
          disabled={laeuft || !frage.trim()}
          className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50"
        >
          {laeuft
            ? t('element.agent.laeuft')
            : t(alsProbe ? 'agenten.probe.starten' : 'agenten.test.starten')}
        </button>
        {laeuft && (
          <button
            type="button"
            onClick={() => abbruch.current?.abort()}
            className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
          >
            {t('element.agent.abbrechen')}
          </button>
        )}
      </div>
      {schritte.length > 0 && (
        <ol className="space-y-0.5 text-xs text-content-muted">
          {schritte.map((s, i) => (
            <li key={i} className={s.fehler ? 'text-red-600 dark:text-red-400' : undefined}>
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
      {antwort === null && entstehend && (
        <div
          className="rounded border border-edge p-3 text-sm text-content"
          aria-live="polite"
          data-testid="agent-testlauf-entstehend"
        >
          <AiMarkdown text={entstehend} />
        </div>
      )}
      {antwort !== null && (
        <div className="space-y-1 rounded border border-edge p-3 text-sm">
          <AiMarkdown text={antwort} className="text-content" />
          {freigaben > 0 && (
            <p className="text-xs text-amber-800 dark:text-amber-200">
              {t('element.agent.freigabenWarten', { count: freigaben })}
            </p>
          )}
          {kosten && <p className="text-xs text-content-muted">{kosten}</p>}
        </div>
      )}
      {gefragt !== null && (
        <p
          role="status"
          data-testid="agent-testlauf-gefragt"
          className="rounded border border-sky-300 bg-sky-50 p-2 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100"
        >
          {t('agenten.rueckfrage.gestellt', { wer: agent.responsible ?? '—' })}
        </p>
      )}
      {unbestaetigt && (
        <p
          role="alert"
          data-testid="agent-testlauf-unbestaetigt"
          className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          {t('agenten.probe.nichtBestaetigt')}
        </p>
      )}
      {warProbe && antwort !== null && (
        <section
          className="rounded border border-edge p-3 text-sm"
          data-testid="agent-testlauf-getan"
          aria-label={t('agenten.probe.titel')}
        >
          <h4 className="font-medium text-content">{t('agenten.probe.titel')}</h4>
          {getan.length === 0 ? (
            <p className="mt-1 text-content-muted">{t('agenten.probe.nichts')}</p>
          ) : (
            <ol className="mt-2 space-y-2">
              {getan.map((g, i) => (
                <li key={i} className="rounded border border-edge p-2">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-content">{g.tool}</span>
                    <span
                      className={
                        g.needs_approval
                          ? 'rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900 dark:bg-amber-900 dark:text-amber-100'
                          : 'rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-content'
                      }
                    >
                      {t(g.needs_approval ? 'agenten.probe.mitFreigabe' : 'agenten.probe.sofort')}
                    </span>
                    {g.agent !== agent.name && (
                      <span className="text-[11px] text-content-muted">
                        {t('agenten.probe.durch', { agent: g.agent })}
                      </span>
                    )}
                  </p>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-content-muted">
                    {JSON.stringify(g.arguments, null, 2)}
                  </pre>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
