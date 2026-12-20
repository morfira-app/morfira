import DOMPurify from 'dompurify';
import ReactMarkdown from 'react-markdown';
import { escapeHtml } from '@morfira/token-resolver';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useSeitenKopfKontext } from '../../page-viewer/seiten-kopf-kontext.js';
import { TEXT_KOPF_KLASSE } from '../../shell/seitentitel.js';
import { useAkzent } from '../akzent.js';
import type { ElementProps } from '../registry.js';

interface TextConfig {
  content?: string;
  renderMode?: 'text' | 'markdown' | 'html';
  style?: {
    customCss?: string;
    padding?: string;
    fontSize?: string;
    color?: string;
    align?: 'left' | 'center' | 'right';
  };
}

export default function TextElement({ element }: ElementProps) {
  const config = element.config as TextConfig;
  const akzent = useAkzent();
  // If this text opens the page (from look generation 2), it takes on the measure of the page header
  // (ADR 0482). Otherwise the class stays literal, as it was.
  const kopf = useSeitenKopfKontext().textKopfId === element.id ? ` ${TEXT_KOPF_KLASSE}` : '';
  // In HTML mode the **inserted** values are escaped (ADR 0173): they come from the URL
  // (`${params.*}`), from data rows and from inputs. Without that, `?name=<a href=…>Bitte neu
  // anmelden</a>` would turn a link into foreign markup in the portal. The template's HTML stays HTML.
  const resolved = useResolvedTemplate(
    config.content ?? '',
    config.renderMode === 'html' ? escapeHtml : undefined
  );

  const style: React.CSSProperties = {
    padding: config.style?.padding,
    fontSize: config.style?.fontSize,
    color: config.style?.color,
    textAlign: config.style?.align,
  };

  if (config.renderMode === 'html') {
    // Additionally sanitized like the `html` element (DOMPurify, same configuration): the template
    // is written by the builder, but "trustworthy" was a claim without a check — only the CSP
    // stopped a `<script>` or `onerror` (ADR 0173).
    return (
      <div
        className={`h-full overflow-auto${kopf}`}
        style={style}
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(resolved) }}
      />
    );
  }

  if (config.renderMode === 'markdown') {
    return (
      <div
        className={`h-full overflow-auto text-sm text-gray-800 dark:text-gray-100 leading-relaxed${kopf}`}
        style={style}
      >
        <ReactMarkdown
          components={{
            h1: ({ children }) => <h1 className="text-2xl font-bold mt-4 mb-2">{children}</h1>,
            h2: ({ children }) => <h2 className="text-xl font-semibold mt-3 mb-1">{children}</h2>,
            h3: ({ children }) => <h3 className="text-lg font-semibold mt-2 mb-1">{children}</h3>,
            p: ({ children }) => <p className="mb-2">{children}</p>,
            strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
            em: ({ children }) => <em className="italic">{children}</em>,
            ul: ({ children }) => <ul className="list-disc ml-5 mb-2 space-y-0.5">{children}</ul>,
            ol: ({ children }) => (
              <ol className="list-decimal ml-5 mb-2 space-y-0.5">{children}</ol>
            ),
            code: ({ children }) => (
              <code className="bg-gray-100 dark:bg-gray-700 rounded px-1 py-0.5 font-mono text-xs">
                {children}
              </code>
            ),
            a: ({ href, children }) => (
              <a
                href={href}
                className={`${akzent('verweis')} hover:underline`}
                target="_blank"
                rel="noreferrer"
              >
                {children}
              </a>
            ),
          }}
        >
          {resolved}
        </ReactMarkdown>
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto" style={style}>
      <p className="text-sm text-gray-800 dark:text-gray-100 whitespace-pre-wrap">{resolved}</p>
    </div>
  );
}
