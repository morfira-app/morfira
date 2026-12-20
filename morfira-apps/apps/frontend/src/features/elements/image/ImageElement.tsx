import { useTranslation } from 'react-i18next';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useProxiedImage } from './use-proxied-image.js';
import type { ElementProps } from '../registry.js';

interface ImageConfig {
  src?: string;
  alt?: string;
  /** When set, the image URL comes from the first data row's column instead of `src`. */
  sourceColumn?: string;
  /**
   * Load through the server (ADR 0118): an HTTP connector fetches the bytes, and `src`/`sourceColumn`
   * is then the **path** under its base address. The route for images from third-party services —
   * the CSP does not allow an `<img src="https://fremd.tld/…">`, and the base address belongs in the
   * operator's hands anyway, not in every element configuration.
   */
  imageConnectorId?: number;
  fit?: 'contain' | 'cover' | 'fill' | 'none';
  rounded?: boolean;
  link?: string;
}

const FIT_CLASS: Record<string, string> = {
  contain: 'object-contain',
  cover: 'object-cover',
  fill: 'object-fill',
  none: 'object-none',
};

/**
 * Displays an image. The URL comes from `config.src` (token-resolved) or, when
 * `sourceColumn` is set, from the first data row. Only http(s) and data: URLs are
 * rendered (defensive against javascript: URLs from data).
 */
export default function ImageElement({ element, initialData, appId }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as unknown as ImageConfig;
  const row = (initialData[0] ?? {}) as Record<string, unknown>;
  const fromData = config.sourceColumn ? String(row[config.sourceColumn] ?? '') : '';
  const rawSrc = fromData || (config.src ?? '');
  const aufgeloest = useResolvedTemplate(rawSrc);
  const alt = useResolvedTemplate(config.alt ?? '');

  /**
   * A path that still carries a placeholder is **not a path** (ADR 0131).
   *
   * The token resolver deliberately leaves an unresolvable reference in place — in the UI you can
   * then see that something is missing. For an address that goes to the server, that is wrong: a
   * poster whose source is `${page.elements.tmdb.value.poster_path}` waits for the TMDb card to
   * publish its rows (ADR 0117) — and that is **loaded later, deferred** as an `api` source
   * (ADR 0097). On the first render it does not exist yet.
   *
   * Without this check the placeholder went to the image endpoint literally, which rejected it with
   * 400 (`checkImagePath`, ADR 0118) and set an error state — visible as “Bild konnte nicht
   * geladen werden” (image could not be loaded), although nothing was broken and the second attempt
   * succeeded.
   *
   * The same principle as `skipEmptyQuery` for data sources: do not ask while the input is missing.
   */
  const wartetAufDaten = aufgeloest.includes('${');

    // Loaded through the server: `aufgeloest` is the path, what is shown is an object URL.
  const ueberServer = useProxiedImage(
    appId,
    wartetAufDaten ? undefined : config.imageConnectorId,
    aufgeloest
  );
  const src = config.imageConnectorId ? (ueberServer.src ?? '') : aufgeloest;

  const isSafe = /^(https?:\/\/|data:image\/|blob:|\/)/i.test(src.trim());
  const fitClass = FIT_CLASS[config.fit ?? 'contain'] ?? 'object-contain';
  const roundedClass = config.rounded ? 'rounded-lg' : '';

  if (wartetAufDaten) {
    // The same idle state as while loading: it is not an error, but a not-yet.
    return <div className="h-full w-full animate-pulse rounded-lg bg-gray-100 dark:bg-gray-700" />;
  }

  if (config.imageConnectorId && ueberServer.fehler) {
    return (
      <div className="h-full w-full flex items-center justify-center text-xs text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg border border-red-100">
        {t('element.image.loadFailed')}
      </div>
    );
  }

  if (config.imageConnectorId && ueberServer.laedt) {
    return <div className="h-full w-full animate-pulse rounded-lg bg-gray-100 dark:bg-gray-700" />;
  }

  if (!src.trim()) {
    return (
      <div className="h-full w-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg">
        Kein Bild
      </div>
    );
  }

  if (!isSafe) {
    return (
      <div className="h-full w-full flex items-center justify-center text-xs text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg border border-red-100">
        Ungültige Bild-URL
      </div>
    );
  }

  const img = <img src={src} alt={alt} className={`h-full w-full ${fitClass} ${roundedClass}`} />;

  if (config.link) {
    return (
      <a href={config.link} target="_blank" rel="noreferrer" className="block h-full w-full">
        {img}
      </a>
    );
  }

  return <div className="h-full w-full">{img}</div>;
}
