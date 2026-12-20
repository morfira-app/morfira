import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { Camera } from 'lucide-react';
import { kameraOeffnen, kameraVerfuegbar } from '../../../lib/kamera.js';

/**
 * Barcode scanning by camera (demo finding U19, ADR 0400): goods receipt, transcription,
 * inventory, tool issue — until now that only worked with a handheld scanner that types like a
 * keyboard.
 *
 * Via the browser's built-in `BarcodeDetector` interface, without a library: Chrome and Edge on
 * Android, ChromeOS and macOS have it. If it is missing (Safari/iPad, Firefox, Chrome on Windows),
 * no camera button appears — the field stays as it was, and a handheld scanner keeps working.
 */

/** What a shop, a warehouse or a workshop finds on labels. */
const FORMATE = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
/** How often an image is read — more often costs battery, less often feels sluggish. */
const TAKT_MS = 200;

interface ErkannterCode {
  rawValue: string;
}
interface Detektor {
  detect(quelle: CanvasImageSource): Promise<ErkannterCode[]>;
}
interface DetektorKlasse {
  new (opts?: { formats?: string[] }): Detektor;
  getSupportedFormats?: () => Promise<string[]>;
}

function detektorKlasse(): DetektorKlasse | undefined {
  return (globalThis as { BarcodeDetector?: DetektorKlasse }).BarcodeDetector;
}

/** Can this browser scan with the camera? Without a detector or camera access: no. */
export function scanMoeglich(): boolean {
  return detektorKlasse() !== undefined && kameraVerfuegbar();
}

/** The formats the detector of this device supports — from our list. */
async function formate(klasse: DetektorKlasse): Promise<string[]> {
  try {
    const kann = (await klasse.getSupportedFormats?.()) ?? FORMATE;
    const schnitt = FORMATE.filter((f) => kann.includes(f));
    return schnitt.length > 0 ? schnitt : FORMATE;
  } catch {
    return FORMATE;
  }
}

/** The camera button next to the field and the viewfinder window while scanning. */
export default function BarcodeScan({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useTranslation();
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOffen(true)}
        aria-label={t('elements.scan.open')}
        title={t('elements.scan.open')}
        data-testid="barcode-scan"
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded border border-gray-300 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
      >
        <Camera className="h-5 w-5" aria-hidden />
      </button>
      {offen && (
        <Sucher
          onCode={(code) => {
            setOffen(false);
            onCode(code);
          }}
          onClose={() => setOffen(false)}
        />
      )}
    </>
  );
}

function Sucher({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // The latest callback, without restarting the effect (and reopening the camera).
  const melden = useRef(onCode);
  melden.current = onCode;
  // Likewise the translation: a language switch must not reopen the camera.
  const tAktuell = useRef(t);
  tAktuell.current = t;

  useEffect(() => {
    const klasse = detektorKlasse();
    if (!klasse) return;
    let strom: MediaStream | null = null;
    let takt: ReturnType<typeof setInterval> | undefined;
    let vorbei = false;
    void (async () => {
      try {
        strom = await kameraOeffnen();
        if (vorbei || !video.current) return;
        video.current.srcObject = strom;
        await video.current.play().catch(() => undefined);
        const detektor = new klasse({ formats: await formate(klasse) });
        let liest = false;
        takt = setInterval(() => {
          const v = video.current;
          if (liest || vorbei || !v || v.readyState < 2) return;
          liest = true;
          detektor
            .detect(v)
            .then((codes) => {
              const code = codes.find((c) => c.rawValue)?.rawValue;
              if (code && !vorbei) {
                vorbei = true;
                melden.current(code);
              }
            })
            .catch(() => undefined)
            .finally(() => {
              liest = false;
            });
        }, TAKT_MS);
      } catch (err) {
        if (!vorbei) setFehler(apiErrorLine(err, tAktuell.current));
      }
    })();
    return () => {
      // Release the camera again — otherwise the light stays on until the page is closed.
      vorbei = true;
      if (takt) clearInterval(takt);
      strom?.getTracks().forEach((s) => s.stop());
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('elements.scan.title')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="flex w-full max-w-md flex-col gap-3 rounded-lg bg-white p-4 shadow-xl dark:bg-gray-800">
        <p className="text-sm font-medium text-gray-800 dark:text-gray-100">
          {t('elements.scan.title')}
        </p>
        {fehler ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {t('elements.scan.error', { grund: fehler })}
          </p>
        ) : (
          <>
            <video
              ref={video}
              muted
              playsInline
              className="aspect-video w-full rounded bg-black object-cover"
            />
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('elements.scan.hint')}</p>
          </>
        )}
        <button
          type="button"
          onClick={onClose}
          autoFocus
          className="min-h-11 rounded border border-gray-300 px-4 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
