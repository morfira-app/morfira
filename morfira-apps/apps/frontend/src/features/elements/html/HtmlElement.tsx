import DOMPurify from 'dompurify';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useSeitenKopfKontext } from '../../page-viewer/seiten-kopf-kontext.js';
import { TEXT_KOPF_KLASSE } from '../../shell/seitentitel.js';
import type { ElementProps } from '../registry.js';

interface HtmlConfig {
  content?: string;
}

/**
 * Renders token-resolved HTML, **sanitized with DOMPurify**. Unlike the text element's trusted
 * `html` render mode, this is safe for content that may contain user/data-derived values — script
 * tags, event handlers and other XSS vectors are stripped before rendering.
 */
export default function HtmlElement({ element }: ElementProps) {
  const config = element.config as unknown as HtmlConfig;
  const resolved = useResolvedTemplate(config.content ?? '');
  const clean = DOMPurify.sanitize(resolved);
  // If this HTML opens the page (from look generation 2 on), it takes on the size of the page header
  // (ADR 0482). Otherwise the class stays literal, as it was.
  const kopf = useSeitenKopfKontext().textKopfId === element.id ? ` ${TEXT_KOPF_KLASSE}` : '';

  return (
    <div
      className={`h-full overflow-auto text-sm text-gray-800 dark:text-gray-100${kopf}`}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
