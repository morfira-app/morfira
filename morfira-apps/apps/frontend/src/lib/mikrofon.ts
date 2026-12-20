/**
 * The device's microphone — only via this helper (guard `secure-context-apis.test.ts`).
 *
 * `navigator.mediaDevices` exists only in a secure context (HTTPS or `localhost`). On the internal network via
 * an IP without a certificate it is missing. Hence two things, as with the camera: `mikrofonVerfuegbar()` says
 * beforehand whether it works — whoever dictates shows, without a microphone, a button that names the reason instead of
 * one that does nothing —, and `aufnahmeStarten()` throws with a reason that the UI
 * can translate.
 */

export type MikrofonGrund = 'unsicher' | 'verweigert' | 'kein-geraet' | 'sonst';

export class MikrofonFehler extends Error {
  constructor(readonly grund: MikrofonGrund) {
    super(`Mikrofon: ${grund}`);
    this.name = 'MikrofonFehler';
  }
}

export function mikrofonVerfuegbar(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Formats in which recording happens — the first that the browser supports (Safari: `audio/mp4`). */
const FORMATE = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export interface Aufnahme {
  /** Ends the recording and returns the audio. */
  stoppen: () => Promise<Blob>;
  /** Discards the recording and releases the microphone. */
  abbrechen: () => void;
}

/** Classify the reason for a failed access (pure). */
export function mikrofonGrund(err: unknown): MikrofonGrund {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'verweigert';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'kein-geraet';
  return 'sonst';
}

/**
 * Start a recording. The browser asks for permission the first time. After `stoppen` or
 * `abbrechen` the microphone is free again (the browser's recording indicator goes out).
 */
export async function aufnahmeStarten(): Promise<Aufnahme> {
  if (!mikrofonVerfuegbar()) throw new MikrofonFehler('unsicher');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  } catch (err) {
    throw new MikrofonFehler(mikrofonGrund(err));
  }
  const freigeben = () => stream.getTracks().forEach((spur) => spur.stop());
  const format = FORMATE.find((f) => MediaRecorder.isTypeSupported?.(f));
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, format ? { mimeType: format } : undefined);
  } catch {
    freigeben();
    throw new MikrofonFehler('sonst');
  }
  const teile: Blob[] = [];
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size > 0) teile.push(e.data);
  });
  recorder.start();
  return {
    stoppen: () =>
      new Promise<Blob>((fertig) => {
        recorder.addEventListener(
          'stop',
          () => {
            freigeben();
            fertig(new Blob(teile, { type: recorder.mimeType || format || 'audio/webm' }));
          },
          { once: true }
        );
        if (recorder.state === 'inactive') recorder.dispatchEvent(new Event('stop'));
        else recorder.stop();
      }),
    abbrechen: () => {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } finally {
        freigeben();
      }
    },
  };
}
