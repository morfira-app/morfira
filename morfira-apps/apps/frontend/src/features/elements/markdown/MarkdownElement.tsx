import ReactMarkdown from 'react-markdown';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useSeitenKopfKontext } from '../../page-viewer/seiten-kopf-kontext.js';
import { TEXT_KOPF_KLASSE } from '../../shell/seitentitel.js';
import { useAkzent } from '../akzent.js';
import type { ElementProps } from '../registry.js';

interface MarkdownConfig {
  content?: string;
  /** When set, the first data row's column overrides `content`. */
  sourceColumn?: string;
}

/**
 * Renders Markdown text. Content comes from `config.content` (token-resolved) or,
 * when `sourceColumn` is set, from the first data row. Distinct from the `text`
 * element's `markdown` render mode: a dedicated, single-purpose block.
 */
export default function MarkdownElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as MarkdownConfig;
  const akzent = useAkzent();
  const row = (initialData[0] ?? {}) as Record<string, unknown>;
  const fromData = config.sourceColumn ? String(row[config.sourceColumn] ?? '') : '';
  const template = fromData || (config.content ?? '');
  const resolved = useResolvedTemplate(template);
  // If this text opens the page (from look generation 2 on), it takes on the size of the page header
  // (ADR 0482). Otherwise the class stays literal, as it was.
  const kopf = useSeitenKopfKontext().textKopfId === element.id ? ` ${TEXT_KOPF_KLASSE}` : '';

  return (
    <div
      className={`h-full overflow-auto text-sm text-gray-800 dark:text-gray-100 leading-relaxed${kopf}`}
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
          ol: ({ children }) => <ol className="list-decimal ml-5 mb-2 space-y-0.5">{children}</ol>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-gray-200 dark:border-gray-700 pl-3 italic text-gray-600 dark:text-gray-300 my-2">
              {children}
            </blockquote>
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
