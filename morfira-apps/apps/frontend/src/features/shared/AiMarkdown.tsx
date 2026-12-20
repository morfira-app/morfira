import { Children, isValidElement, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * The text of a language model, rendered as Markdown — the one place for every surface that shows
 * model output (assistants, chats, agent runs, summaries).
 *
 * Models answer in Markdown (tables, lists, emphasis); shown raw, a table is a wall of pipes
 * (acceptance 2026-12-11). The server already treats the answers as Markdown: reading aloud turns
 * table rows into sentences (`vorlesen-text.ts`).
 *
 * - **No HTML**: `react-markdown` renders none, and no `rehype-raw` is added — a model's answer is
 *   no markup the page trusts.
 * - **Single line breaks stay line breaks** (`softBreaks`): models set them deliberately; plain
 *   Markdown would merge two lines into one paragraph.
 * - **Tables scroll instead of squeezing**: short cells never wrap, long ones get a minimum width,
 *   the table scrolls sideways in a narrow panel. The alignment comes from the table itself
 *   (`---:` = right-aligned, with digits of equal width); the colors from the table tokens
 *   (ADR 0092), so a table in an answer looks like a table of the app.
 * - **No images**: an image address of a model is foreign content; its alternative text remains.
 *
 * Text of the model only — the person's own text is not Markdown and stays plain.
 */
export default function AiMarkdown({
  text,
  components,
  className,
}: {
  text: string;
  /** Overrides single elements, e.g. links for citation markers (knowledge answer). */
  components?: Components;
  className?: string;
}) {
  return (
    <div className={['min-w-0 break-words leading-relaxed', className ?? ''].join(' ')}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, softBreaks]}
        components={{ ...BASE, ...components }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** Up to this many characters a cell keeps its line — names, numbers, dates, identifiers. */
export const SHORT_CELL = 32;

/** A cell that only holds a number, an amount, a percentage or a date. */
const NUMERIC = /^[-+−]?[\d.,'’\s ]*\d[\d.,'’\s ]*\s?(?:€|EUR|\$|USD|%|h|Std\.?)?$/;

type Align = 'left' | 'center' | 'right' | undefined;

/** Classes of a table cell: alignment from the table, wrapping by length (pure, tested). */
export function cellClasses(text: string, align: Align, header: boolean): string {
  const t = text.trim();
  const cls = ['px-2', header ? 'py-1 font-semibold' : 'py-1 align-top'];
  cls.push(align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left');
  if (align === 'right' || NUMERIC.test(t)) cls.push('tabular-nums');
  cls.push(t.length <= SHORT_CELL ? 'whitespace-nowrap' : 'min-w-48');
  return cls.join(' ');
}

/** The visible text of rendered children — enough to judge a cell's length. */
export function plainText(children: ReactNode): string {
  let out = '';
  Children.forEach(children, (child) => {
    if (typeof child === 'string' || typeof child === 'number') out += String(child);
    else if (isValidElement<{ children?: ReactNode }>(child)) out += plainText(child.props.children);
  });
  return out;
}

/** The alignment of a cell: `react-markdown` hands it over as style, the syntax tree as `align`. */
function alignOf(
  style: { textAlign?: unknown } | undefined,
  node: { properties?: Record<string, unknown> } | undefined
): Align {
  const value = style?.textAlign ?? node?.properties?.align;
  return value === 'left' || value === 'center' || value === 'right' ? value : undefined;
}

const LINK = 'text-blue-700 underline-offset-2 hover:underline dark:text-blue-300';

const BASE: Components = {
  p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <p className="mt-3 mb-1 font-semibold first:mt-0">{children}</p>,
  h2: ({ children }) => <p className="mt-3 mb-1 font-semibold first:mt-0">{children}</p>,
  h3: ({ children }) => <p className="mt-2 mb-1 font-semibold first:mt-0">{children}</p>,
  h4: ({ children }) => <p className="mt-2 mb-0.5 font-medium first:mt-0">{children}</p>,
  h5: ({ children }) => <p className="mt-2 mb-0.5 font-medium first:mt-0">{children}</p>,
  h6: ({ children }) => <p className="mt-2 mb-0.5 font-medium first:mt-0">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-1.5 ml-5 list-disc space-y-0.5 first:mt-0 last:mb-0">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 ml-5 list-decimal space-y-0.5 first:mt-0 last:mb-0">{children}</ol>
  ),
  li: ({ children }) => <li className="[&>p]:my-0">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-edge-strong pl-3 text-content-muted">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-edge" />,
  // Inline code and the body of a ```-block share `code`; the `pre` resets its child (see
  // help-markdown.tsx: otherwise a light background under light type).
  code: ({ children }) => (
    <code className="rounded bg-black/5 px-1 font-mono text-[0.9em] dark:bg-white/10">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded bg-gray-900 p-2 text-xs leading-relaxed text-gray-100 [&>code]:bg-transparent [&>code]:p-0 dark:[&>code]:bg-transparent">
      {children}
    </pre>
  ),
  a: ({ href, children }) => {
    const intern = typeof href === 'string' && href.startsWith('/') && !href.startsWith('//');
    return intern ? (
      <a href={href} className={LINK}>
        {children}
      </a>
    ) : (
      <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
        {children}
      </a>
    );
  },
  img: ({ alt }) => (alt ? <span className="italic">[{alt}]</span> : null),
  table: ({ children }) => (
    <div className="my-2 max-w-full overflow-x-auto rounded border border-edge first:mt-0 last:mb-0">
      <table className="min-w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-edge bg-[var(--table-header-bg)]">{children}</thead>
  ),
  tbody: ({ children }) => (
    <tbody className="[&>tr:nth-child(even)]:bg-[var(--table-zebra-on)]">{children}</tbody>
  ),
  tr: ({ children }) => (
    <tr className="border-b border-[var(--table-row-line)] last:border-b-0">{children}</tr>
  ),
  th: ({ children, style, node }) => (
    <th className={cellClasses(plainText(children), alignOf(style, node), true)}>{children}</th>
  ),
  td: ({ children, style, node }) => (
    <td className={cellClasses(plainText(children), alignOf(style, node), false)}>{children}</td>
  ),
};

type MdNode = { type: string; value?: string; children?: MdNode[] };

/**
 * Remark plugin: a single line break inside a paragraph becomes a hard break (like
 * `remark-breaks`, without a further dependency). Code is a node of its own and stays untouched.
 */
export function softBreaks() {
  return (tree: MdNode) => {
    splitBreaks(tree);
  };
}

function splitBreaks(node: MdNode): void {
  if (!node.children) return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && child.value?.includes('\n')) {
      child.value.split(/\r?\n/).forEach((part, i) => {
        if (i > 0) next.push({ type: 'break' });
        if (part) next.push({ type: 'text', value: part });
      });
    } else {
      splitBreaks(child);
      next.push(child);
    }
  }
  node.children = next;
}
