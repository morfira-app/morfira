import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { saveBlob } from '../../lib/save-blob.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

const KNOPF = 'rounded border border-edge px-3 py-1.5 text-sm text-content disabled:opacity-50';

/**
 * **My data with the assistant** (ADR 0578): download everything Morfira stores about
 * the person at the assistant (GDPR Art. 15), and delete everything. It is also there if no
 * assistant is set up — the memory stays with the person after removal (E15), and reminders or
 * conversations may have been left behind.
 */
export default function MeineDaten({ onGeloescht }: { onGeloescht?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);

  const herunterladen = async () => {
    setLaeuft(true);
    setMeldung(null);
    try {
      const { blob, filename } = await api.getDownload('/api/assistent/meine-daten?download=1');
      saveBlob(blob, filename ?? 'meine-daten-assistent.json');
    } catch (e) {
      setMeldung({ text: apiErrorLine(e, t), fehler: true });
    } finally {
      setLaeuft(false);
    }
  };

  const loeschen = async () => {
    const ok = await confirm({
      title: t('meinAssistent.meineDaten.loeschenTitel'),
      text: t('meinAssistent.meineDaten.loeschenText'),
      tone: 'danger',
    });
    if (!ok) return;
    setLaeuft(true);
    setMeldung(null);
    try {
      await api.delete('/api/assistent/meine-daten?bestaetigt=ja');
      await qc.invalidateQueries({ queryKey: ['mein-assistent'] });
      await qc.invalidateQueries({ queryKey: ['heute'] });
      setMeldung({ text: t('meinAssistent.meineDaten.geloescht'), fehler: false });
      onGeloescht?.();
    } catch (e) {
      setMeldung({ text: apiErrorLine(e, t), fehler: true });
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <section
      className="space-y-2 border-t border-edge pt-3"
      data-testid="mein-assistent-meine-daten"
    >
      <h3 className="text-xs font-semibold text-content">{t('meinAssistent.meineDaten.titel')}</h3>
      <p className="text-xs text-content-muted">{t('meinAssistent.meineDaten.text')}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={KNOPF}
          disabled={laeuft}
          onClick={() => void herunterladen()}
          data-testid="mein-assistent-daten-herunterladen"
        >
          {t('meinAssistent.meineDaten.herunterladen')}
        </button>
        <button
          type="button"
          className={`${KNOPF} text-red-700 dark:text-red-300`}
          disabled={laeuft}
          onClick={() => void loeschen()}
          data-testid="mein-assistent-daten-loeschen"
        >
          {t('meinAssistent.meineDaten.loeschen')}
        </button>
      </div>
      {meldung && (
        <p
          role={meldung.fehler ? 'alert' : 'status'}
          className={`text-xs ${meldung.fehler ? 'text-red-600 dark:text-red-400' : 'text-content'}`}
        >
          {meldung.text}
        </p>
      )}
    </section>
  );
}
