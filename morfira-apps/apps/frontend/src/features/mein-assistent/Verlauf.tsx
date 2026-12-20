import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { assistentApi, type Beitrag, type FadenKurz } from './api.js';
import { useFormatLocale } from '../../lib/format-locale.js';

export const FAEDEN_KEY = ['mein-assistent', 'faeden'] as const;

/** The server returns at most this many conversations (`listConversations`) — older ones follow. */
const HOECHSTENS = 20;

interface Props {
  /** The conversation currently open in the bar — it is marked in the list. */
  offenId: number | null;
  onOeffnen: (faden: { fadenId: number; beitraege: Beitrag[] }) => void;
  /** A conversation was deleted — if it was the open one, the bar starts a new one. */
  onGeloescht: (id: number) => void;
}

/**
 * **Earlier conversations** with the personal assistant (ADR 0554): view, continue, delete.
 *
 * The conversations belong to the person and live in Morfira, not in Core — since ADR 0551 the
 * removal dialog says "Ihre Gespräche bleiben, bis Sie sie löschen" (your conversations stay until
 * you delete them), but the interface did not show them and did not let them be deleted. What the
 * assistant has **learned** from a conversation remains when the conversation is deleted: that is
 * in the memory and is deleted there.
 */
export default function Verlauf({ offenId, onOeffnen, onGeloescht }: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const { data: faeden, error } = useQuery({
    queryKey: FAEDEN_KEY,
    queryFn: () => assistentApi.faeden(),
  });

  const datum = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };

  const tun = async (was: () => Promise<void>) => {
    setFehler(null);
    setLaeuft(true);
    try {
      await was();
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };

  const oeffnen = (f: FadenKurz) =>
    tun(async () => {
      const ganz = await assistentApi.faden(f.id);
      onOeffnen({ fadenId: ganz.id, beitraege: ganz.messages });
    });

  const loeschen = async (f: FadenKurz) => {
    const ok = await confirm({
      title: t('meinAssistent.verlauf.loeschenTitel'),
      text: t('meinAssistent.verlauf.loeschenText', { titel: f.title }),
      tone: 'danger',
    });
    if (!ok) return;
    await tun(async () => {
      await assistentApi.fadenLoeschen(f.id);
      await qc.invalidateQueries({ queryKey: FAEDEN_KEY });
      onGeloescht(f.id);
    });
  };

  return (
    <div
      className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-sm"
      data-testid="mein-assistent-verlauf"
    >
      <div>
        <h3 className="text-sm font-semibold text-content">{t('meinAssistent.verlauf.titel')}</h3>
        <p className="text-xs text-content-muted">{t('meinAssistent.verlauf.intro')}</p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(error, t)}
        </p>
      )}
      {faeden && faeden.length === 0 && (
        <p className="text-sm text-content-muted" data-testid="mein-assistent-verlauf-leer">
          {t('meinAssistent.verlauf.leer')}
        </p>
      )}
      <ul className="space-y-1">
        {(faeden ?? []).map((f) => (
          <li
            key={f.id}
            className={[
              'flex items-start gap-2 rounded border px-2 py-1.5',
              f.id === offenId ? 'border-accent' : 'border-edge',
            ].join(' ')}
            data-testid={`mein-assistent-faden-${f.id}`}
          >
            <button
              type="button"
              disabled={laeuft}
              onClick={() => void oeffnen(f)}
              className="min-w-0 flex-1 text-left disabled:opacity-50"
              data-testid={`mein-assistent-faden-oeffnen-${f.id}`}
            >
              <span className="block truncate text-sm text-content">{f.title}</span>
              <span className="block text-xs text-content-muted">
                {datum(f.updatedAt)}
                {f.id === offenId ? ` · ${t('meinAssistent.verlauf.offen')}` : ''}
              </span>
            </button>
            <button
              type="button"
              disabled={laeuft}
              onClick={() => void loeschen(f)}
              aria-label={t('meinAssistent.verlauf.loeschen', { titel: f.title })}
              title={t('meinAssistent.verlauf.loeschen', { titel: f.title })}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-content-muted hover:bg-surface-raised hover:text-content disabled:opacity-50"
              data-testid={`mein-assistent-faden-loeschen-${f.id}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      {faeden && faeden.length >= HOECHSTENS && (
        <p className="text-xs text-content-muted" data-testid="mein-assistent-verlauf-nur-juengste">
          {t('meinAssistent.verlauf.nurJuengste', { anzahl: HOECHSTENS })}
        </p>
      )}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
    </div>
  );
}
