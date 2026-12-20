import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api, ApiClientError } from '../../lib/api-client.js';
import { aiErrorText } from '../elements/ai-budget.js';

export const VORLESEN_STATUS_KEY = ['assistent', 'vorlesen-status'] as const;

/**
 * Only **one** answer plays at a time: whoever starts the next one stops the previous one. A
 * module value instead of a context, because the buttons share nothing else.
 */
let laufendeWiedergabe: (() => void) | null = null;

type Zustand = 'ruhe' | 'laedt' | 'spielt';

/**
 * **The speaker on an answer** (ADR 0575): reads it aloud with the voice in the dictation service
 * of its own bundle — the text does not leave the house. The server picks the voice by the language of
 * the interface (German or English). The server prepares the text (date,
 * time, amounts, identifiers, without Markdown) and delivers it in parts: first one sentence, so
 * that the first sound comes quickly, then larger pieces. The button fetches the next part while
 * the previous one plays. If the service or the voice does not exist, the button does not exist.
 */
export default function VorlesenKnopf({ text, testId }: { text: string; testId?: string }) {
  const { t, i18n } = useTranslation();
  const status = useQuery({
    // Per language: the voice follows the language of the interface (sent as Accept-Language), and an
    // instance may have the German voice but not yet the English one.
    queryKey: [...VORLESEN_STATUS_KEY, i18n.language],
    queryFn: async () =>
      (await api.get<{ data: { available: boolean } }>('/api/assistent/vorlesen/status')).data,
    staleTime: 60_000,
    retry: false,
  });
  const [zustand, setZustand] = useState<Zustand>('ruhe');
  const [fehler, setFehler] = useState<string | null>(null);
  const stopp = useRef<(() => void) | null>(null);

  // If the button leaves the page (bar closed, new conversation), the sound ends too.
  useEffect(() => () => stopp.current?.(), []);

  if (!status.data?.available || !text.trim()) return null;

  const starten = () => {
    laufendeWiedergabe?.();
    setFehler(null);
    setZustand('laedt');
    const abbruch = new AbortController();
    const adressen: string[] = [];
    let ton: HTMLAudioElement | null = null;
    let vorbei = false;

    const beenden = () => {
      if (vorbei) return;
      vorbei = true;
      abbruch.abort();
      ton?.pause();
      for (const a of adressen) URL.revokeObjectURL(a);
      if (laufendeWiedergabe === beenden) laufendeWiedergabe = null;
      stopp.current = null;
      setZustand('ruhe');
    };
    laufendeWiedergabe = beenden;
    stopp.current = beenden;

    const hole = async (teil: number) => {
      const { blob, headers } = await api.postBlobMitKopf(
        '/api/assistent/vorlesen',
        { text, teil },
        abbruch.signal
      );
      const adresse = URL.createObjectURL(blob);
      adressen.push(adresse);
      return { adresse, teile: Number(headers.get('X-Vorlesen-Teile') ?? '1') || 1 };
    };

    // The next part is fetched ahead while the current one plays. If playback stops first (stop
    // button, error, next answer), the abort rejects that fetch with nobody awaiting it any more:
    // an "Uncaught (in promise) AbortError" in the console. The no-op handler marks the rejection
    // as handled; whoever still awaits the promise gets the error as before.
    const vorab = (teil: number) => {
      const p = hole(teil);
      p.catch(() => undefined);
      return p;
    };

    const spiele = (adresse: string) =>
      new Promise<void>((fertig, scheitert) => {
        ton = new Audio(adresse);
        ton.onended = () => fertig();
        ton.onerror = () => scheitert(new Error('audio'));
        void ton.play().catch(scheitert);
      });

    void (async () => {
      try {
        const erster = await hole(0);
        let naechster: Promise<{ adresse: string }> | null = erster.teile > 1 ? vorab(1) : null;
        if (vorbei) return;
        setZustand('spielt');
        await spiele(erster.adresse);
        for (let teil = 1; teil < erster.teile && !vorbei; teil++) {
          const jetzt = await naechster!;
          naechster = teil + 1 < erster.teile ? vorab(teil + 1) : null;
          if (vorbei) return;
          await spiele(jetzt.adresse);
        }
        beenden();
      } catch (err) {
        if (vorbei) return;
        beenden();
        const code = err instanceof ApiClientError ? err.code : null;
        setFehler(
          code === 'AI_NOT_CONFIGURED'
            ? t('meinAssistent.vorlesenNichtDa')
            : err instanceof ApiClientError
              ? aiErrorText(t, err)
              : t('meinAssistent.vorlesenFehler')
        );
      }
    })();
  };

  const knopf = 'rounded px-1.5 py-0.5 text-xs text-content-muted hover:bg-surface-muted';
  return (
    <span className="relative inline-flex items-center" data-testid={testId}>
      {zustand === 'ruhe' ? (
        <button
          type="button"
          className={knopf}
          title={t('meinAssistent.vorlesenHinweis')}
          aria-label={t('meinAssistent.vorlesen')}
          onClick={starten}
          data-testid={testId ? `${testId}-start` : undefined}
        >
          🔊 {t('meinAssistent.vorlesen')}
        </button>
      ) : (
        <button
          type="button"
          className={knopf}
          aria-label={t('meinAssistent.vorlesenStopp')}
          onClick={() => stopp.current?.()}
          data-testid={testId ? `${testId}-stopp` : undefined}
        >
          ■{' '}
          {zustand === 'laedt'
            ? t('meinAssistent.vorlesenLaedt')
            : t('meinAssistent.vorlesenStopp')}
        </button>
      )}
      {fehler && (
        <span
          role="alert"
          className="absolute left-0 top-full z-20 mt-1 w-64 rounded border border-red-200 bg-surface p-2 text-xs text-red-600 dark:border-red-900 dark:text-red-400"
        >
          {fehler}
        </span>
      )}
    </span>
  );
}
