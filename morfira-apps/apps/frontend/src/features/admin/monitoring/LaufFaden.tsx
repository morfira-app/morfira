import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { bestandteilSeitenAdresse } from '@morfira/zod-schemas';

import { copyToClipboard } from '../../../lib/clipboard.js';
import { betrag } from '../ai-usage/format.js';
import type { LaufKi } from './types.js';

/**
 * **The thread of a run** (ADR 0466): its identifier, what it
 * consumed in AI, and — only if a call went to Core — the jump to what Core
 * did with those calls.
 */

/** A jump into the Core administration: page of the bundle and the full URL. */
export interface CoreSprung {
  seite: 'traces' | 'monitoring';
  href: string;
}

/**
 * Where “Im Core ansehen” (view in Core) leads — the traces and the agent runs, filtered to the identifier. The
 * URLs come from the outline (ADR 0461), never hard-wired: if a page moves, the
 * jump moves with it. **Empty** if no call went to Core or the run has no identifier — there is
 * nothing to see there, and a jump into the void would be worse than none. Pure, so that the guard checks the rule
 * instead of a rendering.
 */
export function coreSpruenge(requestId: string | null, ki: LaufKi | undefined): CoreSprung[] {
  if (!requestId || !ki || ki.anCore === 0) return [];
  const rid = encodeURIComponent(requestId);
  return (['traces', 'monitoring'] as const).flatMap((seite) => {
    const adresse = bestandteilSeitenAdresse('core-verwaltung', seite);
    return adresse ? [{ seite, href: `${adresse}&rid=${rid}` }] : [];
  });
}

/** The identifier of the run, complete and copyable — it is passed on, not read. */
export function LaufKennung({ requestId }: { requestId: string | null }) {
  const { t } = useTranslation();
  const [kopiert, setKopiert] = useState(false);
  if (!requestId) {
    return <span className="text-content-faint">{t('monitoring.faden.keineKennung')}</span>;
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <code data-testid="lauf-kennung" className="break-all font-mono text-xs text-content-muted">
        {requestId}
      </code>
      <button
        type="button"
        data-testid="lauf-kennung-kopieren"
        title={t('monitoring.faden.kopieren')}
        aria-label={t('monitoring.faden.kopieren')}
        onClick={async () => {
          if (await copyToClipboard(requestId)) {
            setKopiert(true);
            setTimeout(() => setKopiert(false), 1200);
          }
        }}
        className="shrink-0 rounded p-1 text-content-subtle hover:bg-surface-muted hover:text-content"
      >
        {kopiert ? (
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
    </span>
  );
}

/** AI calls and costs of the run, below them the jump into Core (only with a Core call). */
export function LaufKiAufrufe({
  requestId,
  ki,
}: {
  requestId: string | null;
  ki: LaufKi | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  if (!ki) return null;
  const spruenge = coreSpruenge(requestId, ki);
  const kosten = ki.kosten.map((k) => betrag(k.amount, k.currency, locale)).join(' + ');
  return (
    <div data-testid="lauf-ki" className="mb-4 rounded-lg border border-edge p-3 text-sm">
      <h4 className="mb-1 text-sm font-semibold text-content-muted">
        {t('monitoring.faden.kiTitel')}
      </h4>
      {ki.aufrufe === 0 ? (
        <p className="text-content-faint">{t('monitoring.faden.keineKi')}</p>
      ) : (
        <>
          <p className="text-content">
            {t('monitoring.faden.aufrufe', { count: ki.aufrufe })}
            {' · '}
            <span data-testid="lauf-ki-kosten">{kosten || t('monitoring.faden.ohneBetrag')}</span>
            {ki.ohnePreis > 0 && kosten && (
              <span className="text-content-subtle">
                {' '}
                {t('monitoring.faden.ohnePreis', { count: ki.ohnePreis })}
              </span>
            )}
          </p>
          {ki.anCore > 0 && (
            <p className="mt-1 text-xs text-content-subtle">
              {t('monitoring.faden.anCore', { count: ki.anCore })}
            </p>
          )}
          {spruenge.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {spruenge.map((s) => (
                <Link
                  key={s.seite}
                  to={s.href}
                  data-testid={`lauf-core-${s.seite}`}
                  className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  {t(`monitoring.faden.sprung.${s.seite}`)}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ))}
            </p>
          )}
        </>
      )}
    </div>
  );
}
