import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { agentenApi, type AgentVoll, type FreigabeRegel } from './agenten-api.js';

const OPERATOREN = ['equals', 'in', 'prefix', 'suffix', 'max'] as const;
type Operator = (typeof OPERATOREN)[number];

interface Bedingung {
  argument: string;
  op: Operator;
  wert: string;
}

const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';

/** The value as the core expects it: `in` a list, `max` a number, otherwise text or number. */
function wertFuer(op: Operator, roh: string): unknown {
  if (op === 'in')
    return roh
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  if (op === 'max') return Number(roh);
  if (op === 'equals' && roh.trim() !== '' && !Number.isNaN(Number(roh))) return Number(roh);
  return roh;
}

export function bedingungenAus(liste: Bedingung[]): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    liste
      .filter((b) => b.argument.trim())
      .map((b) => [b.argument.trim(), { [b.op]: wertFuer(b.op, b.wert) }])
  );
}

function inWorten(c: Record<string, Record<string, unknown>>): string {
  const teile = Object.entries(c).map(([arg, cond]) => {
    const [op, wert] = Object.entries(cond)[0] ?? ['', ''];
    return `${arg} ${op} ${Array.isArray(wert) ? wert.join(' | ') : String(wert)}`;
  });
  return teile.length ? teile.join(' · ') : '—';
}

/**
 * Approval rules of an agent (Core ADR-087): A rule makes **in advance** the decision that the
 * person in charge would otherwise make in Oversight — for a tool, under conditions on the
 * arguments, capped per day. Only the admin or whoever is responsible for the agent may create them.
 */
export default function AgentRegeln({
  agent,
  vorschlag,
}: {
  agent: AgentVoll;
  /** Core ADR-119, ADR 0598: the tool the overview suggested a rule for — preselected. */
  vorschlag?: string | undefined;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const ich = useAuthStore((s) => s.user);
  const darf =
    agent.darfBearbeiten &&
    (ich?.isAdmin === true ||
      (agent.responsible === ich?.username && !agent.owner && !agent.template_of));
  const schluessel = ['agenten', 'regeln', agent.name];
  const { data: regeln, error } = useQuery({
    queryKey: schluessel,
    queryFn: () => agentenApi.regeln(agent.name),
  });
  const [name, setName] = useState('');
  // The assigned tools and those acting outward through an MCP server (the toolbox of the app):
  // a rule may concern any of them (Core ADR-087), and a suggestion usually names one of the latter.
  const werkzeuge = [
    ...new Set([
      ...agent.tools.map((w) => w.tool),
      ...(agent.autonomy?.outward_tools ?? []),
      ...(vorschlag ? [vorschlag] : []),
    ]),
  ];
  const [tool, setTool] = useState(vorschlag ?? werkzeuge[0] ?? '');
  const [proTag, setProTag] = useState(10);
  const [bedingungen, setBedingungen] = useState<Bedingung[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);

  const neu = () => qc.invalidateQueries({ queryKey: schluessel });
  const anlegen = useMutation({
    mutationFn: () =>
      agentenApi.regelAnlegen(agent.name, {
        name: name.trim(),
        tool,
        conditions: bedingungenAus(bedingungen),
        max_per_day: proTag,
      }),
    onSuccess: () => {
      setName('');
      setBedingungen([]);
      setFehler(null);
      void neu();
    },
    onError: (e: Error) => setFehler(apiErrorLine(e, t)),
  });
  const schalten = useMutation({
    mutationFn: (r: FreigabeRegel) =>
      agentenApi.regelAendern(agent.name, r.id, { active: !r.active }),
    onSuccess: () => void neu(),
    onError: (e: Error) => setFehler(apiErrorLine(e, t)),
  });
  const loeschen = useMutation({
    mutationFn: (r: FreigabeRegel) => agentenApi.regelLoeschen(agent.name, r.id),
    onSuccess: () => void neu(),
    onError: (e: Error) => setFehler(apiErrorLine(e, t)),
  });

  return (
    <div className="space-y-3" data-testid="agent-regeln">
      <p className="text-sm text-content-muted">{t('agenten.regeln.intro')}</p>
      {vorschlag && (
        <p
          role="status"
          data-testid="regel-vorschlag"
          className="rounded border border-edge bg-surface-muted p-2 text-sm text-content"
        >
          {t('agenten.regeln.vorschlag', { werkzeug: vorschlag })}
        </p>
      )}
      {!agent.responsible && (
        <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
          {t('agenten.regeln.ohneVerantwortlichen')}
        </p>
      )}
      {error && <p className="text-sm text-red-600">{apiErrorLine(error, t)}</p>}
      {regeln && regeln.length === 0 && (
        <p className="text-sm text-content-muted">{t('agenten.regeln.keine')}</p>
      )}
      {regeln && regeln.length > 0 && (
        <ul className="space-y-2">
          {regeln.map((r) => (
            <li key={r.id} className="rounded border border-edge p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong className={r.active ? 'text-content' : 'text-content-muted line-through'}>
                  {r.name}
                </strong>
                <span className="text-xs text-content-muted">
                  {r.tool} · {inWorten(r.conditions)} ·{' '}
                  {t('agenten.regeln.proTagWert', { count: r.max_per_day })}
                </span>
                {darf && (
                  <span className="ml-auto flex gap-1">
                    <button
                      type="button"
                      onClick={() => schalten.mutate(r)}
                      className="rounded border border-edge px-2 py-0.5 text-xs"
                    >
                      {r.active ? t('agenten.regeln.aus') : t('agenten.regeln.an')}
                    </button>
                    <button
                      type="button"
                      onClick={() => loeschen.mutate(r)}
                      className="rounded border border-red-300 px-2 py-0.5 text-xs text-red-700 dark:border-red-800 dark:text-red-300"
                    >
                      {t('agenten.entfernen')}
                    </button>
                  </span>
                )}
              </div>
              {r.created_by && (
                <p className="text-xs text-content-muted">
                  {t('agenten.regeln.von', { wer: r.created_by })}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {darf ? (
        <fieldset className="space-y-2 rounded border border-edge p-3">
          <legend className="px-1 text-sm font-medium">{t('agenten.regeln.neu')}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs text-content-muted">
              {t('agenten.regeln.name')}
              <input value={name} onChange={(e) => setName(e.target.value)} className={feld} />
            </label>
            <label className="text-xs text-content-muted">
              {t('agenten.werkzeug.name')}
              <select value={tool} onChange={(e) => setTool(e.target.value)} className={feld}>
                {werkzeuge.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-content-muted">
              {t('agenten.regeln.proTag')}
              <input
                type="number"
                min={1}
                max={1000}
                value={proTag}
                onChange={(e) => setProTag(Number(e.target.value))}
                className={feld}
              />
            </label>
          </div>
          <p className="text-xs text-content-muted">{t('agenten.regeln.bedingungenIntro')}</p>
          {bedingungen.map((b, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto]">
              <input
                value={b.argument}
                placeholder={t('agenten.regeln.argument')}
                onChange={(e) =>
                  setBedingungen((l) =>
                    l.map((x, j) => (j === i ? { ...x, argument: e.target.value } : x))
                  )
                }
                className={feld}
              />
              <select
                value={b.op}
                onChange={(e) =>
                  setBedingungen((l) =>
                    l.map((x, j) => (j === i ? { ...x, op: e.target.value as Operator } : x))
                  )
                }
                className={feld}
              >
                {OPERATOREN.map((op) => (
                  <option key={op} value={op}>
                    {t(`agenten.regeln.op.${op}`)}
                  </option>
                ))}
              </select>
              <input
                value={b.wert}
                placeholder={b.op === 'in' ? 'a, b, c' : ''}
                onChange={(e) =>
                  setBedingungen((l) =>
                    l.map((x, j) => (j === i ? { ...x, wert: e.target.value } : x))
                  )
                }
                className={feld}
              />
              <button
                type="button"
                onClick={() => setBedingungen((l) => l.filter((_, j) => j !== i))}
                className="rounded border border-edge px-2 text-xs"
              >
                {t('agenten.entfernen')}
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                setBedingungen((l) => [...l, { argument: '', op: 'equals', wert: '' }])
              }
              className="rounded border border-edge px-2 py-1 text-xs"
            >
              {t('agenten.regeln.bedingungHinzu')}
            </button>
            <button
              type="button"
              disabled={!name.trim() || !tool || anlegen.isPending}
              onClick={() => anlegen.mutate()}
              className="rounded bg-accent px-3 py-1 text-sm text-accent-contrast disabled:opacity-50"
            >
              {t('agenten.regeln.anlegen')}
            </button>
          </div>
          {werkzeuge.length === 0 && (
            <p className="text-xs text-content-muted">{t('agenten.regeln.keineWerkzeuge')}</p>
          )}
        </fieldset>
      ) : (
        <p className="text-xs text-content-muted">{t('agenten.regeln.nurVerantwortliche')}</p>
      )}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </div>
  );
}
