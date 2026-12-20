import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Stable anchor ID from a heading text (for TOC jumps). */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^a-z0-9äöüß\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

/** Minimal hast node (for counting the table columns). */
interface HNode {
  tagName?: string;
  children?: HNode[];
}

/** Column count of a GFM table from the `th` of the header row. */
function countColumns(node: unknown): number {
  const root = node as HNode | undefined;
  const thead = root?.children?.find((c) => c.tagName === 'thead');
  const tr = thead?.children?.find((c) => c.tagName === 'tr');
  return tr?.children?.filter((c) => c.tagName === 'th').length ?? 0;
}

/** Plain text content of a React child (for the anchor ID of a heading). */
function childText(children: ReactNode): string {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(childText).join('');
  if (children && typeof children === 'object' && 'props' in children) {
    return childText((children as { props: { children?: ReactNode } }).props.children);
  }
  return '';
}

/** Wraps hits of the (case-insensitive) search term in <mark> — only on text nodes. */
function highlight(text: string, query: string): ReactNode {
  if (!query || query.length < 2) return text;
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  let i = 0;
  let key = 0;
  for (;;) {
    const idx = lower.indexOf(q, i);
    if (idx === -1) {
      parts.push(text.slice(i));
      break;
    }
    if (idx > i) parts.push(text.slice(i, idx));
    parts.push(
      <mark key={key++} className="bg-yellow-200 dark:bg-yellow-600/60 rounded px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    i = idx + q.length;
  }
  return parts;
}

function mark(children: ReactNode, query: string): ReactNode {
  if (!query) return children;
  if (typeof children === 'string') return highlight(children, query);
  if (Array.isArray(children)) return children.map((c, i) => <span key={i}>{mark(c, query)}</span>);
  return children;
}

interface Segment {
  kind: 'md' | 'details';
  body: string;
  /** Only for kind = details: the visible <summary> title (plain text). */
  title?: string;
}

/**
 * Splits the `<details>` marker convention (ADR 0060) out of the Markdown:
 * `<details>` / `<summary>…</summary>` / `</details>` on their own lines are the only interpreted
 * HTML markers (no rehype-raw, no raw HTML). An incomplete block (without a closing
 * `</details>`) stays ordinary text.
 */
export function splitDetails(content: string): Segment[] {
  const lines = content.split('\n');
  const segments: Segment[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (buf.length > 0) segments.push({ kind: 'md', body: buf.join('\n') });
    buf = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '<details>') {
      const end = lines.findIndex((l, j) => j > i && l.trim() === '</details>');
      if (end !== -1) {
        const inner = lines.slice(i + 1, end);
        const sIdx = inner.findIndex((l) => /^<summary>.*<\/summary>$/.test(l.trim()));
        const title =
          sIdx >= 0
            ? inner[sIdx]!.trim()
                .replace(/^<summary>/, '')
                .replace(/<\/summary>$/, '')
            : '';
        flush();
        segments.push({
          kind: 'details',
          title,
          body: inner
            .filter((_, j) => j !== sIdx)
            .join('\n')
            .trim(),
        });
        i = end + 1;
        continue;
      }
    }
    buf.push(line);
    i += 1;
  }
  flush();
  return segments;
}

interface Props {
  content: string;
  /** Active in-document search term (highlight). */
  query?: string;
}

/**
 * Shared Markdown renderer of the help. Takes over the styling scheme of the `markdown` element,
 * adds GFM tables (parameter tables), assigns anchor IDs to headings (TOC), highlights the active
 * search term and renders `<details>` deep dives (ADR 0060) collapsed.
 */
function MarkdownBlock({ content, query = '' }: Props) {
  const heading = (level: 1 | 2 | 3, cls: string) =>
    function H({ children }: { children?: ReactNode }) {
      const id = slugify(childText(children));
      const Tag = `h${level}` as 'h1' | 'h2' | 'h3';
      return (
        <Tag id={id} className={cls}>
          {mark(children, query)}
        </Tag>
      );
    };

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h1: heading(1, 'text-xl font-bold mt-1 mb-2'),
        h2: heading(
          2,
          'text-base font-semibold mt-5 mb-1.5 pb-1 border-b border-gray-100 dark:border-gray-700'
        ),
        h3: heading(3, 'text-sm font-semibold mt-3 mb-1'),
        p: ({ children }) => <p className="mb-2">{mark(children, query)}</p>,
        li: ({ children }) => <li>{mark(children, query)}</li>,
        ul: ({ children }) => <ul className="list-disc ml-5 mb-2 space-y-0.5">{children}</ul>,
        ol: ({ children }) => <ol className="list-decimal ml-5 mb-2 space-y-0.5">{children}</ol>,
        strong: ({ children }) => (
          <strong className="font-semibold">{mark(children, query)}</strong>
        ),
        em: ({ children }) => <em className="italic">{mark(children, query)}</em>,
        blockquote: ({ children }) => (
          <blockquote className="border-l-4 border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 pl-3 py-1 italic text-gray-600 dark:text-gray-300 my-2">
            {children}
          </blockquote>
        ),
        // `code` covers two cases that need different styles: inline code in the middle of a
        // sentence and the body of a ```-block. Markdown renders the latter as `<pre><code>` — the
        // background color from here therefore applied in the block too and yielded **a light
        // background under light type** (`pre` sets `text-gray-100`): by chance readable in dark
        // mode, white on white in light mode. react-markdown 10 no longer passes an `inline` flag
        // through, so the context decides: the `pre` below resets the styles of its child `code`.
        code: ({ children }) => (
          <code className="bg-gray-100 dark:bg-gray-700 rounded px-1 py-0.5 font-mono text-xs">
            {children}
          </code>
        ),
        pre: ({ children }) => (
          <pre className="bg-gray-900 text-gray-100 rounded-lg p-3 my-2 overflow-x-auto text-xs leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-inherit dark:[&>code]:bg-transparent">
            {children}
          </pre>
        ),
        table: ({ node, children }) => {
          // Our parameter tables uniformly have 6 columns: fixed proportions give the narrow
          // columns (type/required/default) enough width and let only the description wrap —
          // instead of all columns character by character (table-auto).
          const sixCol = countColumns(node) === 6;
          return (
            <div className="my-2 overflow-x-auto">
              <table className={`w-full border-collapse text-xs ${sixCol ? 'table-fixed' : ''}`}>
                {sixCol && (
                  <colgroup>
                    <col className="w-[13%]" />
                    <col className="w-[17%]" />
                    <col className="w-[10%]" />
                    <col className="w-[7%]" />
                    <col className="w-[10%]" />
                    <col className="w-[43%]" />
                  </colgroup>
                )}
                {children}
              </table>
            </div>
          );
        },
        thead: ({ children }) => <thead className="bg-gray-50 dark:bg-gray-800">{children}</thead>,
        th: ({ children }) => (
          <th className="border border-gray-200 px-2 py-1 text-left font-semibold dark:border-gray-700">
            {mark(children, query)}
          </th>
        ),
        td: ({ children }) => (
          <td className="border border-gray-200 px-2 py-1 align-top [overflow-wrap:anywhere] dark:border-gray-700">
            {mark(children, query)}
          </td>
        ),
        a: ({ href, children }) => (
          <a
            href={href}
            className="text-blue-600 dark:text-blue-400 hover:underline"
            target="_blank"
            rel="noreferrer"
          >
            {children}
          </a>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

export default function HelpMarkdown({ content, query = '' }: Props) {
  const segments = splitDetails(content);
  return (
    <div className="break-words text-sm leading-relaxed text-gray-800 dark:text-gray-100">
      {segments.map((seg, i) =>
        seg.kind === 'details' ? (
          <details
            key={i}
            className="my-2 rounded-lg border border-gray-200 dark:border-gray-700"
            // With an active in-document search with a hit inside, expand; otherwise closed.
            open={
              query.length >= 2 && seg.body.toLowerCase().includes(query.toLowerCase())
                ? true
                : undefined
            }
          >
            <summary className="cursor-pointer select-none rounded-lg px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-800">
              {mark(seg.title ?? '', query)}
            </summary>
            <div className="border-t border-gray-100 px-3 pb-1 pt-2 dark:border-gray-800">
              <MarkdownBlock content={seg.body} query={query} />
            </div>
          </details>
        ) : (
          <MarkdownBlock key={i} content={seg.body} query={query} />
        )
      )}
    </div>
  );
}
