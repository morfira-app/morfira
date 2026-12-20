import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import {
  aufnahmeStarten,
  MikrofonFehler,
  mikrofonVerfuegbar,
  type Aufnahme,
} from '../../lib/mikrofon.js';
import { aiErrorText } from '../elements/ai-budget.js';
import { aufnahmeZeit } from '../elements/note-editor/note-dictation.js';
import { useWarnBeforeUnload } from '../../lib/use-warn-before-unload.js';

interface Props {
  /** Where the button asks whether the service exists — and under which key it remembers that. */
  statusPfad: string;
  statusKey: readonly unknown[];
  /** Where the audio goes; `sprache` (language) is a short code (`de`) or empty. */
  sendePfad: (sprache: string) => string;
  /** Inserts the dictated text — as if typed. */
  onText: (text: string) => void;
  /** Prefix of the test IDs (`<prefix>`, `-start`, `-stop`). */
  testId?: string;
}

interface Status {
  available: boolean;
  maxSeconds: number;
}

type Zustand = 'ruhe' | 'nimmtAuf' | 'schreibt';

/**
 * **The dictation button** (ADR 0522, for the bar ADR 0574): record, stop, the text comes back.
 * The audio goes to the transcription service of the instance's own bundle and is not stored.
 * If the service does not exist, the button does not exist; if it does, but the browser yields no
 * microphone (without HTTPS), the button says so instead of doing nothing. Where it sits (notebook,
 * bar) only determines where it asks.
 *
 * If the transcription fails, the recording is kept (in memory only) and can be sent again or
 * discarded — until 2026-12 it was gone with the error.
 */
export default function DiktatKnopf({
  statusPfad,
  statusKey,
  sendePfad,
  onText,
  testId = 'note-dictation',
}: Props) {
  const { t, i18n } = useTranslation();
  const status = useQuery({
    queryKey: statusKey,
    queryFn: async () => (await api.get<{ data: Status }>(statusPfad)).data,
    staleTime: 60_000,
    retry: false,
  });
  const [zustand, setZustand] = useState<Zustand>('ruhe');
  const [sekunden, setSekunden] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const aufnahme = useRef<Aufnahme | null>(null);
  /** A recording whose transcription failed — kept so that it can be sent again. */
  const [pendingAudio, setPendingAudio] = useState<Blob | null>(null);
  const maxSekunden = status.data?.maxSeconds ?? 300;

  const senden = async (ton: Blob) => {
    setZustand('schreibt');
    try {
      const sprache = (i18n.language ?? '').slice(0, 2).toLowerCase();
      const res = await api.postFile<{ data: { text: string } }>(
        sendePfad(/^[a-z]{2}$/.test(sprache) ? sprache : ''),
        ton
      );
      setPendingAudio(null);
      if (res.data.text.trim()) onText(res.data.text);
      else setFehler(t('noteEditor.dictationEmpty'));
    } catch (err) {
      setPendingAudio(ton);
      const code = (err as { code?: unknown } | null)?.code;
      setFehler(
        code === 'AI_NOT_CONFIGURED' ? t('noteEditor.dictationUnavailable') : aiErrorText(t, err)
      );
    } finally {
      setZustand('ruhe');
    }
  };

  const stoppen = async () => {
    const laufend = aufnahme.current;
    if (!laufend) return;
    aufnahme.current = null;
    setZustand('schreibt');
    let ton: Blob;
    try {
      ton = await laufend.stoppen();
    } catch (err) {
      setFehler(aiErrorText(t, err));
      setZustand('ruhe');
      return;
    }
    if (ton.size === 0) {
      setFehler(t('noteEditor.dictationEmpty'));
      setZustand('ruhe');
      return;
    }
    await senden(ton);
  };
  // The timer needs the current version of `stoppen` (stop) without restarting on every render.
  const stoppenRef = useRef(stoppen);
  useEffect(() => {
    stoppenRef.current = stoppen;
  });

  useEffect(() => {
    if (zustand !== 'nimmtAuf') return;
    const begonnen = Date.now();
    const takt = setInterval(() => {
      const s = (Date.now() - begonnen) / 1000;
      setSekunden(s);
      // The service accepts nothing longer — stop on its own in time instead of failing at the end.
      if (s >= maxSekunden) void stoppenRef.current();
    }, 500);
    return () => clearInterval(takt);
  }, [zustand, maxSekunden]);

  // Leaving the page means: release the microphone.
  useEffect(
    () => () => {
      aufnahme.current?.abbrechen();
      aufnahme.current = null;
    },
    []
  );

  // A running recording or one that is still waiting to be sent: closing the tab asks first.
  useWarnBeforeUnload(zustand !== 'ruhe' || pendingAudio !== null);

  useEffect(() => {
    if (!fehler) return;
    const timer = setTimeout(() => setFehler(null), 6000);
    return () => clearTimeout(timer);
  }, [fehler]);

  if (!status.data?.available) return null;

  const starten = async () => {
    setFehler(null);
    try {
      aufnahme.current = await aufnahmeStarten();
      setSekunden(0);
      setZustand('nimmtAuf');
    } catch (err) {
      const grund = err instanceof MikrofonFehler ? err.grund : 'sonst';
      setFehler(t(`noteEditor.dictationMic.${grund}`));
    }
  };
  const abbrechen = () => {
    aufnahme.current?.abbrechen();
    aufnahme.current = null;
    setZustand('ruhe');
  };

  const kann = mikrofonVerfuegbar();
  const knopf =
    'shrink-0 rounded px-2 py-0.5 text-xs hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50';
  return (
    <span className="relative flex shrink-0 items-center gap-1" data-testid={testId}>
      {zustand === 'nimmtAuf' ? (
        <>
          <button
            type="button"
            data-testid={`${testId}-stop`}
            title={t('noteEditor.dictationStopHint')}
            className={`${knopf} bg-red-600 text-white hover:bg-red-700`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void stoppen()}
          >
            ■ {t('noteEditor.dictationStop')} · {aufnahmeZeit(sekunden)}
          </button>
          <button
            type="button"
            aria-label={t('noteEditor.dictationCancel')}
            title={t('noteEditor.dictationCancel')}
            className={`${knopf} text-content-muted`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={abbrechen}
          >
            ✕
          </button>
        </>
      ) : pendingAudio ? (
        <>
          <button
            type="button"
            data-testid={`${testId}-retry`}
            title={t('noteEditor.dictationRetryHint')}
            disabled={zustand === 'schreibt'}
            className={`${knopf} text-content-muted`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void senden(pendingAudio)}
          >
            🎤{' '}
            {zustand === 'schreibt'
              ? t('noteEditor.dictationBusy')
              : t('noteEditor.dictationRetry')}
          </button>
          <button
            type="button"
            data-testid={`${testId}-discard`}
            aria-label={t('noteEditor.dictationCancel')}
            title={t('noteEditor.dictationCancel')}
            disabled={zustand === 'schreibt'}
            className={`${knopf} text-content-muted`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPendingAudio(null)}
          >
            ✕
          </button>
        </>
      ) : (
        <button
          type="button"
          data-testid={`${testId}-start`}
          disabled={!kann || zustand === 'schreibt'}
          title={kann ? t('noteEditor.dictationHint') : t('noteEditor.dictationMic.unsicher')}
          className={`${knopf} text-content-muted`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void starten()}
        >
          🎤 {zustand === 'schreibt' ? t('noteEditor.dictationBusy') : t('noteEditor.dictation')}
        </button>
      )}
      {fehler && (
        <span
          role="alert"
          className="absolute right-0 top-full z-20 mt-1 w-64 rounded border border-red-200 bg-surface p-2 text-xs text-red-600 dark:border-red-900 dark:text-red-400"
        >
          {fehler}
        </span>
      )}
    </span>
  );
}
